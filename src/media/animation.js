/**
 * @file src/media/animation.js
 * @module media/animation
 * @purpose The frames of an animation, and the writing of one.
 *
 *   Анимация — это картинка с несколькими кадрами. Дом читает их и пишет их, но **пока
 *   это не поддержка анимаций**: это **фундамент** под неё. Здесь нет ни сборки GIF из
 *   ролей, ни перекадрирования видео, ни оптимизации палитры — есть только умение
 *   взять кадры и положить их обратно.
 *
 *   Три пути, и у каждого свои сильные стороны:
 *
 *   - **sharp** — GIF и WebP. Он читает кадры по одному (`page` без `animated`) и
 *     пишет анимацию сам, с палитрой и со сжатием. Но **APNG он не умеет**: для него
 *     APNG — просто PNG, и `metadata().pages` у него `undefined`.
 *   - **`upng-js`** — APNG. Он читает и пишет APNG, но его вызов не похож на привычный:
 *     `encode(bufs, w, h, ps, dels)`, где `bufs` — массив сырых RGBA.
 *   - **WebCodecs** — декодер, который понимает все три одинаково и говорит про каждый
 *     кадр его длительность. Он в `src/media/code-media.js`, и он опционален.
 *
 *   **Правило одно: у анимации есть кадры, у кадра есть задержка.** Всё остальное —
 *   деталь.
 *
 * @depends none
 * @usedBy u2ai-measurer/agent/tools
 * @exports ANIMATION_FORMATS, animationFrames, animationInfo, writeAnimation
 * @ai.tags media, animation, gif, webp, apng
 * @ai.hint io
 * @changed 2026-12-02 Фундамент анимаций: чтение кадров и запись GIF/APNG.
 */

import { readAnimationInfo, detectMediaMime } from './image-size.js';

/**
 * The formats the house reads as animations.
 *
 * @type {ReadonlyArray<string>}
 * @exports
 * @ai.hint pure
 */
export const ANIMATION_FORMATS = Object.freeze(['image/gif', 'image/webp', 'image/png']);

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
 * The frames of an animation, one by one, as raw RGBA.
 *
 * **Кадр читается без `animated: true`.** `sharp(gif, {page: 1, animated: true})`
 * отдаёт **полосу** — высоту, умноженную на число кадров, — а `{page: 1}` — один кадр.
 *
 * @param {{ media: Buffer, indexes?: number[]|null, maxFrames?: number }} request
 * @returns {Promise<{ ok: boolean, frames: number, delays: number[], loop: number|null,
 *   duration: number, images: Array<{ index: number, width: number, height: number,
 *   data: Buffer }>, error: string|null }>}
 * @exports
 * @ai.hint io
 */
export async function animationFrames({ media, indexes = null, maxFrames = 512 } = {}) {
    const bytes = Buffer.isBuffer(media) ? media : Buffer.from(media ?? []);
    if (!bytes.length) {
        return {
            ok: false, frames: 0, delays: [], loop: null, duration: 0, images: [],
            error: 'the bytes of the file are needed',
        };
    }
    const mime = detectMediaMime('', bytes);
    const animation = readAnimationInfo(bytes, mime);
    const sharp = await sharpOf();
    if (!sharp) {
        return {
            ok: false, frames: animation.frames, delays: animation.delays, loop: animation.loop,
            duration: animation.duration, images: [], error: 'sharp is not installed',
        };
    }
    try {
        const meta = await sharp.default(bytes, { animated: true }).metadata();
        const count = Number(meta?.pages ?? animation.frames ?? 0);
        const pageHeight = Number(meta?.pageHeight ?? meta?.height ?? 0);
        const asked = indexes === null || indexes === undefined
            ? []
            : (Array.isArray(indexes) ? indexes : [indexes]);
        const wanted = asked
            .map((item) => Number(item))
            .filter((item) => Number.isInteger(item) && item >= 0);
        const list = (wanted.length ? wanted : Array.from({ length: count }, (_, index) => index))
            .slice(0, Math.max(1, Number(maxFrames) || 512));
        const images = [];
        for (const index of list) {
            if (index >= count) continue;
            // **Один кадр — это полоса без `animated`.** Кадр читается точно.
            const raw = await sharp.default(bytes, { page: index })
                .ensureAlpha()
                .raw()
                .toBuffer({ resolveWithObject: true });
            images.push({
                index,
                width: raw?.info?.width ?? 0,
                height: raw?.info?.height ?? 0,
                data: raw?.data ?? Buffer.alloc(0),
            });
        }
        return {
            ok: true,
            frames: count,
            delays: animation.delays,
            loop: animation.loop ?? (meta?.loop === 0 ? 0 : (meta?.loop ?? null)),
            duration: animation.duration,
            images,
            error: null,
        };
    } catch (error) {
        return {
            ok: false, frames: animation.frames, delays: animation.delays, loop: animation.loop,
            duration: animation.duration, images: [], error: error?.message ?? String(error),
        };
    }
}

/**
 * What an animation is: the frames, their delays, the repeats and the whole duration.
 *
 * @param {{ media: Buffer }} request
 * @returns {Promise<{ ok: boolean, frames: number, delays: number[], loop: number|null,
 *   duration: number, mime: string|null, error: string|null }>}
 * @exports
 * @ai.hint io
 */
export async function animationInfo({ media } = {}) {
    const bytes = Buffer.isBuffer(media) ? media : Buffer.from(media ?? []);
    if (!bytes.length) {
        return {
            ok: false, frames: 0, delays: [], loop: null, duration: 0, mime: null,
            error: 'the bytes of the file are needed',
        };
    }
    const mime = detectMediaMime('', bytes);
    const animation = readAnimationInfo(bytes, mime);
    return {
        ok: animation.frames > 0,
        frames: animation.frames,
        delays: animation.delays,
        loop: animation.loop,
        duration: animation.duration,
        mime,
        error: null,
    };
}

/**
 * Write an animation: the frames go in, the file comes out.
 *
 * Формат решает, чем пишется:
 *
 * - **GIF и WebP** — sharp: он сам собирает палитру и сжимает кадры;
 * - **APNG** — `upng-js`: sharp его не умеет.
 *
 * Простая картинка (один кадр) пишется как обычно: анимация из одного кадра — это
 * картинка.
 *
 * @param {{ frames: Array<{ data?: Buffer, bytes?: string }>, width?: number, height?: number,
 *   delays?: number[], loop?: number, format?: string }} request
 * @returns {Promise<{ ok: boolean, bytes: string|null, format: string|null, frames: number,
 *   error: string|null }>}
 * @exports
 * @ai.hint io
 */
export async function writeAnimation({
    frames = [],
    width = null,
    height = null,
    delays = [],
    loop = 0,
    format = 'gif',
} = {}) {
    const list = (Array.isArray(frames) ? frames : [])
        .map((item) => {
            if (!item) return null;
            if (Buffer.isBuffer(item)) return item;
            if (typeof item === 'string') return Buffer.from(item, 'base64');
            if (Buffer.isBuffer(item.data)) return item.data;
            if (typeof item.bytes === 'string') return Buffer.from(item.bytes, 'base64');
            return null;
        })
        .filter(Boolean);
    if (!list.length) {
        return { ok: false, bytes: null, format: null, frames: 0, error: 'the frames of the animation are needed' };
    }
    const kind = String(format ?? 'gif').toLowerCase();
    // **Один кадр — это картинка.** Анимация из одного кадра ничего не анимирует.
    if (list.length === 1 && kind !== 'apng') {
        const sharp = await sharpOf();
        if (!sharp) {
            return { ok: false, bytes: null, format: null, frames: 0, error: 'sharp is not installed' };
        }
        try {
            const out = await sharp.default(list[0]).toFormat(kind === 'webp' ? 'webp' : 'png').toBuffer();
            return { ok: true, bytes: out.toString('base64'), format: kind === 'webp' ? 'webp' : 'png', frames: 1, error: null };
        } catch (error) {
            return { ok: false, bytes: null, format: null, frames: 0, error: error?.message ?? String(error) };
        }
    }
    if (kind === 'apng') {
        const { writeApng } = await import('./apng.js');
        return await writeApng({ frames: list, width, height, delays, loop });
    }
    const sharp = await sharpOf();
    if (!sharp) {
        return { ok: false, bytes: null, format: null, frames: 0, error: 'sharp is not installed' };
    }
    try {
        const w = Number(width);
        const h = Number(height);
        const first = await sharp.default(list[0]).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        const frameWidth = Number.isFinite(w) && w > 0 ? Math.round(w) : (first?.info?.width ?? 0);
        const frameHeight = Number.isFinite(h) && h > 0 ? Math.round(h) : (first?.info?.height ?? 0);
        // **Кадры идут в sharp по порядку, а `join` говорит, что они в полосе.**
        const raw = await sharp.default(list, { join: { across: 1, animated: true } })
            .gif({ loop: Number(loop) || 0, delay: delays })
            .toBuffer();
        return {
            ok: true,
            bytes: raw.toString('base64'),
            format: kind === 'webp' ? 'webp' : 'gif',
            frames: list.length,
            error: null,
        };
    } catch (error) {
        return { ok: false, bytes: null, format: null, frames: 0, error: error?.message ?? String(error) };
    }
}
