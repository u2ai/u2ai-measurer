/**
 * @file src/assets/blobs.js
 * @module assets/blobs
 * @purpose The bytes of the library: the files that belong to it, stored by their hash.
 *
 *   A file of the library is stored by the hash of its bytes: `blobs/<sha[0:2]>/<sha256>`.
 *   Two files with the same bytes are one file on the disk, and the library knows it.
 *
 *   The store is the answer to the question of the path: the file of an asset may be found
 *   by its name, by its hash and by the name of the collection it belongs to — but the
 *   **hash** is the only thing that never changes. So the index keeps the hash, and the
 *   blob keeps the bytes under it.
 *
 *   A file of somebody else is not copied: the index keeps the path of it and the hash of
 *   its bytes, and the blob layer is not asked about it. The two kinds live in one index
 *   and in two places on the disk.
 *
 * @depends node:path, node:fs/promises, node:crypto
 * @usedBy u2ai-measurer/agent/tools, u2ai-measurer/commands/assets
 * @exports blobPath, blobExists, hashBytes, storeBlob, readBlob, blobSize, removeBlob
 * @ai.tags assets, blobs, content-addressed
 * @ai.hint io
 */

import path from 'node:path';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';

/**
 * The hash of the bytes of a file: the name of the blob.
 * @param {Uint8Array|Buffer} bytes
 * @returns {string} the hash, in lower case
 * @exports
 * @ai.hint pure
 */
export function hashBytes(bytes) {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes ?? []);
    return createHash('sha256').update(data).digest('hex');
}

/**
 * The path of a blob: the hash decides the directory and the name.
 * @param {string} home the home of the library
 * @param {string} sha256 the hash of the bytes
 * @returns {string} the absolute path
 * @exports
 * @ai.hint pure
 */
export function blobPath(home, sha256) {
    const hash = String(sha256 ?? '').trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(hash)) {
        throw new Error(`The hash of a blob must be 64 hex characters: "${sha256}".`);
    }
    return path.join(home, 'blobs', hash.slice(0, 2), hash);
}

/**
 * Is there a blob of these bytes in the library?
 * @param {string} home the home of the library
 * @param {string} sha256 the hash of the bytes
 * @returns {Promise<boolean>}
 * @exports
 * @ai.hint io
 */
export async function blobExists(home, sha256) {
    try {
        await stat(blobPath(home, sha256));
        return true;
    } catch {
        return false;
    }
}

/**
 * Put the bytes into the library.
 *
 * The write is whole: the blob is written next to its place and renamed over it, so a
 * crash in the middle leaves no half of a file. A blob that is already there is not written
 * again — the bytes are the same, and the second write would cost nothing but time.
 * @param {string} home the home of the library
 * @param {Uint8Array|Buffer} bytes
 * @returns {Promise<{ sha256: string, path: string, bytes: number, written: boolean }>}
 * @exports
 * @ai.hint io
 */
export async function storeBlob(home, bytes) {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes ?? []);
    const sha256 = hashBytes(data);
    const target = blobPath(home, sha256);
    if (await blobExists(home, sha256)) {
        const info = await stat(target);
        return { sha256, path: target, bytes: info.size, written: false };
    }
    await mkdir(path.dirname(target), { recursive: true });
    const temporary = `${target}.tmp-${process.pid}-${Date.now().toString(36)}`;
    try {
        await writeFile(temporary, data);
        await rename(temporary, target);
    } catch (error) {
        await rm(temporary, { force: true }).catch(() => {});
        throw error;
    }
    return { sha256, path: target, bytes: data.byteLength, written: true };
}

/**
 * Read the bytes of a blob.
 * @param {string} home the home of the library
 * @param {string} sha256 the hash of the bytes
 * @returns {Promise<Buffer>}
 * @exports
 * @ai.hint io
 */
export async function readBlob(home, sha256) {
    return await readFile(blobPath(home, sha256));
}

/**
 * The size of a blob, in bytes; zero when the blob is not there.
 * @param {string} home the home of the library
 * @param {string} sha256 the hash of the bytes
 * @returns {Promise<number>}
 * @exports
 * @ai.hint io
 */
export async function blobSize(home, sha256) {
    const info = await stat(blobPath(home, sha256)).catch(() => null);
    return info ? info.size : 0;
}

/**
 * Remove a blob from the library.
 *
 * The caller decides when it is safe: a blob that another live asset points at stays on the
 * disk, and the check is here.
 * @param {string} home the home of the library
 * @param {string} sha256 the hash of the bytes
 * @returns {Promise<boolean>} whether the blob was removed
 * @exports
 * @ai.hint io
 */
export async function removeBlob(home, sha256) {
    const target = blobPath(home, sha256);
    if (!await blobExists(home, sha256)) return false;
    await rm(target, { force: true });
    return true;
}
