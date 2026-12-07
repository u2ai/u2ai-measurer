/**
 * @file src/agent/run-map.js
 * @module agent/run-map
 * @purpose The map of a run: the index of the files of the working directory, with their lines
 *          and their symbols — the search of the run reads it instead of the disk.
 *
 *   The map lives in the directory of the run — `.ai/tmp/<id>/map.json` — and dies with it. A new
 *   run builds a new map: nothing of the old one leaks into the new one, and the map is never
 *   stale, because it belongs to the run that wrote it.
 *
 *   The map answers three questions without touching the disk:
 *
 *     by file     which files are there, how big they are and what they are;
 *     by line     which line of which file holds the text;
 *     by content  the text of the files, already read.
 *
 *   The tools of the run search the map first and fall back to the disk only for the files the
 *   map did not read in full.
 *
 * @depends node:path, node:fs/promises
 * @usedBy shared/pipeline, agent/tools
 * @exports RUN_MAP_FILE, RUN_MAP_VERSION, runMapFile, runMapRel, mapKindOf, indexFile,
 *          buildRunMap, loadRunMap, saveRunMap, updateRunMap, searchRunMap, mapFiles,
 *          mapSummary, openRunMap
 * @ai.tags map, index, cache, search
 * @ai.hint io
 * @changed 2026-11-15 The map of a run: the files, their lines and their symbols.
 */

import path from 'node:path';
import { mkdir, readFile, readdir, stat } from 'node:fs/promises';
import { runStateDir, workRel, writeFileAtomic } from '@u2ai/shared/house';

/** The name of the map inside the directory of the run. */
export const RUN_MAP_FILE = 'map.json';

/** The version of the format of the map. */
export const RUN_MAP_VERSION = 1;

/** The directories the map never enters: the house of the project and the old work directory. */
const NOISY = /^(?:\.git|node_modules|\.ai|\.tmp|\.hg|\.svn|dist|build|coverage|\.next|\.nuxt|\.cache|\.venv|venv|__pycache__|target)$/i;

/** The files the map never reads. */
const SECRET = /^(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.pypirc|credentials(?:\..*)?|secrets?(?:\..*)?|.*\.(?:pem|key|p12|pfx|jks|keystore))$/i;

/** The kinds of the files, by the extension. */
const KINDS = new Map(Object.entries({
    '.js': 'code', '.mjs': 'code', '.cjs': 'code', '.ts': 'code', '.tsx': 'code', '.jsx': 'code',
    '.py': 'code', '.go': 'code', '.rs': 'code', '.rb': 'code', '.php': 'code', '.java': 'code',
    '.css': 'style', '.scss': 'style', '.less': 'style',
    '.json': 'json', '.jsonc': 'json', '.webmanifest': 'json',
    '.html': 'markup', '.htm': 'markup', '.svg': 'markup', '.xml': 'markup', '.vue': 'markup',
    '.md': 'text', '.txt': 'text', '.yml': 'text', '.yaml': 'text', '.toml': 'text', '.ini': 'text',
    '.png': 'image', '.jpg': 'image', '.jpeg': 'image', '.gif': 'image', '.webp': 'image',
    '.avif': 'image', '.bmp': 'image', '.ico': 'image',
}));

/** The symbols of the code: the name and the line it stands on. */
const CODE_SYMBOLS = [
    [/^\s*export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/, 'export'],
    [/^\s*export\s+class\s+([A-Za-z_$][\w$]*)/, 'export'],
    [/^\s*export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/, 'export'],
    [/^\s*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/, 'function'],
    [/^\s*class\s+([A-Za-z_$][\w$]*)/, 'class'],
    [/^\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/, 'const'],
    [/^\s*def\s+([A-Za-z_][\w]*)/, 'function'],
    [/^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_][\w]*)/, 'function'],
];

/**
 * The path of the map of a run.
 * @param {string} root the working directory of the run
 * @param {string} workId the id of the run
 * @param {object} [config] the config of the run
 * @returns {string}
 * @exports
 * @ai.hint pure
 */
export function runMapFile(root, workId, config = {}) {
    return path.join(runStateDir(root, workId, config), RUN_MAP_FILE);
}

/**
 * The path of the map of a run, the way the model reads it.
 * @param {string} workId the id of the run
 * @param {object} [config] the config of the run
 * @returns {string}
 * @exports
 * @ai.hint pure
 */
export function runMapRel(workId, config = {}) {
    return `${workRel(config)}/${String(workId ?? '')}/${RUN_MAP_FILE}`;
}

/**
 * The kind of a file: what it is, by its name.
 * @param {string} rel the path of the file
 * @returns {string}
 * @exports
 * @ai.hint pure
 */
export function mapKindOf(rel) {
    const ext = path.extname(String(rel ?? '')).toLowerCase();
    return KINDS.get(ext) ?? 'binary';
}

/**
 * The symbols of a text: the names the code declares.
 * @param {string[]} lines
 * @param {string} kind the kind of the file
 * @returns {Array<{ name: string, kind: string, line: number }>}
 * @ai.hint pure
 */
function extractSymbols(lines, kind) {
    if (kind !== 'code') return [];
    const out = [];
    for (const [index, line] of lines.entries()) {
        for (const [pattern, name] of CODE_SYMBOLS) {
            const match = pattern.exec(line);
            if (!match) continue;
            out.push({ name: match[1], kind: name, line: index + 1 });
            break;
        }
        if (out.length >= 400) break;
    }
    return out;
}

/**
 * The record of one file: what the map knows about it.
 *
 * A file that is too big is indexed by its head: the map says `partial`, and the search falls
 * back to the disk for it.
 * @param {string} root the working directory of the run
 * @param {string} rel the path of the file, relative to the root
 * @param {{ maxFileBytes?: number, maxLines?: number }} [options]
 * @returns {Promise<object|null>} null when the file is not worth indexing
 * @exports
 * @ai.hint io
 */
export async function indexFile(root, rel, { maxFileBytes = 32 * 1024, maxLines = 400 } = {}) {
    const posix = String(rel ?? '').replaceAll('\\', '/');
    if (!posix || posix.includes('..')) return null;
    const segments = posix.split('/');
    if (segments.some((segment) => NOISY.test(segment))) return null;
    if (SECRET.test(segments.at(-1) ?? '')) return null;
    const abs = path.join(path.resolve(root), ...segments);
    const info = await stat(abs).catch(() => null);
    if (!info?.isFile()) return null;

    const kind = mapKindOf(posix);
    const record = {
        bytes: info.size,
        kind,
        mtimeMs: info.mtimeMs,
        lineCount: 0,
        eol: '\n',
        partial: false,
    };
    if (kind === 'image' || kind === 'binary') {
        record.symbols = [];
        return record;
    }
    let text;
    try {
        text = await readFile(abs, 'utf8');
    } catch {
        record.symbols = [];
        return record;
    }
    const all = text.split(/\r?\n/);
    record.lineCount = all.length;
    record.eol = text.includes('\r\n') ? '\r\n' : '\n';
    // The lines are kept whole: the map has to answer a read, not only a search.
    const kept = all.slice(0, maxLines);
    record.partial = all.length > maxLines || info.size > maxFileBytes;
    record.lines = kept;
    record.symbols = extractSymbols(kept, kind);
    return record;
}

/**
 * The files of a directory, the way the map wants them.
 * @param {string} root
 * @param {string} dirRel the directory, relative to the root
 * @param {Array<string>} out
 * @param {number} depth
 * @param {number} maxFiles
 * @returns {Promise<string[]>}
 * @ai.hint io
 */
async function walk(root, dirRel, out, depth, maxFiles) {
    if (depth < 0 || out.length >= maxFiles) return out;
    const dirAbs = dirRel ? path.join(root, ...dirRel.split('/')) : root;
    const entries = await readdir(dirAbs, { withFileTypes: true }).catch(() => []);
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
        if (out.length >= maxFiles) break;
        if (entry.name.startsWith('.') && entry.name !== '.env.example') {
            if (NOISY.test(entry.name)) continue;
        }
        const rel = dirRel ? `${dirRel}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
            if (NOISY.test(entry.name)) continue;
            await walk(root, rel, out, depth - 1, maxFiles);
            continue;
        }
        if (!entry.isFile()) continue;
        out.push(rel);
    }
    return out;
}

/**
 * Build the map of a run and write it to the disk.
 * @param {{ root: string, workId: string, config?: object, paths?: string[]|null, depth?: number,
 *   maxFiles?: number, maxFileBytes?: number, maxLines?: number }} options
 * @returns {Promise<object>} the map
 * @exports
 * @ai.hint io
 */
export async function buildRunMap({
    root,
    workId,
    config = {},
    paths = null,
    depth = 8,
    maxFiles = 2000,
    maxFileBytes = 32 * 1024,
    maxLines = 400,
} = {}) {
    const base = path.resolve(String(root ?? '.'));
    const wanted = Array.isArray(paths) && paths.length ? paths.map(String) : null;
    const list = wanted ?? await walk(base, '', [], depth, maxFiles);
    const files = {};
    for (const rel of list) {
        if (Object.keys(files).length >= maxFiles) break;
        const record = await indexFile(base, rel, { maxFileBytes, maxLines });
        if (record) files[rel] = record;
    }
    const map = {
        version: RUN_MAP_VERSION,
        id: String(workId ?? ''),
        builtAt: new Date().toISOString(),
        root: '.',
        files,
    };
    await saveRunMap({ root, workId, config, map });
    return map;
}

/**
 * Write the map of a run.
 * @param {{ root: string, workId: string, config?: object, map: object }} options
 * @returns {Promise<string>} the path of the file
 * @exports
 * @ai.hint io
 */
export async function saveRunMap({ root, workId, config = {}, map }) {
    const file = runMapFile(root, workId, config);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFileAtomic(file, `${JSON.stringify(map, null, 2)}\n`);
    return file;
}

/**
 * Read the map of a run. A missing or broken map gives null.
 * @param {{ root: string, workId: string, config?: object }} options
 * @returns {Promise<object|null>}
 * @exports
 * @ai.hint io
 */
export async function loadRunMap({ root, workId, config = {} }) {
    const text = await readFile(runMapFile(root, workId, config), 'utf8').catch(() => null);
    if (text === null) return null;
    try {
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object' || parsed.version !== RUN_MAP_VERSION) return null;
        if (!parsed.files || typeof parsed.files !== 'object') parsed.files = {};
        return parsed;
    } catch {
        return null;
    }
}

/**
 * Index one file again and write the map back.
 * @param {{ root: string, workId: string, config?: object, rel: string, map?: object|null,
 *   maxFileBytes?: number, maxLines?: number }} options
 * @returns {Promise<object|null>} the map
 * @exports
 * @ai.hint io
 */
export async function updateRunMap({ root, workId, config = {}, rel, map = null, maxFileBytes, maxLines }) {
    const current = map ?? await loadRunMap({ root, workId, config });
    if (!current) return null;
    const posix = String(rel ?? '').replaceAll('\\', '/');
    const record = await indexFile(root, posix, { maxFileBytes, maxLines });
    if (record) current.files[posix] = record;
    else delete current.files[posix];
    current.builtAt = new Date().toISOString();
    await saveRunMap({ root, workId, config, map: current });
    return current;
}

/**
 * Whether a path is under a directory.
 * @param {string} rel
 * @param {string} dir
 * @returns {boolean}
 * @ai.hint pure
 */
function inDir(rel, dir) {
    let normalized = String(dir ?? '.').replaceAll('\\', '/');
    if (normalized.startsWith('./')) normalized = normalized.slice(2);
    normalized = path.posix.normalize(normalized);
    if (normalized === '.' || normalized === '') return true;
    return rel === normalized || rel.startsWith(`${normalized}/`);
}

/**
 * The matcher of the names of the files: a glob like `*.png`.
 * @param {string} pattern
 * @returns {RegExp|null}
 * @ai.hint pure
 */
function globMatcher(pattern) {
    const text = String(pattern ?? '').trim();
    if (!text) return null;
    const body = text
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*\*\//g, '(?:.*/)?')
        .replace(/\*\*/g, '.*')
        .replace(/\*/g, '[^/]*')
        .replace(/\?/g, '[^/]');
    return new RegExp(`^${body}$`, 'i');
}

/**
 * Search the map of a run.
 *
 * The scopes are the same as the ones of the tool: `path` looks at the names of the files,
 * `symbol` at the names the code declares, `content` at the lines themselves.
 * @param {object} map the map of the run
 * @param {{ query: string, dir?: string, scope?: string, regex?: boolean, glob?: string,
 *   maxResults?: number }} options
 * @returns {{ text: string, count: number, partial: string[] }} the hits, and the files the
 *   map did not read in full
 * @exports
 * @ai.hint pure
 */
export function searchRunMap(map, {
    query,
    dir = '.',
    scope = 'all',
    regex = false,
    glob = '',
    maxResults = 80,
} = {}) {
    const text = String(query ?? '');
    if (!text.trim()) throw new Error('The search needs a query.');
    const needle = text.toLowerCase();
    const files = map?.files ?? {};
    const names = globMatcher(glob);
    const onName = !String(glob ?? '').trim().includes('/');
    const under = Object.keys(files)
        .filter((rel) => inDir(rel, dir))
        .filter((rel) => !names || names.test(onName ? path.posix.basename(rel) : rel))
        .sort();

    const lines = [];
    const partial = [];
    let matcher = null;
    if (regex) {
        try {
            matcher = new RegExp(text, 'i');
        } catch (error) {
            throw new Error(`The regular expression is wrong: ${error.message}`);
        }
    }
    const hit = (line) => (matcher ? matcher.test(line) : line.toLowerCase().includes(needle));

    const push = (line) => {
        if (lines.length >= maxResults) return false;
        lines.push(line);
        return true;
    };

    if (scope === 'path' || scope === 'all') {
        for (const rel of under) {
            if (!hit(rel)) continue;
            if (!push(rel)) break;
        }
    }

    if (scope === 'symbol' || scope === 'all') {
        for (const rel of under) {
            for (const symbol of files[rel]?.symbols ?? []) {
                if (!hit(symbol.name)) continue;
                if (!push(`${rel}:${symbol.line}: ${symbol.kind} ${symbol.name}`)) break;
            }
        }
    }

    if (scope === 'content' || scope === 'all') {
        for (const rel of under) {
            const record = files[rel];
            if (!record) continue;
            if (record.partial) {
                partial.push(rel);
                continue;
            }
            for (const [index, line] of (record.lines ?? []).entries()) {
                if (!hit(line)) continue;
                if (!push(`${rel}:${index + 1}: ${line.trim().slice(0, 240)}`)) break;
            }
        }
    }

    return {
        text: lines.join('\n'),
        count: lines.length,
        partial,
    };
}

/**
 * The files of a directory of the map, by their depth.
 *
 * `depth` counts the directories below the named one: `depth = 1` is the files of the
 * directory itself, `depth = 2` is its direct subdirectories too.
 * @param {object} map
 * @param {{ dir?: string, depth?: number }} [options]
 * @returns {string[]}
 * @exports
 * @ai.hint pure
 */
export function mapFiles(map, { dir = '.', depth = 8 } = {}) {
    const base = String(dir ?? '.').replaceAll('\\', '/').replace(/^\.\//, '');
    const prefix = base && base !== '.' ? `${base}/` : '';
    const max = Math.max(1, Number(depth) || 1);
    const out = [];
    for (const rel of Object.keys(map?.files ?? {})) {
        if (prefix && !rel.startsWith(prefix)) continue;
        const rest = prefix ? rel.slice(prefix.length) : rel;
        const levels = rest.split('/').length;
        if (levels > max) continue;
        out.push(rel);
    }
    return out.sort();
}

/**
 * The summary of the map: the table of contents of the run.
 * @param {object} map
 * @param {{ maxChars?: number, maxFiles?: number }} [options]
 * @returns {string}
 * @exports
 * @ai.hint pure
 */
export function mapSummary(map, { maxChars = 2000, maxFiles = 60 } = {}) {
    const files = Object.entries(map?.files ?? {});
    if (!files.length) return '';
    const lines = ['# The map of the run', ''];
    for (const [rel, record] of files.slice(0, maxFiles)) {
        const marks = [];
        if (record?.lineCount) marks.push(`${record.lineCount} lines`);
        if (record?.symbols?.length) marks.push(`${record.symbols.length} symbols`);
        lines.push(`- ${rel} — ${record?.kind ?? 'file'}${marks.length ? `, ${marks.join(', ')}` : ''}`);
    }
    if (files.length > maxFiles) lines.push(`… and ${files.length - maxFiles} more files`);
    const text = lines.join('\n');
    return text.length <= maxChars ? text : `${text.slice(0, maxChars)}…`;
}

/**
 * Open the map of a run: the file, the data and the search over it.
 *
 * The handle keeps the map in the memory and writes it back when a file of the run changes,
 * so the search of the tools never walks the disk twice.
 * @param {{ root: string, workId: string, config?: object, build?: boolean, depth?: number,
 *   maxFiles?: number, maxFileBytes?: number, maxLines?: number }} options
 * @returns {Promise<object>} the handle of the map
 * @exports
 * @ai.hint io
 */
export async function openRunMap({
    root,
    workId,
    config = {},
    build = true,
    depth = 8,
    maxFiles = 2000,
    maxFileBytes = 32 * 1024,
    maxLines = 400,
} = {}) {
    let data = await loadRunMap({ root, workId, config });
    if (!data && build) {
        data = await buildRunMap({ root, workId, config, depth, maxFiles, maxFileBytes, maxLines });
    }
    const handle = {
        enabled: Boolean(data),
        path: runMapFile(root, workId, config),
        rel: runMapRel(workId, config),
        data: data ?? { version: RUN_MAP_VERSION, id: String(workId ?? ''), files: {} },
        /**
         * The files the map knows.
         * @returns {string[]}
         */
        files() {
            return Object.keys(handle.data.files ?? {});
        },
        /**
         * Search the map.
         * @param {object} options the options of the search
         * @returns {{ text: string, count: number, partial: string[] }}
         */
        search(options) {
            return searchRunMap(handle.data, options);
        },
        /**
         * The table of contents of the run.
         * @param {object} [options]
         * @returns {string}
         */
        summary(options = {}) {
            return mapSummary(handle.data, options);
        },
        /**
         * Index one file again and write the map back.
         * @param {string} rel
         * @returns {Promise<void>}
         */
        async update(rel) {
            const next = await updateRunMap({
                root,
                workId,
                rel,
                map: handle.data,
                maxFileBytes,
                maxLines,
            });
            if (next) handle.data = next;
        },
        /**
         * Write the map to the disk.
         * @returns {Promise<void>}
         */
        async save() {
            await saveRunMap({ root, workId, map: handle.data });
        },
    };
    return handle;
}
