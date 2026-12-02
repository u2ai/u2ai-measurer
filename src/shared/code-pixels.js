/**
 * @file src/shared/code-pixels.js
 * @module shared/code-pixels
 * @purpose The pictures of the house, reachable from the code of the model: the
 *          comparison of two pictures, the resize of one and the reading of its bytes.
 *
 *   A program that works with pictures needs three things: the **bytes** of a picture,
 *   the **size** of one, and the **difference** of two. The house has all three, and
 *   the program may call them.
 *
 *   The rule of the border stays: **nothing of the host crosses it**. A picture goes in
 *   as bytes (base64) and comes back as bytes (base64); the difference comes back as a
 *   number and, if the program asks for it, as the bytes of the picture of the
 *   difference. Nothing native, no handle, no id.
 *
 *   The libraries behind it:
 *
 *   - **`pixelmatch`** — the number of the differing pixels and the picture of them;
 *   - **`pngjs`** — the reading and the writing of the PNG;
 *   - **`sharp`** — the resize and the metadata of a picture;
 *   - **`culori`** — the colours: the conversions between the spaces of the colour.
 *
 *   They are all **optional**: a house without them works, and the catalogue says
 *   plainly which of them is not there.
 *
 * @depends none
 * @usedBy shared/code-libraries
 * @exports PIXEL_NAMES, PIXEL_FUNCTIONS, pixelCompare, pixelResize, pixelMetadata,
 *          pixelDecode, pixelEncode
 * @ai.tags house, code-mode, pixels, compare, resize
 * @ai.hint io
 * @changed 2026-12-02 Пиксели Code Mode: сравнение, изменение размера и чтение байтов.
 */

/**
 * The names of the operations над картинками.
 *
 * @type {ReadonlyArray<string>}
 * @exports
 * @ai.hint pure
 */
export const PIXEL_NAMES = Object.freeze([
    'compare',
    'resize',
    'metadata',
    'decode',
    'encode',
]);

/**
 * The module of `pixelmatch`, or null when the package has no such library.
 *
 * The package is ESM: its default export is the call itself. The call may come under
 * `default` or under `pixelmatch` — depends on how the module is read.
 *
 * @type {Promise<Function|null>|null}
 */
let pixelmatchModule = null;

/**
 * @returns {Promise<Function|null>}
 */
async function pixelmatchOf() {
    if (!pixelmatchModule) {
        pixelmatchModule = import('pixelmatch').then((module) => {
            const fn = module?.default ?? module?.pixelmatch ?? null;
            return typeof fn === 'function' ? fn : null;
        }).catch(() => null);
    }
    return pixelmatchModule;
}

/**
 * The module of `pngjs`, or null when the package has no such library.
 *
 * @type {Promise<object|null>|null}
 */
let pngModule = null;

/**
 * @returns {Promise<object|null>}
 */
async function pngOf() {
    if (!pngModule) {
        pngModule = import('pngjs').catch(() => null);
    }
    return pngModule;
}

/**
 * The module of `sharp`, or null when the package has no such library.
 *
 * @type {Promise<object|null>|null}
 */
let sharpModule = null;

/**
 * @returns {Promise<object|null>}
 */
async function sharpOf() {
    if (!sharpModule) {
        sharpModule = import('sharp').catch(() => null);
    }
    return sharpModule;
}

/**
 * The bytes of an argument: base64 or an array of numbers.
 *
 * @param {unknown} value
 * @returns {Buffer|null}
 * @ai.hint pure
 */
function bytesOf(value) {
    if (value === null || value === undefined) return null;
    if (typeof value === 'string') {
        try {
            return Buffer.from(value, 'base64');
        } catch {
            return null;
        }
    }
    if (value && typeof value === 'object' && typeof value.bytes === 'string') {
        return Buffer.from(value.bytes, 'base64');
    }
    if (Array.isArray(value) && value.every((item) => Number.isInteger(item) && item >= 0 && item <= 255)) {
        return Buffer.from(value);
    }
    return null;
}

/**
 * The base64 of the bytes.
 *
 * @param {Uint8Array|Buffer|null} bytes
 * @returns {string|null}
 * @ai.hint pure
 */
function base64Of(bytes) {
    if (!bytes) return null;
    return Buffer.from(bytes).toString('base64');
}

/**
 * Compare two pictures and answer with the number of the differing pixels.
 *
 * The pictures must be of the same size, and the program says the size: the house does
 * not guess it. The answer holds the number of the differing pixels and, if the program
 * asked for it, the bytes of the picture of the difference.
 *
 * @param {{ left?: unknown, right?: unknown, width?: number, height?: number,
 *   threshold?: number, diff?: boolean }} request
 * @returns {Promise<{ ok: boolean, diff: number|null, ratio: number|null,
 *   width: number|null, height: number|null, diffImage: string|null, error: string|null }>}
 * @exports
 * @ai.hint io
 */
export async function pixelCompare({
    left = null,
    right = null,
    width = null,
    height = null,
    threshold = 0.1,
    diff = false,
} = {}) {
    const a = bytesOf(left);
    const b = bytesOf(right);
    if (!a || !b) {
        return { ok: false, diff: null, ratio: null, width: null, height: null, diffImage: null, error: 'the bytes of the two pictures are needed' };
    }
    const w = Number(width);
    const h = Number(height);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
        return { ok: false, diff: null, ratio: null, width: null, height: null, diffImage: null, error: 'the size of the pictures is needed' };
    }
    const match = await pixelmatchOf();
    if (!match) {
        return { ok: false, diff: null, ratio: null, width: null, height: null, diffImage: null, error: 'pixelmatch is not installed' };
    }    const png = await pngOf();
    if (!png) {
        return { ok: false, diff: null, ratio: null, width: null, height: null, diffImage: null, error: 'pngjs is not installed' };
    }
    try {
        const first = png.PNG.sync.read(a);
        const second = png.PNG.sync.read(b);
        // The picture of the difference: она рисуется, если программа её попросила.
        const target = diff ? new png.PNG({ width: w, height: h }) : null;
        const count = match(first.data, second.data, target?.data ?? null, w, h, {
            threshold: Number.isFinite(Number(threshold)) ? Number(threshold) : 0.1,
        });
        const total = w * h;
        return {
            ok: true,
            diff: count,
            ratio: total ? count / total : 0,
            width: w,
            height: h,
            diffImage: target ? base64Of(png.PNG.sync.write(target)) : null,
            error: null,
        };
    } catch (error) {
        return {
            ok: false,
            diff: null,
            ratio: null,
            width: null,
            height: null,
            diffImage: null,
            error: error?.message ?? String(error),
        };
    }
}

/**
 * Change the size of a picture and answer with its new bytes.
 *
 * @param {{ image?: unknown, width?: number, height?: number, fit?: string,
 *   format?: string }} request
 * @returns {Promise<{ ok: boolean, bytes: string|null, width: number|null,
 *   height: number|null, error: string|null }>}
 * @exports
 * @ai.hint io
 */
export async function pixelResize({
    image = null,
    width = null,
    height = null,
    fit = 'inside',
    format = 'png',
} = {}) {
    const bytes = bytesOf(image);
    if (!bytes) {
        return { ok: false, bytes: null, width: null, height: null, error: 'the bytes of the picture are needed' };
    }
    const sharp = await sharpOf();
    if (!sharp) {
        return { ok: false, bytes: null, width: null, height: null, error: 'sharp is not installed' };
    }
    const w = Number(width);
    const h = Number(height);
    if (!Number.isFinite(w) && !Number.isFinite(h)) {
        return { ok: false, bytes: null, width: null, height: null, error: 'the new size is needed' };
    }
    try {
        let pipe = sharp.default(bytes);
        if (Number.isFinite(w) && Number.isFinite(h)) {
            pipe = pipe.resize(Math.round(w), Math.round(h), { fit: fit === 'fill' ? 'fill' : fit === 'cover' ? 'cover' : 'inside' });
        } else if (Number.isFinite(w)) {
            pipe = pipe.resize(Math.round(w), null);
        } else {
            pipe = pipe.resize(null, Math.round(h));
        }
        const out = await pipe.toFormat(String(format) === 'jpeg' ? 'jpeg' : 'png').toBuffer();
        const meta = await sharp.default(out).metadata();
        return {
            ok: true,
            bytes: base64Of(out),
            width: meta?.width ?? null,
            height: meta?.height ?? null,
            error: null,
        };
    } catch (error) {
        return { ok: false, bytes: null, width: null, height: null, error: error?.message ?? String(error) };
    }
}

/**
 * The size of a picture, without decoding it wholly.
 *
 * @param {{ image?: unknown }} request
 * @returns {Promise<{ ok: boolean, width: number|null, height: number|null,
 *   format: string|null, error: string|null }>}
 * @exports
 * @ai.hint io
 */
export async function pixelMetadata({ image = null } = {}) {
    const bytes = bytesOf(image);
    if (!bytes) {
        return { ok: false, width: null, height: null, format: null, error: 'the bytes of the picture are needed' };
    }
    const sharp = await sharpOf();
    if (!sharp) {
        return { ok: false, width: null, height: null, format: null, error: 'sharp is not installed' };
    }
    try {
        const meta = await sharp.default(bytes).metadata();
        return {
            ok: true,
            width: meta?.width ?? null,
            height: meta?.height ?? null,
            format: meta?.format ?? null,
            error: null,
        };
    } catch (error) {
        return { ok: false, width: null, height: null, format: null, error: error?.message ?? String(error) };
    }
}

/**
 * The raw pixels of a picture: RGBA, по рядам.
 *
 * @param {{ image?: unknown }} request
 * @returns {Promise<{ ok: boolean, width: number|null, height: number|null,
 *   pixels: number[]|null, error: string|null }>}
 * @exports
 * @ai.hint io
 */
export async function pixelDecode({ image = null } = {}) {
    const bytes = bytesOf(image);
    if (!bytes) {
        return { ok: false, width: null, height: null, pixels: null, error: 'the bytes of the picture are needed' };
    }
    const sharp = await sharpOf();
    if (!sharp) {
        return { ok: false, width: null, height: null, pixels: null, error: 'sharp is not installed' };
    }
    try {
        const { data, info } = await sharp.default(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        return {
            ok: true,
            width: info?.width ?? null,
            height: info?.height ?? null,
            pixels: Array.from(data),
            error: null,
        };
    } catch (error) {
        return { ok: false, width: null, height: null, pixels: null, error: error?.message ?? String(error) };
    }
}

/**
 * The picture out of the raw pixels: RGBA, по рядам.
 *
 * @param {{ pixels?: number[], width?: number, height?: number, format?: string }} request
 * @returns {Promise<{ ok: boolean, bytes: string|null, error: string|null }>}
 * @exports
 * @ai.hint io
 */
export async function pixelEncode({ pixels = null, width = null, height = null, format = 'png' } = {}) {
    const w = Number(width);
    const h = Number(height);
    const raw = Array.isArray(pixels) ? Buffer.from(pixels) : null;
    if (!raw || !Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
        return { ok: false, bytes: null, error: 'the pixels and the size of the picture are needed' };
    }
    const sharp = await sharpOf();
    if (!sharp) {
        return { ok: false, bytes: null, error: 'sharp is not installed' };
    }
    try {
        const out = await sharp.default(raw, {
            raw: { width: Math.round(w), height: Math.round(h), channels: 4 },
        }).toFormat(String(format) === 'jpeg' ? 'jpeg' : 'png').toBuffer();
        return { ok: true, bytes: base64Of(out), error: null };
    } catch (error) {
        return { ok: false, bytes: null, error: error?.message ?? String(error) };
    }
}

/**
 * The operations над картинками, by name.
 *
 * @type {Readonly<Record<string, Function>>}
 * @exports
 * @ai.hint pure
 */
export const PIXEL_FUNCTIONS = Object.freeze({
    compare: (request) => pixelCompare(request ?? {}),
    resize: (request) => pixelResize(request ?? {}),
    metadata: (request) => pixelMetadata(request ?? {}),
    decode: (request) => pixelDecode(request ?? {}),
    encode: (request) => pixelEncode(request ?? {}),
});
