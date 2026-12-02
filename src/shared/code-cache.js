/**
 * @file src/shared/code-cache.js
 * @module shared/code-cache
 * @purpose The cache of the programs of Code Mode: the code that once ran, kept in the
 *          memory of the process, ready to run again.
 *
 *   A program of Code Mode is text, and text is cheap to write and cheap to lose. The
 *   model writes a program, the program runs, the run ends — and the text of the program
 *   dies with the turn that carried it. When the same work is needed again (another role,
 *   another step, another attempt), the model writes the same program from scratch, and
 *   writes it slightly differently every time.
 *
 *   The cache keeps the text of the programs that ran: **in the memory of the process**,
 *   not on the disk. The disk is for the product and for the state of the run; the cache
 *   is a scratch of the house — fast, private, and gone when the process is gone.
 *
 *   The key of an entry is the **content** of the program, not its name: the same text
 *   with the same set of tools is the same program, whatever the model called it. The key
 *   also holds the version of the contract of Code Mode: a program of an older contract
 *   is a different program.
 *
 *   The cache is bounded three ways, because an unbounded cache in a long run is a leak:
 *   the entries expire by time (TTL), the number of the entries is capped, and the sum of
 *   their bytes is capped too — one huge program must not eat the memory of the house.
 *
 * @depends node:crypto
 * @usedBy agent/code-mode
 * @exports CODE_CACHE_VERSION, CODE_CACHE_LIMITS, createCodeCache, codeCacheKey,
 *          codeCacheStats
 * @ai.tags house, code-mode, cache, memory
 * @ai.hint io
 * @changed 2026-12-02 The cache of the programs: the text of a program lives in the memory
 *                       of the process, and may be run again without being written again.
 * @changed 2026-12-02 The value of the entry may be anything: the house keeps the ready
 *                       program, not just its text.
 */

import { createHash } from 'node:crypto';

/** The version of the layout of a key of the cache. */
export const CODE_CACHE_VERSION = 1;

/**
 * The limits of the cache of the programs.
 */
export const CODE_CACHE_LIMITS = Object.freeze({
    /** How long an entry lives, in milliseconds (30 minutes). */
    ttlMs: 30 * 60 * 1000,
    /** The number of the entries the cache holds. */
    maxEntries: 64,
    /** The sum of the bytes of the entries of the cache (4 MB). */
    maxBytes: 4 * 1024 * 1024,
    /** The biggest program the cache keeps (512 KB). */
    maxProgramBytes: 512 * 1024,
});

/**
 * The hash of a text: hex sha256, the first 32 characters.
 *
 * @param {string} text
 * @returns {string}
 * @ai.hint pure
 */
function hashOf(text) {
    return createHash('sha256').update(String(text ?? '')).digest('hex').slice(0, 32);
}

/**
 * The key of an entry: the text of the program, the set of the tools and the version of
 * the contract of Code Mode.
 *
 * The text is hashed: a key of a megabyte of code is not a key, a hash of it is.
 *
 * @param {string} code the text of the program
 * @param {string[]|null} tools the names of the tools of the program
 * @param {number|string} version the version of the contract of Code Mode
 * @returns {string} the key
 * @exports
 * @ai.hint pure
 */
export function codeCacheKey(code, tools = null, version = CODE_CACHE_VERSION) {
    const text = String(code ?? '');
    const names = Array.isArray(tools)
        ? tools.map((name) => String(name ?? '').trim()).filter(Boolean).sort().join(',')
        : String(tools ?? '');
    // The hash holds the text of the program and its surroundings: the same program with
    // other tools is another program, and the key must tell them apart.
    return `${CODE_CACHE_VERSION}:${names}:${hashOf(`${text}\n${names}\n${version}`)}`;
}

/**
 * The cache of the programs: the text of the programs that ran, in the memory.
 *
 * @param {{ ttlMs?: number, maxEntries?: number, maxBytes?: number,
 *   maxProgramBytes?: number, now?: Function }} [options]
 *   `now` is the source of time: `Date.now` by default. It is here for the tests.
 * @returns {{ get: Function, put: Function, getValue: Function, putValue: Function,
 *   has: Function, remove: Function, clear: Function, size: Function, bytes: Function,
 *   stats: Function }}
 * @exports
 * @ai.hint io
 */
export function createCodeCache({
    ttlMs = CODE_CACHE_LIMITS.ttlMs,
    maxEntries = CODE_CACHE_LIMITS.maxEntries,
    maxBytes = CODE_CACHE_LIMITS.maxBytes,
    maxProgramBytes = CODE_CACHE_LIMITS.maxProgramBytes,
    now = Date.now,
} = {}) {
    /** @type {Map<string, { code: string, bytes: number, at: number, uses: number }>} */
    const entries = new Map();
    const ttl = Number.isSafeInteger(ttlMs) && ttlMs > 0 ? ttlMs : CODE_CACHE_LIMITS.ttlMs;
    const capEntries = Number.isSafeInteger(maxEntries) && maxEntries > 0
        ? maxEntries
        : CODE_CACHE_LIMITS.maxEntries;
    const capBytes = Number.isSafeInteger(maxBytes) && maxBytes > 0
        ? maxBytes
        : CODE_CACHE_LIMITS.maxBytes;
    const capProgram = Number.isSafeInteger(maxProgramBytes) && maxProgramBytes > 0
        ? maxProgramBytes
        : CODE_CACHE_LIMITS.maxProgramBytes;
    let used = 0;
    let hits = 0;
    let misses = 0;

    /**
     * The sum of the bytes of the entries that are alive.
     * @returns {number}
     * @ai.hint pure
     */
    const bytesOf = () => {
        let sum = 0;
        for (const entry of entries.values()) sum += entry.bytes;
        return sum;
    };

    /**
     * Drop the entries that expired.
     * @returns {void}
     */
    const sweep = () => {
        const moment = Number(now()) || 0;
        for (const [key, entry] of [...entries.entries()]) {
            if (moment - entry.at < ttl) continue;
            entries.delete(key);
            used -= entry.bytes;
        }
        if (used < 0) used = 0;
    };

    /**
     * Drop the oldest entries until the cache fits its limits.
     * @returns {void}
     */
    const trim = () => {
        // First by the number of the entries, then by the total weight. The entries are
        // dropped in the order of their insertion: a Map in JavaScript iterates in it.
        while (entries.size > capEntries) {
            const oldest = entries.keys().next().value;
            if (oldest === undefined) break;
            const entry = entries.get(oldest);
            entries.delete(oldest);
            used -= entry?.bytes ?? 0;
        }
        while (used > capBytes && entries.size > 0) {
            const oldest = entries.keys().next().value;
            if (oldest === undefined) break;
            const entry = entries.get(oldest);
            entries.delete(oldest);
            used -= entry?.bytes ?? 0;
        }
        if (used < 0) used = 0;
    };

    return {
        /**
         * The number of the entries that are alive.
         * @returns {number}
         */
        size: () => {
            sweep();
            return entries.size;
        },

        /**
         * The sum of the bytes of the entries that are alive.
         * @returns {number}
         */
        bytes: () => {
            sweep();
            return bytesOf();
        },

        /**
         * Is the program in the cache?
         * @param {string} key
         * @returns {boolean}
         */
        has: (key) => {
            sweep();
            return entries.has(String(key ?? ''));
        },

        /**
         * The text of the program, or null when it is not in the cache.
         * @param {string} key
         * @returns {string|null}
         */
        get: (key) => {
            sweep();
            const id = String(key ?? '');
            const found = entries.get(id);
            if (!found) {
                misses += 1;
                return null;
            }
            // The fresh entry goes to the end: it is used more often, and it outlives
            // its neighbours.
            entries.delete(id);
            found.uses += 1;
            found.at = Number(now()) || 0;
            entries.set(id, found);
            hits += 1;
            return found.code;
        },

        /**
         * Keep the text of the program.
         * @param {string} key
         * @param {string} code the text of the program
         * @returns {boolean} whether the program was kept
         */
        put: (key, code) => {
            const text = String(code ?? '');
            if (!text.trim()) return false;
            const size = Buffer.byteLength(text, 'utf8');
            // A program that is too big is not kept: it would eat the memory of the house.
            if (size > capProgram) return false;
            sweep();
            const id = String(key ?? '');
            const old = entries.get(id);
            if (old) {
                used -= old.bytes;
                entries.delete(id);
            }
            entries.set(id, { code: text, bytes: size, at: Number(now()) || 0, uses: 0 });
            used += size;
            trim();
            return true;
        },

        /**
         * The value of the program, or null when it is not in the cache.
         *
         * The value may be **any**: у скомпилированной программы это `vm.Script`, и он
         * переиспользуется следующим прогоном — компиляция стоит 0.002 мс, а вот
         * поднятие воркера — десять.
         *
         * @param {string} key
         * @returns {unknown|null}
         */
        getValue: (key) => {
            sweep();
            const id = String(key ?? '');
            const found = entries.get(id);
            if (found === undefined) {
                misses += 1;
                return null;
            }
            // The fresh entry goes to the end: it is used more often, and it outlives
            // its neighbours.
            entries.delete(id);
            found.uses += 1;
            found.at = Number(now()) || 0;
            entries.set(id, found);
            hits += 1;
            return found.code;
        },

        /**
         * Keep a **value** of the program: the compiled script, or что угодно.
         *
         * Ключ и вес — те же, что у текста: программа та же, и весит она столько же.
         * Значение может быть любым: скомпилированный `vm.Script` лежит здесь и
         * переиспользуется следующим прогоном.
         *
         * @param {string} key
         * @param {unknown} value the value of the program
         * @param {number} [bytes] the weight of the value, если он не текст
         * @returns {boolean} whether the value was kept
         */
        putValue: (key, value, bytes = null) => {
            if (value === null || value === undefined) return false;
            const size = Number.isSafeInteger(bytes) && bytes >= 0
                ? bytes
                : Buffer.byteLength(String(value ?? ''), 'utf8');
            if (size > capProgram) return false;
            sweep();
            const id = String(key ?? '');
            const old = entries.get(id);
            if (old) {
                used -= old.bytes;
                entries.delete(id);
            }
            entries.set(id, { code: value, bytes: size, at: Number(now()) || 0, uses: 0 });
            used += size;
            trim();
            return true;
        },

        /**
         * Forget one program.
         * @param {string} key
         * @returns {boolean}
         */
        remove: (key) => {
            const id = String(key ?? '');
            const old = entries.get(id);
            if (!old) return false;
            entries.delete(id);
            used -= old.bytes;
            return true;
        },

        /**
         * Forget everything.
         * @returns {void}
         */
        clear: () => {
            entries.clear();
            used = 0;
        },

        /**
         * The report of the cache: how much it holds and how often it helped.
         * @returns {{ entries: number, bytes: number, hits: number, misses: number,
         *   ttlMs: number, maxEntries: number, maxBytes: number }}
         */
        stats: () => {
            sweep();
            return {
                entries: entries.size,
                bytes: bytesOf(),
                hits,
                misses,
                ttlMs: ttl,
                maxEntries: capEntries,
                maxBytes: capBytes,
            };
        },
    };
}

/**
 * The report of a cache: the numbers of its entries.
 *
 * @param {object|null} cache the cache
 * @returns {object}
 * @exports
 * @ai.hint pure
 */
export function codeCacheStats(cache) {
    if (!cache || typeof cache.stats !== 'function') {
        return { entries: 0, bytes: 0, hits: 0, misses: 0 };
    }
    return cache.stats();
}
