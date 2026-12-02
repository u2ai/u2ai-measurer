/**
 * @file src/assets/tools.js
 * @module assets/tools
 * @purpose The tools of the library for the roles of the house: find an asset, put one in, and
 *          take one out.
 *
 *   The library is shared, so the tools of it are the tools of every system: a role of the
 *   webdev asks the library for a picture that is already there, and the role of the images
 *   puts the picture it made into the library.
 *
 *   Three tools:
 *
 *   - `asset_search` — find an asset by its words. The answer is a list of the assets with
 *     their tags, their frame and the path of the file of each.
 *   - `asset_add` — put a file into the library, with its tags.
 *   - `asset_use` — take an asset out of it: the caller says how it wants the bytes, and the
 *     tool answers with a path, with a data URL, with the base64 itself, or with the bytes
 *     written into the project.
 *
 *   **How the bytes are given.** A picture is used in three ways: as a file that the page
 *   links to, as a data URL that goes into the code, and as bytes that a program reads. So
 *   the tool answers in three ways too, and the caller names the one it needs. The path is
 *   the cheapest, and it is the one a picture of the library usually takes.
 *
 * @depends node:path, node:fs/promises, assets/store, assets/tags, assets/autotags
 * @usedBy u2ai-measurer/agent/tools, u2ai-measurer/commands/assets
 * @exports assetTools, assetUsePayload
 * @ai.tags assets, tools
 * @ai.hint io
 */

import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { openAssetsStore } from './store.js';
import { autoTagsFor } from './autotags.js';

/**
 * The ways the bytes of an asset are given.
 * @type {ReadonlyArray<string>}
 */
export const ASSET_USE_MODES = Object.freeze(['path', 'url', 'base64', 'bytes']);

/**
 * The bytes of an asset, in the form the caller asked for.
 *
 * The path is the path of the file of the library; the URL is the data URL of the bytes; the
 * base64 is the bytes as they are written in the code; the bytes are the bytes themselves,
 * for the callers that read them.
 * @param {{ asset: object, path: string, bytes: Buffer, mode: string }} input
 * @returns {object} the answer of the tool
 */
export function assetUsePayload({ asset, path: file, bytes, mode }) {
    const wanted = String(mode ?? 'path').trim().toLowerCase();
    if (!ASSET_USE_MODES.includes(wanted)) {
        throw new Error(`The mode of the asset must be one of: ${ASSET_USE_MODES.join(', ')}. Got "${mode}".`);
    }
    const base = {
        name: asset.name,
        kind: asset.kind,
        tags: asset.tags,
        width: asset.width,
        height: asset.height,
        bytes: asset.bytes,
        format: asset.format,
        path: file,
    };
    if (wanted === 'path') return { ...base, mode: 'path' };
    if (wanted === 'url') {
        const mime = asset.format === 'svg' ? 'image/svg+xml' : `image/${asset.format || 'png'}`;
        return { ...base, mode: 'url', url: `data:${mime};base64,${bytes.toString('base64')}` };
    }
    if (wanted === 'base64') {
        return { ...base, mode: 'base64', base64: bytes.toString('base64') };
    }
    return { ...base, mode: 'bytes', bytes };
}

/**
 * The tools of the library, for the roles of the house.
 *
 * The library is opened once and kept open: the index of the library is a file, and opening
 * it for every call would cost more than the call itself.
 * @param {{ cwd?: string, config?: object|null, env?: object, library?: object|null }} options
 * @returns {object} the tools of the library, by name
 */
export function assetTools({ cwd = process.cwd(), config = null, env = process.env, library = null } = {}) {
    const home = config?.assets?.home ?? null;
    const store = library;

    /**
     * The library of the run: the one that is open, or a new one.
     * @returns {Promise<object>}
     */
    const open = async () => {
        if (store) return store;
        const { openAssetsStore } = await import('./store.js');
        return await openAssetsStore({ home, env });
    };

    return {
        /**
         * Find an asset by its words.
         * @param {{ query: string, kind?: string|null, limit?: number }} args
         * @returns {Promise<object>}
         */
        async asset_search(args = {}) {
            const libraryNow = await open();
            try {
                const query = String(args.query ?? '').trim();
                if (!query) {
                    return { assets: [], reason: 'Give the words of the search.' };
                }
                const assets = libraryNow.search(query, {
                    kind: args.kind ?? null,
                    limit: Number.isSafeInteger(Number(args.limit)) && Number(args.limit) > 0
                        ? Number(args.limit)
                        : 20,
                });
                return {
                    query,
                    count: assets.length,
                    assets: assets.map((asset) => ({
                        name: asset.name,
                        kind: asset.kind,
                        tags: asset.tags,
                        width: asset.width,
                        height: asset.height,
                        bytes: asset.bytes,
                        format: asset.format,
                        description: asset.description,
                        collection: asset.collection,
                        path: libraryNow.path(asset),
                    })),
                };
            } finally {
                if (!store) libraryNow.close();
            }
        },

        /**
         * Put a file into the library.
         *
         * The tags of the model are added to the tags of the caller when the flag says so.
         * @param {{ file: string, name?: string|null, kind?: string|null, tags?: string[]|string,
         *   collection?: string|null, description?: string, store?: string }} args
         * @returns {Promise<object>}
         */
        async asset_add(args = {}) {
            const libraryNow = await open();
            try {
                const named = await autoTagsFor({
                    client: args.client ?? null,
                    config,
                    file: path.resolve(cwd, String(args.file ?? '')),
                    tags: args.tags ?? [],
                    cwd,
                });
                const asset = await libraryNow.add({
                    file: args.file,
                    name: args.name ?? null,
                    kind: args.kind ?? null,
                    store: args.store ?? config?.assets?.store ?? 'blob',
                    tags: named.tags,
                    collection: args.collection ?? null,
                    description: named.description || args.description || '',
                    cwd,
                });
                return {
                    name: asset.name,
                    kind: asset.kind,
                    tags: asset.tags,
                    width: asset.width,
                    height: asset.height,
                    bytes: asset.bytes,
                    path: libraryNow.path(asset),
                };
            } finally {
                if (!store) libraryNow.close();
            }
        },

        /**
         * Take an asset out of the library.
         *
         * The contract of the project is signed: the next run knows that the file of the
         * project is a copy of the asset of the library.
         * @param {{ name: string, mode?: string, sign?: boolean }} args
         * @returns {Promise<object>}
         */
        async asset_use(args = {}) {
            const libraryNow = await open();
            try {
                const name = String(args.name ?? '').trim();
                if (!name) throw new Error('Give the name of the asset.');
                const asset = libraryNow.get(name);
                if (!asset) throw new Error(`The asset is not in the library: ${name}`);
                const bytes = await libraryNow.read(asset);
                const payload = assetUsePayload({
                    asset,
                    path: libraryNow.path(asset),
                    bytes,
                    mode: args.mode ?? 'path',
                });
                if (args.sign === true) {
                    const { publishAssets } = await import('../core/publish.js');
                    await publishAssets({
                        cwd,
                        assets: [{ name: asset.name, path: payload.path, store: asset.store }],
                    }).catch(() => null);
                }
                return payload;
            } finally {
                if (!store) libraryNow.close();
            }
        },
    };
}
