/**
 * @file src/agent/code-mode.js
 * @module agent/code-mode
 * @purpose Code Mode from the side of the parent: the tool that runs a program of the model.
 *
 *   The model asks for Code Mode with one call: it writes a program, and the program does
 *   the work. The parent runs the program in the sandbox and gives the model the answer.
 *
 *   The parent keeps everything that matters: the rights of the tools, the rules of the
 *   access, the map of the run and the log of the work. The sandbox gets a catalogue of
 *   the tools the model may call, and every call travels back here to be run by the
 *   executor of the parent — with the same rules and the same rights as a direct call.
 *
 *   The tools the program may call are the tools the model was given in this turn, minus
 *   the ones that would call the model again: a program that starts a role of its own
 *   would nest a loop inside a loop.
 *
 *   Code Mode is a **write**: the program may change the project through the tools of the
 *   parent. It is therefore behind the write gate of the role, and the turn that carries
 *   it earns the budget of the write.
 *
 *   The model says what the program is for: `purpose` — the purpose of the work,
 *   `goal` — what the program has to achieve, and `expected` — what it must leave
 *   behind, the files and their exact paths. These travel with the program into its
 *   text, so the program is written against a stated goal and not against a guess.
 *
 *   A program may fail, and the house does not give up at the first failure: the **law
 *   of three attempts**. The model repairs the program and it runs again, twice at most.
 *   The repair is a narrow request to the model — the program, the cause and the output
 *   — so it costs little and does not touch the context of the role.
 *
 * @depends shared/code-mode, agent/code-repair, shared/code-cache, agent/tools
 * @usedBy agent/tool-specs, roles/index
 * @exports CODE_MODE_TOOL, codeModeToolSpec, codeModeInstruction, createCodeModeRunner,
 *          codeModeBudgetFor, codeModeCacheKey, codeModeCacheStats
 * @ai.tags house, code-mode, agent, sandbox
 * @ai.hint io
 * @changed 2026-11-30 Программа знает свою цель: purpose, goal и expected едут с ней.
 * @changed 2026-12-02 Закон трёх попыток: провал чинит модель, ходы роли не тратятся.
 * @changed 2026-12-02 Кеш программ: готовая программа живёт в памяти процесса.
 */

import { CODE_MODE_LIMITS, runCodeModeWorker, createCodeModeSpec } from '@u2ai/shared/code-mode';
import { CODE_REPAIR_ATTEMPTS } from '@u2ai/shared/code-repair';
import { createCodeCache, codeCacheKey, codeCacheStats } from '@u2ai/shared/code-cache';

/** The name of the tool that runs a program of the model. */
export const CODE_MODE_TOOL = 'code_mode';

/**
 * The tools the program may not call.
 *
 * A program that starts a role of its own nests a loop inside a loop: the sandbox calls
 * the parent, the parent calls the model, the model calls the sandbox again. The run ends
 * in a budget nobody set.
 */
const FORBIDDEN_IN_CODE = Object.freeze(['subagent', 'code_mode', 'ask_user']);

/**
 * The cache of the programs of the house.
 *
 * Он **общий для пакета**: программа, которую дом уже знает, не переписывается и не
 * собирается заново. Кеш живёт в памяти процесса, и его видит и следующая роль, и
 * следующая попытка того же прогона.
 */
const houseCache = createCodeCache();

/**
 * The key of a program in the cache of the house.
 *
 * The key holds the **text of the program**, the **set of its tools** and the **note**
 * that rides at its head — the purpose, the goal and the standards of the work. The note
 * is part of the program, and программа с другой целью есть другая программа.
 *
 * @param {string} code the text of the program
 * @param {Array<{ name: string }>} tools the catalogue of the program
 * @param {string} note the note at the head of the program
 * @returns {string}
 * @exports
 * @ai.hint pure
 */
export function codeModeCacheKey(code, tools = [], note = '') {
    const names = (Array.isArray(tools) ? tools : [])
        .map((tool) => String(tool?.name ?? '').trim())
        .filter(Boolean);
    return codeCacheKey(`${String(note ?? '')}\n${String(code ?? '')}`, names);
}

/**
 * The report of the cache of the programs: how much it holds and how often it helped.
 *
 * @returns {{ entries: number, bytes: number, hits: number, misses: number }}
 * @exports
 * @ai.hint pure
 */
export function codeModeCacheStats() {
    return codeCacheStats(houseCache);
}

/**
 * The spec of the tool of Code Mode, as the model sees it.
 *
 * @returns {object} the tool in the shape of the Responses API
 * @exports
 * @ai.hint pure
 */
export function codeModeToolSpec() {
    return {
        type: 'function',
        name: CODE_MODE_TOOL,
        description: 'Write a JavaScript program and run it in a sandbox, instead of calling the '
            + 'tools one by one. The program runs in its own worker with its own realm: it has no '
            + 'process, no require and no network, and it cannot touch the disk by itself — but it '
            + 'may call your tools, and every call travels back to this process, which runs it with '
            + 'your rights and your rules. Use it when the work is a sequence of many calls: reading '
            + 'five files and merging them is one program, not six round trips. The program may '
            + 'await, and it may return the answer of the step. Inside it: `await tools.<name>(args)` '
            + 'calls a tool; `catalogue.names` lists the tools you may call; `fs` is a file system '
            + 'in the memory; `shared` is the shared block of the run; `allocate(bytes)` gives a '
            + 'block of memory; `console.log` writes to the output of the run. The libraries of the '
            + 'house are there too: `await library.catalog()` names them, and '
            + '`await library.call("canvas.createCanvas", [800, 600])` calls them — the sandbox '
            + 'has no import, so a library is reached by its name and its member. A native object '
            + 'comes back as an id, and the id is the beginning of the path of the next call. The '
            + 'program runs sandboxed: a loop that never ends is stopped, and a mistake is an '
            + 'error, not a crash of the run. This tool writes: it is behind the write gate, and '
            + 'it earns the budget of the write.',
        parameters: {
            type: 'object',
            properties: {
                code: {
                    type: 'string',
                    description: 'The program. The body of an async function: it may await, and it '
                        + 'may return the answer of the step. The tools are called as '
                        + '`await tools.name({ ... })`.',
                },
                purpose: {
                    type: 'string',
                    description: 'One sentence: what the program has to do. It is written into the '
                        + 'report of the run, and the guides of that purpose come with the write.',
                },
                goal: {
                    type: 'string',
                    description: 'What the program has to achieve, in your own words: the task of '
                        + 'this step, what the program must produce and what it must not touch. '
                        + 'The run brings it with the write, so the program is written against the '
                        + 'right goal and not against a guess.',
                },
                expected: {
                    type: 'string',
                    description: 'What the program must leave behind: the files it has to write, '
                        + 'under which paths, and what each of them must contain. Name the paths '
                        + 'exactly — the run checks them against the files of the step.',
                },
                timeoutMs: {
                    type: 'integer',
                    description: `How long the program may run, in milliseconds. The default is ${CODE_MODE_LIMITS.timeoutMs}.`,
                },
            },
            required: ['code'],
            additionalProperties: false,
        },
    };
}

/**
 * The note that tells a role how Code Mode works.
 *
 * The note goes into the instructions of the role, so the model knows the tool before it
 * spends a turn on it.
 *
 * @param {string[]} names the tools the program may call
 * @param {{ facilities?: object }} [options]
 *   `facilities` says what the host offers the program besides the tools: the access of the
 *   run, for one. The model is told the names, so it looks for them in the catalogue.
 * @returns {string}
 * @exports
 * @ai.hint pure
 */
export function codeModeInstruction(names = [], { facilities = null } = {}) {
    const list = Array.isArray(names) ? names.map((item) => String(item ?? '').trim()).filter(Boolean) : [];
    const facilityList = facilities && typeof facilities === 'object' && !Array.isArray(facilities)
        ? Object.keys(facilities).map((item) => String(item).trim()).filter(Boolean).sort()
        : [];
    return [
        '## Code Mode',
        'You may write a program instead of calling the tools one by one. Call `code_mode` with the',
        'body of an async function; the program runs in a sandbox of its own, and every tool it calls',
        'travels back to this process, which runs it with your rights and your rules.',
        '',
        '```js',
        'const a = await tools.read_file({ path: "a.txt" });',
        'const b = await tools.read_file({ path: "b.txt" });',
        'return { merged: a + b };',
        '```',
        '',
        'Inside the program:',
        '- `await tools.<name>({ ... })` — calls a tool of this step. The answer is the text the tool returned.',
        '- `catalogue.names` — the tools you may call. `catalogue.describe(name)` — what one of them does.',
        '- `fs` — a file system in the memory: `readFile`, `writeFile`, `readdir`, `stat`, `mkdir`, `unlink`.',
        '- `fs.writeText(path, text)` / `fs.readText(path)` — the text as the text, in UTF-8.',
        '- `shared` — the shared block of the run: `shared.view` is a byte view of it.',
        '- `allocate(bytes)` — a block of memory; the pages are taken when the bytes are written.',
        '- `console.log` — the output of the program, which comes back to you with the answer.',
        '',
        '**The virtual file system** — `vfs` — is a file system in the memory with the whole shape',
        'of node:fs: streams, descriptors, and the loading of modules from it. It is not here',
        'always: `vfs.available` says whether it is, and `vfs.reason` says why not.',
        '',
        '```js',
        'if (vfs.available) {',
        '    await vfs.mkdir("/data", { recursive: true });',
        '    await vfs.writeText("/data/notes.txt", "the notes");',
        '    const text = await vfs.readText("/data/notes.txt");',
        '}',
        '```',
        '',
        '**The VFS and the memory are different tools.** `fs` is the data of the program; `vfs` is',
        'a real file system, for the modules and for what does not fit in the memory.',
        '',
        'The libraries of the house are there as well. The sandbox has no `import`, so a library is',
        'reached by its name and its member:',
        '',
        '```js',
        'const catalog = await library.catalog();   // what is installed here',
        'const surface = await library.call("canvas.createCanvas", [800, 600]);',
        'const ctx = await library.call(surface + ".getContext", ["2d"]);',
        'await library.call(ctx + ".fillRect", [0, 0, 800, 600]);',
        'const png = await library.call(surface + ".toDataURL", ["image/png"]);',
        '```',
        '',
        '- `library.catalog()` — the libraries that are installed, and the calls each of them offers.',
        '- `library.call(path, args)` — one call. The path is the library and its member, or the id of',
        '  a handle and its member.',
        '- `library.buffer(bytes)` — the bytes of an argument, when a library wants a binary one.',
        '- `library.base64(bytes)` / `library.bytes(text)` / `library.text(bytes)` — the bytes.',
        '',
        'A native object — a canvas, a document — comes back as an id, and the id is the beginning of',
        'the path of the next call. A call that fails throws, and the program may catch it.',
        '',
        '**The libraries of plain data.** Some libraries hold no native objects at all: they take',
        'plain data and answer with plain data. There is no id in them, and nothing to unwrap:',
        '',
        '```js',
        'const mean = await library.call("math.mean", [[1, 2, 3]]);          // 2',
        'const det = await library.call("math.determinant", [[[1, 2], [3, 4]]]); // -2',
        'const diff = await library.call("pixels.compare", [{',
        '    left, right, width, height,   // the bytes of the pictures, in base64',
        '}]);',
        'const parsed = await library.call("formats.parse", [\'{"a":1}\']);   // the data itself',
        '```',
        '',
        '- `math` — the statistics (`mean`, `median`, `stdev`, `quantile`, `corr`, `linear`) and the',
        '  matrices (`determinant`, `inverse`, `multiply`, `transpose`, `solve`, `svd`).',
        '  **Считай, а не выдумывай:** среднее и отклонение вычисляются домом.',
        '- `pixels` — the pictures: `compare`, `resize`, `metadata`, `decode`, `encode`.',
        '  The bytes of a picture travel в base64.',
        '- `colors` — the colours: `convert`, `parse`, `format`. The house knows every space of the',
        '  colour, so two spellings of the same red become one number.',
        '- `formats` — the formats of the house: `parse`, `encode`, `detect`, `best`, `shape`.',
        '  The formats are JSON, JSON5, JSON6, JSOX, TOON and YAML.',
        '- `media` — WebCodecs (and the JXL/sharp fallback) for pictures, animations and video:',
        '  `decode`, `info`, `frames`, `encode`. Bytes enter and leave in base64; every decoded',
        '  picture and every frame carry `png` and a ready `dataUrl` (`data:image/png;base64,…`).',
        '  To see the frames of a GIF, WebP, APNG or JPEG XL, call `media.frames` with the base64',
        '  of the file and return the `dataUrl` of the frames you need:',
        '  `const f = await library.call("media.frames", [{ media: b64 }]); return f.images.map((x) => x.dataUrl);`',
        '  For a video (MP4/WebM/MKV) `media.frames` samples evenly spaced frames (`count`, default',
        '  12; `times` in ms or `indexes` pick exact ones) and returns their timestamps too.',
        '',
        'The catalogue names the operations of every library: `library.catalog()` says what is',
        'really installed here.',
        '',
        facilityList.length
            ? [
                'The host offers the program more than the tools: **facilities** — the things the house',
                'has and the libraries do not. A facility is called the same way a library is, by its',
                'name, and it answers with plain data. `library.catalog()` lists them, and every one of',
                'them carries what it takes:',
                '',
                ...facilityList.map((name) => `- \`${name}\``),
                '',
                '```js',
                'const catalog = await library.catalog();',
                'const entry = catalog.find((item) => item.name === "access.readFile");',
                'const text = await library.call("access.readFile", [{ path: "src/main.js" }]);',
                '```',
                '',
                'The facilities of the host run in this process, with your rights and your rules: a',
                'facility that writes writes through the same gate as your own write.',
            ].join('\n')
            : '',
        '',
        'The program is sandboxed: it has no `process`, no `require` and no network, a loop that never',
        'ends is stopped, and a mistake is an error you can read. It writes through your tools, so it',
        'is behind the write gate like any other write.',
        list.length ? `The tools of this program: ${list.join(', ')}.` : '',
        '',
        '**Say what the program is for.** In `code_mode` you may name `purpose` — what the program is',
        'for, in a few words. The run answers with the guides of that purpose, and they arrive with the',
        'write: the standards of the platform of today are worth more than your memory of them. You may',
        'name `goal` — what the program has to achieve — and `expected` — what it must leave behind,',
        'the files and their exact paths. The program is then written against a stated goal, and the',
        'run knows which files the program was supposed to produce.',
    ].filter(Boolean).join('\n');
}

/**
 * The budget of the turn that carries a program.
 *
 * A program is a write: it may change the project through the tools of the parent. The turn
 * that carries it earns the budget of the write and not the reduced one of the
 * inspection.
 *
 * A program is text too: the model writes the program, and the program writes the files.
 * The budget of the write is often not enough for the program itself, so the turn that
 * carries a program gets more room — the factor of the config, clamped by the ceiling of
 * the config and by the cap of the model.
 *
 * @param {number|null} cap the cap of the model
 * @param {boolean} writing is the turn a write
 * @param {{ factor?: number, ceiling?: number }} [options] the knobs of the config
 * @returns {number|null} the budget of the turn
 * @exports
 * @ai.hint pure
 */
export function codeModeBudgetFor(cap = null, writing = false, { factor = 2, ceiling = 65_536 } = {}) {
    if (!Number.isSafeInteger(cap) || cap <= 0) return null;
    // The inspection turn has the reduced budget of the read.
    if (!writing) return Math.max(4, Math.floor(cap / 8));
    const mult = Number.isSafeInteger(factor) && factor > 0 ? factor : 1;
    const room = Math.round(Math.pow((Math.min(Math.floor(cap * mult), ceiling)) / ceiling, 1 / 1.5) * ceiling);
    // The budget of the write is never smaller than what the model would take anyway.
    return Math.max(cap, room);
}

/**
 * The runner of Code Mode: the tool that runs a program of the model.
 *
 * The runner holds the executor of the parent and the catalogue of the tools the program
 * may call. Every call of the program travels back here and is run by the executor.
 *
 * **The law of three attempts.** A program may fail, and a failure with a readable cause
 * is a mistake, not a disaster. So the runner does not stop at the first failure: it
 * asks the model to repair the program and runs it again. Three attempts in all; after
 * that the cause is a mistake of the task, and no fourth attempt will find it.
 *
 * The repair is a **narrow request to the model**: the text of the program, the reason of
 * the failure and the output of the run — nothing else. The history of the role does not
 * travel with it, so the repair costs little and does not pollute the context of the role.
 *
 * @param {{ execute?: Function|null, specs?: object[], tools?: string[],
 *   timeoutMs?: number, onEvent?: Function|null, signal?: AbortSignal|null,
 *   shared?: SharedArrayBuffer|null, facilities?: object|null,
 *   facilityDescriptions?: object|null, purposeGuides?: Function|null,
 *   onSpec?: Function|null, repair?: Function|null, maxAttempts?: number }} options
 *   `execute` runs a tool of the parent: `async (name, args) => text`.
 *   `facilities` is the map of the calls the host offers; `facilityDescriptions` says what
 *   every one of them takes.
 *   `purposeGuides` answers with the standards of a purpose: `async (purpose) => text`.
 *   `onSpec` sees the spec of the program before it runs: the caller may read what the
 *   program was told.
 *   `repair` repairs a broken program: `async ({ code, reason, output, error, attempt })`
 *   answers with the new text of the program, or with `null` when it cannot be repaired.
 *   Without it there is one attempt only.
 *   `maxAttempts` — how many attempts the program gets: three by default.
 *   `useVfs` — may the program use the virtual file system? It is off by default: the
 *   module of Node.js is experimental, and the program works without it.
 * @returns {(args: object) => Promise<string>}
 * @exports
 * @ai.hint io
 */
export function createCodeModeRunner({
    execute = null,
    specs = [],
    tools = null,
    timeoutMs = CODE_MODE_LIMITS.timeoutMs,
    onEvent = null,
    signal = null,
    shared = null,
    facilities = null,
    facilityDescriptions = null,
    purposeGuides = null,
    onSpec = null,
    repair = null,
    maxAttempts = CODE_REPAIR_ATTEMPTS,
    useVfs = false,
    cache = null,
} = {}) {
    /**
     * The catalogue of the tools the program may call.
     *
     * The tools of the turn are the tools of the model: a program may not call more than
     * the model itself may call. The tools that would call the model again are not in the
     * catalogue at all.
     *
     * @returns {Array<{ name: string, description: string, parameters: object }>}
     */
    const catalogue = () => {
        const named = Array.isArray(tools) ? new Set(tools) : null;
        const out = [];
        for (const spec of Array.isArray(specs) ? specs : []) {
            const name = String(spec?.name ?? '').trim();
            if (!name) continue;
            if (FORBIDDEN_IN_CODE.includes(name)) continue;
            if (named && !named.has(name)) continue;
            out.push({
                name,
                description: String(spec?.description ?? ''),
                parameters: spec?.parameters ?? null,
            });
        }
        return out;
    };

    const attempts = Number.isSafeInteger(maxAttempts) && maxAttempts > 0
        ? maxAttempts
        : CODE_REPAIR_ATTEMPTS;

    return async function run(args = {}) {
        const code = String(args?.code ?? '');
        const wanted = Number.isSafeInteger(Number(args?.timeoutMs)) && Number(args.timeoutMs) > 0
            ? Number(args.timeoutMs)
            : timeoutMs;
        if (!code.trim()) {
            return 'The program is empty: write the code of the program, or call the tools directly.';
        }
        // **Назначение, цель и ожидаемый результат.** Модель говорит, зачем она пишет
        // программу и что она должна оставить после себя, — и это едет вместе с
        // программой в её текст. Программа знает свою цель, а не только свои вызовы.
        const said = String(args?.purpose ?? '').trim();
        const goal = String(args?.goal ?? '').trim();
        const expected = String(args?.expected ?? '').trim();
        // **Гайды назначения.** Модель сказала, зачем она пишет, — и стандарты под это
        // назначение едут вместе с программой. Знание приходит вовремя, а не лежит в
        // промпте заранее.
        const guides = said && typeof purposeGuides === 'function'
            ? String(await purposeGuides(said) ?? '').trim()
            : '';
        const task = [
            said ? `The purpose of this program: ${said}.` : '',
            goal ? `The goal of the program: ${goal}.` : '',
            expected ? `What the program must leave behind: ${expected}` : '',
        ].filter(Boolean).join('\n');
        // Программа — это код, и текст перед ним сломал бы разбор. Назначение и цель
        // едут с программой **в комментарии**: программа их видит, а код остаётся кодом.
        const note = [guides ? `The standards of this purpose:\n\n${guides}` : '', task]
            .filter(Boolean)
            .join('\n\n');
        // The facilities of the host: the calls the house offers and the libraries do not —
        // the API of the pictures, for one. The functions behind them live in the parent,
        // so the call travels back there over the frame protocol.
        const facilityMap = facilities && typeof facilities === 'object' ? facilities : null;
        const facilityNames = facilityMap
            ? Object.keys(facilityMap).map((item) => String(item).trim()).filter(Boolean)
            : [];

        /**
         * Run one attempt of the program.
         *
         * @param {string} source the text of the program
         * @returns {Promise<object>} the report of the run
         */
        const attemptRun = async (source) => {
            // **The cache of the programs.** The key is the text of the program itself and
            // the set of its tools: the same program with the same surroundings is the
            // same program, whatever the model called it. The cache lives in the memory
            // of the process, and the next call reuses it — and the next attempt of this
            // very run does too.
            //
            // The cache holds the **ready program** — with the purpose and the goal in
            // the comment at its head. The note is the same for every attempt, and
            // building it again each time is work without a reason.
            const key = codeModeCacheKey(source, catalogue(), note);
            const store = cache ?? houseCache;
            let program = store.getValue(key);
            // The house knew this program before: it did not build it again.
            if (program) cached = true;
            if (!program) {
                program = note
                    ? `/*\n${note.replace(/\*\//g, '* /')}\n*/\n\n${source}`
                    : source;
                store.putValue(key, program, Buffer.byteLength(program, 'utf8'));
            }
            const spec = createCodeModeSpec({
                code: program,
                tools: catalogue(),
                timeoutMs: wanted,
                shared: shared ?? null,
                facilities: facilityNames,
                facilityDescriptions: facilityDescriptions ?? null,
                // The virtual file system: node:vfs в памяти, с формой node:fs.
                vfs: useVfs === true,
                // The key of the program in the cache: воркер узнает по нему, что
                // программа уже знана дому.
                cacheKey: key,
            });
            // The caller may read what the program was told before it runs.
            if (typeof onSpec === 'function') {
                try {
                    onSpec(spec);
                } catch {
                    // The caller wanted to look, and its look failed: the program runs anyway.
                }
            }
            return await runCodeModeWorker({
                spec: spec,
                onCall: async (call) => {
                    if (typeof execute !== 'function') {
                        throw new Error('This run has no executor for the tools.');
                    }
                    return await execute(call.name, call.arguments ?? {});
                },
                onFacility: async (path, args) => {
                    const facility = facilityMap?.[path];
                    if (typeof facility !== 'function') {
                        throw new Error(`There is no facility named ${path}.`);
                    }
                    return await facility(args ?? {});
                },
                onEvent,
                signal,
            });
        };

        // **Закон трёх попыток.** Провал — это ошибка с читаемой причиной, а не катастрофа.
        // Дом даёт модели три попытки: провал → починка → снова. Починку делает сама
        // модель, узким запросом, — ходы роли при этом не тратятся.
        let source = code;
        let report = null;
        /** @type {string[]} */
        const failures = [];
        // The house knew this program before: it did not build it again.
        let cached = false;
        for (let attempt = 1; attempt <= attempts; attempt += 1) {
            report = await attemptRun(source);
            if (report.ok) break;
            const why = report.reason === 'timeout'
                ? `The program did not finish in ${wanted} ms. It was stopped.`
                : (report.error || 'The program failed.');
            failures.push(`Attempt ${attempt}: ${why}`);
            // The last attempt is the last one: there is nobody to repair it.
            if (attempt >= attempts) break;
            // Without a repairer there is nobody to fix the program: the house says so and
            // stops, instead of running the same broken program again and again.
            if (typeof repair !== 'function') break;
            let fixed = null;
            try {
                fixed = await repair({
                    code: source,
                    reason: why,
                    output: report.output ?? '',
                    error: report.error ?? '',
                    attempt: attempt + 1,
                    maxAttempts: attempts,
                });
            } catch {
                // The repair itself failed: the house stops at the cause of the failure.
                break;
            }
            const repaired = typeof fixed === 'string' ? fixed : (fixed?.code ?? '');
            if (!repaired.trim() || repaired.trim() === source.trim()) break;
            source = repaired;
        }

        if (!report.ok) {
            const reason = report.reason === 'timeout'
                ? `The program did not finish in ${wanted} ms. It was stopped.`
                : (report.error || 'The program failed.');
            return [
                `The program did not run: ${reason}`,
                failures.length > 1 ? `The attempts:\n${failures.join('\n')}` : '',
                report.output ? `The output before the failure:\n${report.output}` : '',
                failures.length > 1
                    ? 'The program failed three times. Do not call it again: the cause is in the task, not in the code.'
                    : 'Fix the program and call it again.',
            ].filter(Boolean).join('\n');
        }

        const answer = report.value;
        const text = answer === null || answer === undefined
            ? ''
            : (typeof answer === 'string' ? answer : JSON.stringify(answer, null, 2));
        const used = report.calls.map((call) => call.name);
        return [
            'The program ran.',
            said ? `Its purpose: ${said}.` : '',
            failures.length ? `It took ${failures.length + 1} attempts: the first ones failed and were repaired.` : '',
            cached ? 'The house knew this program already and did not build it again.' : '',
            used.length ? `The tools it called: ${used.join(', ')}.` : 'It called no tool.',
            report.output ? `The output of the program:\n${report.output}` : '',
            report.error ? `The errors of the program:\n${report.error}` : '',
            text ? `The answer:\n${text}` : 'It returned nothing.',
        ].filter(Boolean).join('\n');
    };
}
