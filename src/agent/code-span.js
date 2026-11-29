/**
 * @file src/agent/code-span.js
 * @module agent/code-span
 * @purpose The span of a declaration in a file: where a symbol begins and where it ends.
 *
 *   The house already indexes the **names** the code declares (`agent/run-map.js`), and
 *   that is enough to find a symbol. But a name is not a piece of code: a function is the
 *   name **and the body**, and a copy of the name alone is a broken radio — the model
 *   repeats the name and invents the rest.
 *
 *   So this module finds the **whole declaration**: the line it begins on, and the line it
 *   ends on. The end is found by the braces: the declaration ends where its own block
 *   ends, and the braces are counted — a string, a comment or a template literal may hold
 *   a brace that does not open anything.
 *
 *   The result is a range of lines and the **exact text** of it. The text comes from the
 *   file, byte for byte: the copy is a copy, not a retelling.
 *
 * @depends node:path, node:fs/promises
 * @usedBy agent/tools, agent/code-span
 * @exports findDeclaration, declarationText, symbolsOf, codeFilesOf
 * @ai.tags code, symbols, copy
 * @ai.hint pure
 * @changed 2026-11-29 Точный доступ к коду: объявление находится по имени и отдаётся
 *                       целиком, байт-в-байт.
 */

import path from 'node:path';
import { readdir } from 'node:fs/promises';

/**
 * The words that are not declarations, though they look like them.
 *
 * `if`, `for`, `while`, `switch`, `catch` and `return` open a block or a statement, but
 * they declare nothing: a search for `if` must not find the `if` inside a function.
 * @type {ReadonlySet<string>}
 */
const NOT_A_NAME = new Set([
    'if', 'for', 'while', 'switch', 'catch', 'return', 'do', 'else', 'try',
    'with', 'throw', 'case', 'typeof', 'await', 'yield', 'new', 'delete',
    'void', 'in', 'of', 'instanceof', 'super', 'this', 'class', 'function',
]);

/**
 * The patterns of a declaration: the name and the kind of it.
 *
 * The order matters: the first pattern that matches a line wins, and the exported
 * declarations come before the plain ones — `export function f` is an export, not a
 * function.
 * @type {ReadonlyArray<{ pattern: RegExp, kind: string }>}
 */
const DECLARATIONS = Object.freeze([
    { pattern: /^\s*export\s+default\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/, kind: 'export' },
    { pattern: /^\s*export\s+(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/, kind: 'export' },
    { pattern: /^\s*export\s+class\s+([A-Za-z_$][\w$]*)/, kind: 'export' },
    { pattern: /^\s*export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/, kind: 'export' },
    { pattern: /^\s*export\s+(?:async\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function|\()/, kind: 'export' },
    { pattern: /^\s*(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/, kind: 'function' },
    { pattern: /^\s*class\s+([A-Za-z_$][\w$]*)/, kind: 'class' },
    { pattern: /^\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/, kind: 'const' },
    { pattern: /^\s*(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z_][\w]*)/, kind: 'function' },
    { pattern: /^\s*def\s+([A-Za-z_][\w]*)/, kind: 'function' },
    { pattern: /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_][\w]*)/, kind: 'function' },
    { pattern: /^\s*(?:export\s+)?(?:async\s+)?(\w+)\s*\([^)]*\)\s*\{/, kind: 'method' },
]);

/**
 * The name of a declaration on a line, and the kind of it.
 *
 * @param {string} line the line of the file
 * @returns {{ name: string, kind: string }|null}
 * @ai.hint pure
 */
function declarationOn(line) {
    const text = String(line ?? '');
    for (const item of DECLARATIONS) {
        const match = item.pattern.exec(text);
        if (!match) continue;
        const name = String(match[1] ?? '').trim();
        if (!name) continue;
        // A word that only looks like a declaration is not one: `if (x) {` opens a block,
        // it declares nothing.
        if (NOT_A_NAME.has(name)) continue;
        return { name, kind: item.kind };
    }
    return null;
}

/**
 * The symbols a file declares: the names and the lines they stand on.
 *
 * @param {string[]} lines the lines of the file
 * @returns {Array<{ name: string, kind: string, line: number }>}
 * @exports
 * @ai.hint pure
 */
export function symbolsOf(lines = []) {
    const out = [];
    const list = Array.isArray(lines) ? lines : [];
    for (const [index, line] of list.entries()) {
        const found = declarationOn(line);
        if (!found) continue;
        out.push({ name: found.name, kind: found.kind, line: index + 1 });
    }
    return out;
}

/**
 * The state of a scan of a file: where we are, and what we count.
 *
 * @returns {{ depth: number, inString: string|null, inComment: boolean, inTemplate: boolean,
 *   escaped: boolean }}
 * @ai.hint pure
 */
function scannerState() {
    return { depth: 0, inString: null, inComment: false, inTemplate: false, escaped: false };
}

/**
 * Walk one line and count the braces it opens and closes.
 *
 * A brace inside a string, a comment or a template literal is not a brace: the string
 * `'}'` must not close the block. The count is the depth of the block after the line.
 *
 * @param {string} line the line
 * @param {object} state the state of the scan
 * @returns {object} the state after the line
 * @ai.hint pure
 */
function scanLine(line, state) {
    const text = String(line ?? '');
    let depth = state.depth;
    let inString = state.inString;
    let inComment = state.inComment;
    let escaped = state.escaped;

    for (let at = 0; at < text.length; at += 1) {
        const char = text[at];
        const next = text[at + 1];

        if (inComment) {
            if (char === '*' && next === '/') {
                inComment = false;
                at += 1;
            }
            continue;
        }
        if (inString) {
            if (escaped) {
                escaped = false;
                continue;
            }
            if (char === '\\') {
                escaped = true;
                continue;
            }
            if (char === inString) inString = null;
            continue;
        }
        // A comment: `//` to the end of the line, or `/* ... */` across the lines.
        if (char === '/' && next === '/') break;
        if (char === '/' && next === '*') {
            inComment = true;
            at += 1;
            continue;
        }
        // A string: `'`, `"` or a template literal.
        if (char === "'" || char === '"') {
            inString = char;
            continue;
        }
        if (char === '`') {
            inString = '`';
            continue;
        }
        if (char === '{') depth += 1;
        if (char === '}') depth -= 1;
    }
    return { depth, inString, inComment, escaped };
}

/**
 * Find a declaration by its name.
 *
 * The name is enough: the role says what it needs, and the house finds it. The role does
 * not have to know the line, and it does not have to guess it — **номера строк модель
 * ищет неправильно, и это ровно та поломка, которую инструмент убирает.**
 *
 * @param {string[]} lines the lines of the file
 * @param {string} name the name of the declaration
 * @param {{ kind?: string|null }} [options]
 *   `kind` narrows the search: `function`, `class`, `const`, `export`, `method`.
 * @returns {{ name: string, kind: string, start: number, end: number, text: string,
 *   found: boolean, reason?: string }|null}
 * @exports
 * @ai.hint pure
 */
export function findDeclaration(lines = [], name = '', { kind = null } = {}) {
    const wanted = String(name ?? '').trim();
    const list = Array.isArray(lines) ? lines : [];
    if (!wanted) return null;

    // The names the file declares: the search is over them, and not по строкам.
    const symbols = symbolsOf(list);
    const matches = symbols.filter((item) => item.name === wanted
        && (!kind || item.kind === kind || item.kind === 'export'));
    if (!matches.length) {
        // The name is not there. The names that are close are: модель узнает, где искать,
        // а не гадает.
        const close = symbols
            .filter((item) => item.name.toLowerCase().includes(wanted.toLowerCase())
                || wanted.toLowerCase().includes(item.name.toLowerCase()))
            .slice(0, 12)
            .map((item) => `${item.name} (${item.kind}, line ${item.line})`);
        return {
            name: wanted,
            kind: kind ?? '',
            start: 0,
            end: 0,
            text: '',
            found: false,
            reason: close.length
                ? `The name is not in the file. The close names are: ${close.join(', ')}.`
                : 'The name is not in the file.',
        };
    }

    // The first match wins, and not the last: переопределение функции — это другое
    // объявление, и роль просит первое.
    const symbol = matches[0];
    const start = symbol.line;

    // The end of the declaration: the block it opens. A declaration without a block — a
    // `const x = 1;` — ends on its own line.
    let depth = 0;
    let opened = false;
    let state = scannerState();
    let end = start;
    for (let index = start - 1; index < list.length; index += 1) {
        const line = list[index];
        const before = state.depth;
        state = scanLine(line, state);
        if (index === start - 1) {
            depth = state.depth;
            opened = depth > 0;
            end = index + 1;
            if (!opened) {
                // The declaration has no block of its own: it ends where it ends — на
                // своём месте, и дальше начинается следующая строка кода.
                const trimmed = String(line ?? '').trim();
                if (trimmed.endsWith(';') || trimmed.endsWith('}')) {
                    end = index + 1;
                    break;
                }
            }
            continue;
        }
        if (opened && state.depth <= before && state.depth === 0) {
            end = index + 1;
            break;
        }
        end = index + 1;
        if (!opened) {
            const trimmed = String(line ?? '').trim();
            if (trimmed.endsWith(';')) {
                end = index + 1;
                break;
            }
        }
    }

    const text = list.slice(start - 1, end).join('\n');
    return {
        name: symbol.name,
        kind: symbol.kind,
        start,
        end,
        text,
        found: true,
    };
}

/**
 * The files of the project that may hold a declaration.
 *
 * The walk is shallow and quiet: the noisy trees are skipped, and the files that are not
 * code are not read. The map of the run knows the files too, but the map may not be built
 * yet — а инструмент должен работать всегда.
 *
 * @param {string} root the working directory of the project
 * @param {{ depth?: number, limit?: number }} [options]
 * @returns {Promise<string[]>} the paths, relative to the root
 * @exports
 * @ai.hint io
 */
export async function codeFilesOf(root, { depth = 8, limit = 400 } = {}) {
    const out = [];
    const skip = /^(?:\.git|node_modules|dist|build|coverage|\.next|\.nuxt|\.cache|\.venv|venv|__pycache__|target|\.ai)$/i;
    const code = /\.(?:js|mjs|cjs|jsx|ts|tsx|svelte|vue|py|go|rb|php)$/i;

    /**
     * Walk one directory.
     * @param {string} directory the absolute path
     * @param {string} prefix the path relative to the root
     * @param {number} level how deep we are
     * @returns {Promise<void>}
     */
    const walk = async (directory, prefix, level) => {
        if (level > depth || out.length >= limit) return;
        const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
        for (const entry of entries) {
            if (out.length >= limit) return;
            const name = String(entry?.name ?? '');
            if (!name || name.startsWith('.')) continue;
            const rel = prefix ? `${prefix}/${name}` : name;
            if (entry.isDirectory()) {
                if (skip.test(name)) continue;
                await walk(path.join(directory, name), rel, level + 1);
                continue;
            }
            if (!entry.isFile() || !code.test(name)) continue;
            out.push(rel);
        }
    };
    await walk(path.resolve(root), '', 1);
    return out;
}

/**
 * The text of a declaration, as it is on the disk.
 *
 * @param {string[]} lines the lines of the file
 * @param {string} name the name of the declaration
 * @param {{ kind?: string|null }} [options]
 * @returns {{ text: string, found: boolean, reason?: string, start?: number, end?: number,
 *   name?: string, kind?: string }|null}
 * @exports
 * @ai.hint pure
 */
export function declarationText(lines = [], name = '', options = {}) {
    const found = findDeclaration(lines, name, options);
    if (!found) return null;
    return {
        name: found.name,
        kind: found.kind,
        start: found.start,
        end: found.end,
        text: found.text,
        found: found.found,
        ...(found.reason ? { reason: found.reason } : {}),
    };
}
