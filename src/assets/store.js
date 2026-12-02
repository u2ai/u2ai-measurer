/**
 * @file src/assets/store.js
 * @module assets/store
 * @purpose The library of the assets: the files that go into it, the ones that come out of it,
 *          and the soft delete that keeps a deleted asset readable.
 *
 *   The store is the door between the callers and the index. Everything that goes into the
 *   library comes through here, and everything that comes out of it comes through here too.
 *
 *   **Two kinds of files.** A file that belongs to the library is copied into it: the bytes
 *   become a blob, and the index keeps the hash. A file of somebody else is not copied: the
 *   index keeps the path and the hash, and the file stays where it is. The caller says which
 *   kind it wants, and the default is the first one — a file that the library takes is a file
 *   that the library keeps.
 *
 *   **The soft delete.** Removing an asset does not remove the file: the row of the index
 *   gets `deleted = 1`, and the file stays where it is. So a path that is written in the
 *   code of a project, or in the index of another system, does not break at midnight. The
 *   `restore` brings the asset back; the `purge` is the one that removes the file, and it
 *   says so before it does.
 *
 * @depends node:path, node:fs/promises, assets/db, assets/blobs, assets/paths
 * @usedBy u2ai-measurer/agent/tools, u2ai-measurer/commands/assets
 * @exports openAssetsStore, assetKindOf, assetNameOf, assetTagList, storeAdd, storeGet,
 *          storeList, storeSearch, storeUpdate, storeRemove, storeRestore, storePurge,
 *          storeRead, storePath
 * @ai.tags assets, store
 * @ai.hint io
 */

import path from 'node:path';
import { readFile, stat } from 'node:fs/promises';
import { openAssetsDb } from './db.js';
import { hashBytes, readBlob, removeBlob, storeBlob } from './blobs.js';
import { normalizeTags } from './tags.js';
import { defaultAssetsHome, ensureAssetsHome } from './paths.js';

/**
 * The kind of an asset, by the extension of its name.
 *
 * The kind is a guess: the caller may name it, and then the guess is not made.
 * @param {string} file the name of the file
 * @returns {string}
 * @exports
 * @ai.hint pure
 */
export function assetKindOf(file) {
    const ext = path.extname(String(file ?? '')).trim().toLowerCase();
    if (ext === '.svg') return 'svg';
    if (['.mp4', '.webm', '.mov', '.gif'].includes(ext)) return 'video';
    if (['.glb', '.gltf', '.obj', '.fbx'].includes(ext)) return 'model3d';
    if (['.woff', '.woff2', '.ttf', '.otf', '.eot'].includes(ext)) return 'font';
    if (['.ico', '.icns'].includes(ext)) return 'icon';
    if (['.mp3', '.wav', '.ogg', '.flac'].includes(ext)) return 'audio';
    return 'image';
}

/**
 * The name of an asset, by the name of its file: without the path and without the extension.
 * @param {string} file
 * @returns {string}
 * @exports
 * @ai.hint pure
 */
export function assetNameOf(file) {
    const text = String(file ?? '').trim().replace(/\\/g, '/');
    // A path that ends with a separator names a directory, and a directory is not a name.
    if (!text || text.endsWith('/')) return 'asset';
    const base = path.basename(text);
    const ext = path.extname(base);
    const stem = ext ? base.slice(0, -ext.length) : base;
    return stem.trim().toLowerCase().replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '') || 'asset';
}

/**
 * The tags of an asset as a list: the string is split by the comma, and the tags are the
 * tags of the library — one word each, and without the repeats.
 * @param {unknown} tags
 * @returns {string[]}
 * @exports
 * @ai.hint pure
 */
export function assetTagList(tags) {
    return normalizeTags(tags);
}

/**
 * Open the library.
 *
 * The home of the library comes from the environment or from the path the caller names, so
 * the tests and the runs may live in different places without changing the code.
 * @param {{ home?: string|null, env?: object }} [options]
 * @returns {Promise<object>} the library
 * @exports
 * @ai.hint io
 */
export async function openAssetsStore({ home = null, env = process.env } = {}) {
    const root = home ? path.resolve(String(home)) : defaultAssetsHome(env);
    await ensureAssetsHome(root);
    const db = openAssetsDb({ file: path.join(root, 'assets.db'), dir: root });

    /**
     * The absolute path of the file of an asset.
     *
     * A file of the library is a blob; a file of somebody else is the path that the index
     * keeps. The path of a blob is absolute, and the path of a foreign file is absolute too —
     * the index keeps it that way, so the library does not depend on the working directory.
     * @param {object} asset
     * @returns {string}
     */
    const pathOf = (asset) => {
        if (!asset) return '';
        if (asset.store === 'external') return asset.path ?? '';
        return path.join(root, 'blobs', asset.sha256.slice(0, 2), asset.sha256);
    };

    return {
        home: root,
        db,

        /**
         * Put a file into the library.
         *
         * The bytes are read, the hash is counted, and the file is copied into the library —
         * unless the caller says that the file stays where it is. The frame of a picture is
         * read from the header of the file, when the file is a picture.
         * @param {{ file: string, name?: string|null, kind?: string|null, store?: string,
         *   tags?: string[]|string, collection?: string|null, description?: string,
         *   keywords?: string, source?: string|null, cwd?: string }} options
         * @returns {Promise<object>} the row of the asset
         */
        async add({
            file, name = null, kind = null, store = 'blob', tags = [], collection = null,
            description = '', keywords = '', source = null, cwd = process.cwd(),
        } = {}) {
            const asked = String(file ?? '').trim();
            if (!asked) throw new Error('The file of the asset is needed.');
            const abs = path.isAbsolute(asked) ? asked : path.resolve(cwd, asked);
            const info = await stat(abs).catch(() => null);
            if (!info?.isFile()) throw new Error(`The file of the asset is not there: ${asked}`);
            const bytes = await readFile(abs);
            const sha256 = hashBytes(bytes);
            const theKind = kind ? String(kind).trim() : assetKindOf(abs);
            const theName = name ? String(name).trim().toLowerCase() : assetNameOf(abs);

            let blob = null;
            if (store === 'external') {
                // The file stays where it is: the index keeps the path and the hash of it.
                blob = null;
            } else {
                blob = await storeBlob(root, bytes);
            }

            const frame = await pictureFrame(bytes, theKind);
            return db.insert({
                name: theName,
                kind: theKind,
                store: store === 'external' ? 'external' : 'blob',
                sha256,
                bytes: bytes.length,
                format: path.extname(abs).replace(/^\./, '').toLowerCase(),
                width: frame.width,
                height: frame.height,
                collection: collection ?? '',
                description: String(description ?? ''),
                keywords: String(keywords ?? ''),
                tags: assetTagList(tags),
                path: store === 'external' ? abs : (blob?.path ?? ''),
                source: source ?? abs,
            });
        },

        /**
         * One asset by its name, or by its id.
         *
         * A removed asset is not found by its name: the name of a removed asset is free again,
         * and the row of it is found with `includeDeleted`.
         * @param {string|number} nameOrId
         * @param {{ includeDeleted?: boolean }} [options]
         * @returns {object|null}
         */
        get(nameOrId, { includeDeleted = false } = {}) {
            if (typeof nameOrId === 'number') return db.get(nameOrId);
            return db.byNameAny(String(nameOrId ?? ''), { includeDeleted });
        },

        /**
         * Every live asset.
         * @param {{ kind?: string|null, collection?: string|null, limit?: number }} [options]
         * @returns {object[]}
         */
        list(options = {}) {
            return db.list(options);
        },

        /**
         * The assets whose text matches the query.
         * @param {string} query
         * @param {{ kind?: string|null, limit?: number }} [options]
         * @returns {object[]}
         */
        search(query, options = {}) {
            return db.search(query, options);
        },

        /**
         * Change the fields of an asset.
         * @param {string|number} nameOrId
         * @param {object} fields
         * @returns {object|null}
         */
        update(nameOrId, fields = {}) {
            const asset = this.get(nameOrId, { includeDeleted: true });
            if (!asset) return null;
            return db.update(asset.id, fields);
        },

        /**
         * Remove an asset from the library: the row is marked, the file stays.
         * @param {string|number} nameOrId
         * @returns {object|null} the row of the asset
         */
        remove(nameOrId) {
            const asset = this.get(nameOrId, { includeDeleted: true });
            if (!asset) return null;
            return db.update(asset.id, { deleted: true });
        },

        /**
         * Bring a removed asset back.
         * @param {string|number} nameOrId
         * @returns {object|null} the row of the asset
         */
        restore(nameOrId) {
            const asset = db.byNameAny(String(nameOrId ?? '').trim().toLowerCase(), { includeDeleted: true });
            if (!asset) return null;
            return db.update(asset.id, { deleted: false });
        },

        /**
         * Remove the file of an asset for good.
         *
         * The asset leaves the library. The bytes of it stay on the disk when another live
         * asset points at the same blob: the bytes are shared, and the other asset needs
         * them. So the answer says both: whether the asset is gone, and whether the bytes
         * are gone with it.
         * @param {string|number} nameOrId
         * @returns {Promise<{ removed: boolean, blob: boolean, reason: string }>}
         */
        async purge(nameOrId) {
            const asset = this.get(nameOrId, { includeDeleted: true });
            if (!asset) return { removed: false, blob: false, reason: 'the asset is not in the library' };
            const others = db.listAll({ limit: 5000 })
                .filter((item) => item.id !== asset.id && item.sha256 === asset.sha256 && !item.deleted);
            let blob = false;
            if (asset.store !== 'external' && !others.length) {
                blob = await removeBlob(root, asset.sha256);
            }
            db.update(asset.id, { deleted: true });
            return {
                removed: true,
                blob,
                reason: blob
                    ? 'the file is removed'
                    : (others.length
                        ? `the bytes stay: ${others.length} other asset(s) point at them`
                        : 'the file of somebody else stays where it is'),
            };
        },

        /**
         * The bytes of an asset.
         * @param {object} asset
         * @returns {Promise<Buffer>}
         */
        async read(asset) {
            if (!asset) throw new Error('The asset is needed.');
            if (asset.store === 'external') {
                const abs = path.isAbsolute(asset.path) ? asset.path : path.resolve(root, asset.path);
                return await readFile(abs);
            }
            return await readBlob(root, asset.sha256);
        },

        /**
         * The path of the file of an asset.
         * @param {object} asset
         * @returns {string}
         */
        path(asset) {
            return pathOf(asset);
        },

        /**
         * Close the library.
         */
        close() {
            db.close();
        },
    };
}

/**
 * The frame of a picture, read from the header of its bytes.
 *
 * The header of a PNG, a GIF, a JPEG and a WebP carries the size; an SVG has no fixed size,
 * so it gets none.
 * @param {Buffer} bytes
 * @param {string} kind
 * @returns {{ width: number|null, height: number|null }}
 */
function pictureFrame(bytes, kind) {
    const data = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? []);
    try {
        if (kind !== 'svg' && data.length >= 24
            && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) {
            return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
        }
        if (kind !== 'svg' && data.length > 10 && data.subarray(0, 3).toString('ascii') === 'GIF') {
            return { width: data.readUInt16LE(6), height: data.readUInt16LE(8) };
        }
        if (kind !== 'svg' && data.length > 30 && data.subarray(0, 4).toString('ascii') === 'RIFF'
            && data.subarray(8, 12).toString('ascii') === 'WEBP') {
            const chunk = data.subarray(12, 16).toString('ascii');
            if (chunk === 'VP8 ') {
                return { width: data.readUInt16LE(26) & 0x3fff, height: data.readUInt16LE(28) & 0x3fff };
            }
            if (chunk === 'VP8L') {
                const bits = data.readUInt32LE(21);
                return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
            }
            if (chunk === 'VP8X') {
                return {
                    width: 1 + (data[24] | (data[25] << 8) | (data[26] << 16)),
                    height: 1 + (data[27] << 8 | (data[28] << 16)),
                };
            }
        }
    } catch { /* the header lies: the asset gets no frame */ }
    return { width: null, height: null };
}
