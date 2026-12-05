/**
 * @file src/media/apng.js
 * @module media/apng
 * @purpose The APNG of the house: the animated PNG, which sharp does not know.
 *
 *   **APNG — это PNG с двумя лишними чанками.** `acTL` говорит, сколько кадров и сколько
 *   раз анимация повторяется, а `fcTL` — по одному на кадр, с его задержкой. Для sharp
 *   такой файл — просто PNG: `metadata().pages` у него `undefined`.
 *
 *   Поэтому у APNG свой путь: **`upng-js`**. Он читает и пишет APNG, и его вызов не
 *   похож на привычный:
 *
 *   ```js
 *   upng.encode(bufs, w, h, ps, dels)   // bufs — массив сырых RGBA, dels — задержки
 *   upng.decode(buffer)                 // ответ: frames, width, height
 *   ```
 *
 *   **`upng.encode` отдаёт сам `ArrayBuffer`, а не объект с полем `buffer`.** Мелочь,
 *   которая стоит одного дня, если её не знать.
 *
 *   Библиотека опциональна: без неё читается APNG через WebCodecs, а пишется — никак.
 *
 * @depends none
 * @usedBy u2ai-measurer/agent/tools
 * @exports APNG_AVAILABLE, readApng, writeApng
 * @ai.tags media, apng, animation
 * @ai.hint io
 * @changed 2026-12-02 APNG: чтение и запись через upng-js.
 */

/**
 * The module of `upng-js`, or null when the package has no such library.
 *
 * @type {Promise<object|null>|null}
 */
let upngModule = null;

/**
 * @returns {Promise<object|null>}
 */
async function upngOf() {
    if (!upngModule) {
        upngModule = import('upng-js').then((module) => module?.default ?? module).catch(() => null);
    }
    return upngModule;
}

/**
 * Is the APNG of the house here?
 *
 * @returns {Promise<boolean>}
 * @exports
 * @ai.hint io
 */
export async function APNG_AVAILABLE() {
    return Boolean(await upngOf());
}

/**
 * Read an APNG: its frames, their delays and the pixels of each.
 *
 * @param {{ media: Buffer }} request
 * @returns {Promise<{ ok: boolean, width: number|null, height: number|null, frames: number,
 *   delays: number[], images: Array<{ index: number, width: number, height: number,
 *   data: Buffer }>, error: string|null }>}
 * @exports
 * @ai.hint io
 */
export async function readApng({ media } = {}) {
    const bytes = Buffer.isBuffer(media) ? media : Buffer.from(media ?? []);
    if (!bytes.length) {
        return {
            ok: false, width: null, height: null, frames: 0, delays: [], images: [],
            error: 'the bytes of the file are needed',
        };
    }
    const upng = await upngOf();
    if (!upng) {
        return {
            ok: false, width: null, height: null, frames: 0, delays: [], images: [],
            error: 'upng-js is not installed',
        };
    }
    try {
        const decoded = upng.decode(bytes);
        const rgba = upng.toRGBA8(decoded);
        const images = [];
        const delays = [];
        for (const [index, frame] of (rgba ?? []).entries()) {
            images.push({
                index,
                width: frame.width ?? decoded.width ?? 0,
                height: frame.height ?? decoded.height ?? 0,
                data: Buffer.from(frame.data ?? []),
            });
            delays.push(decoded.frames?.[index]?.delay ?? 0);
        }
        return {
            ok: true,
            width: decoded.width ?? null,
            height: decoded.height ?? null,
            frames: images.length,
            delays,
            images,
            error: null,
        };
    } catch (error) {
        return {
            ok: false, width: null, height: null, frames: 0, delays: [], images: [],
            error: error?.message ?? String(error),
        };
    }
}

/**
 * Write an APNG from the frames.
 *
 * @param {{ frames: Buffer[], width?: number, height?: number, delays?: number[],
 *   loop?: number }} request
 * @returns {Promise<{ ok: boolean, bytes: string|null, format: string|null, frames: number,
 *   error: string|null }>}
 * @exports
 * @ai.hint io
 */
export async function writeApng({ frames = [], width = null, height = null, delays = [], loop = 0 } = {}) {
    const list = (Array.isArray(frames) ? frames : []).filter((item) => Buffer.isBuffer(item) && item.length);
    if (!list.length) {
        return { ok: false, bytes: null, format: null, frames: 0, error: 'the frames of the animation are needed' };
    }
    const upng = await upngOf();
    if (!upng) {
        return { ok: false, bytes: null, format: null, frames: 0, error: 'upng-js is not installed' };
    }
    try {
        // **Размер кадра — из первого кадра**, если он не назван: кадры анимации
        // одинаковые, и несовпадение — ошибка, а не повод угадать.
        const first = list[0];
        const pixels = first.length / 4;
        const side = Math.round(Math.sqrt(pixels));
        const w = Number.isFinite(Number(width)) && Number(width) > 0 ? Math.round(Number(width)) : side;
        const h = Number.isFinite(Number(height)) && Number(height) > 0 ? Math.round(Number(height)) : side;
        const raw = list.map((item) => new Uint8Array(item));
        // `ps` — число цветов палитры: 0 означает «без квантования», полный цвет.
        const delays2 = raw.map((_, index) => Number(delays?.[index] ?? 100));
        const encoded = upng.encode(raw, w, h, 0, delays2);
        const buffer = Buffer.from(encoded);
        return {
            ok: true,
            bytes: buffer.toString('base64'),
            format: 'apng',
            frames: raw.length,
            error: null,
        };
    } catch (error) {
        return { ok: false, bytes: null, format: null, frames: 0, error: error?.message ?? String(error) };
    }
}
