/**
 * @file src/assets/paths.js
 * @module assets/paths
 * @purpose The home of the library of assets: where it lives, what is inside it, and the paths
 *          of its parts.
 *
 *   The library is shared: every system of the house may put a file into it and take one out
 *   of it. So it lives in the home of the user and not in the project: `~/.ai-assets`, or
 *   whatever `AI_ASSETS_HOME` names.
 *
 *   Inside it:
 *
 *   - `assets.db` — the index: what is in the library, its tags, its collections;
 *   - `blobs/` — the bytes of the files that belong to the library, by their hash.
 *
 *   A file that belongs to somebody else stays where it is: the index keeps the path and the
 *   hash of it, and the library does not copy it. So the home has two parts, and the second
 *   one may be empty.
 *
 * @depends node:os, node:path
 * @usedBy u2ai-measurer/agent/tools, u2ai-measurer/commands/assets
 * @exports defaultAssetsHome, assetsHomeFile, assetsBlobsDir, assetsDbFile, ensureAssetsHome
 * @ai.tags assets, paths, home
 * @ai.hint pure
 */

import os from 'node:os';
import path from 'node:path';

/**
 * The home of the library of assets: `AI_ASSETS_HOME`, or `~/.ai-assets`.
 * @param {object} [env]
 * @returns {string} the absolute path
 * @exports
 * @ai.hint pure
 */
export function defaultAssetsHome(env = process.env) {
    const asked = String(env?.AI_ASSETS_HOME ?? '').trim();
    return asked ? path.resolve(asked) : path.join(os.homedir(), '.ai-assets');
}

/**
 * The file of the index of the library.
 * @param {string} home
 * @returns {string} the absolute path
 * @exports
 * @ai.hint pure
 */
export function assetsHomeFile(home) {
    return path.join(home, 'assets.db');
}

/**
 * The directory of the bytes of the library.
 * @param {string} home
 * @returns {string} the absolute path
 * @exports
 * @ai.hint pure
 */
export function assetsBlobsDir(home) {
    return path.join(home, 'blobs');
}

/**
 * The file of the index of the library.
 * @param {string} home
 * @returns {string} the absolute path
 * @exports
 * @ai.hint pure
 */
export function assetsDbFile(home) {
    return assetsHomeFile(home);
}

/**
 * Create the home of the library and its directories when they are missing.
 *
 * Best effort: a read-only home must not break a run that only reads the library, so a
 * failure here is not an error.
 * @param {string} home
 * @returns {Promise<void>}
 * @exports
 * @ai.hint io
 */
export async function ensureAssetsHome(home) {
    const { mkdir } = await import('node:fs/promises');
    for (const dir of [home, assetsBlobsDir(home)]) {
        try {
            await mkdir(dir, { recursive: true });
        } catch { /* ignore */ }
    }
}
