/**
 * @file src/media/image-size.js
 * @module media/image-size
 * @purpose The size of a picture, read from its own bytes — and never from the eyes of the model.
 *
 *   Модели, которая рисует, нужен размер картинки: чтобы знать, во сколько пикселей её
 *   рисовать, и чтобы не гадать. В прогоне `P3RE` роль тратила ход на
 *   `magick identify -format "%wx%h %[channels]"` — а это отдельный процесс, отдельная
 *   программа и отдельная зависимость от ImageMagick.
 *
 *   Размер читается из **заголовка файла**: PNG, JPEG, GIF, WebP, AVIF, BMP, ICO. Это
 *   значит, что ответ стоит ничего — ни процесса, ни платы за глаза модели.
 *
 *   У вектора нет фиксированного размера: у него есть `viewBox`, `width` и `height`,
 *   и по `viewBox` рисуют. Поэтому для SVG ответ — это `viewBox` и то, что видно из
 *   `width`/`height`.
 *
 *   У анимированной картинки есть ещё три числа: сколько кадров, сколько миллисекунд
 *   живёт каждый кадр и сколько раз анимация повторяется. Их тоже читают из заголовка.
 *
 *   **Модуль ничего не знает про OpenAI и про клиента.** Он читает файлы и отвечает
 *   числами — и поэтому может уехать в другой пакет дома как есть.
 *
 * @depends node:path, node:fs/promises
 * @usedBy u2ai-measurer/agent/tools
 * @exports MEDIA_EXTENSIONS, MIME_BY_EXTENSION, detectMediaMime, readRasterSize,
 *          readAnimationInfo, svgSize, pictureSize, pictureSizes, formatSize
 * @ai.tags media, size, svg, animation
 * @ai.hint io
 * @changed 2026-12-02 Модуль размера картинки из второй волны: заголовок файла, вектор
 *                       и анимация.
 */

import path from 'node:path';
import { readFile } from 'node:fs/promises';

/** The extensions of the pictures the house reads. */
export const MEDIA_EXTENSIONS = Object.freeze([
    '.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.bmp', '.svg', '.ico',
]);

/** The mime type of a picture, by its extension. */
export const MIME_BY_EXTENSION = Object.freeze({
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.avif': 'image/avif',
    '.bmp': 'image/bmp',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
});

/**
 * The mime type of a picture, by its name and, when the name lies, by its first bytes.
 *
 * Имя файла может соврать: картинка с расширением `.png` может оказаться JPEG. Поэтому
 * приоритет у байтов, а имя — запасной путь.
 *
 * @param {string} filename the name of the file
 * @param {Buffer} [bytes] the first bytes of the file
 * @returns {string|null}
 * @exports
 * @ai.hint pure
 */
export function detectMediaMime(filename, bytes = null) {
    const byBytes = sniffMime(bytes);
    if (byBytes) return byBytes;
    const extension = path.extname(String(filename ?? '')).toLowerCase();
    return MIME_BY_EXTENSION[extension] ?? null;
}

/**
 * The mime type of a picture, by its first bytes.
 *
 * @param {Buffer} [bytes]
 * @returns {string|null}
 * @ai.hint pure
 */
function sniffMime(bytes) {
    if (!Buffer.isBuffer(bytes) || bytes.length < 12) return null;
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
    if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
    if (bytes.toString('latin1', 0, 6) === 'GIF87a' || bytes.toString('latin1', 0, 6) === 'GIF89a') return 'image/gif';
    if (bytes.toString('latin1', 4, 8) === 'ftyp') {
        const brand = bytes.toString('latin1', 8, 12);
        if (brand === 'avif' || brand === 'avis') return 'image/avif';
    }
    if (bytes[0] === 0x42 && bytes[1] === 0x4d) return 'image/bmp';
    if (bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0x00) return 'image/x-icon';
    return null;
}

/**
 * The size of a raster picture, read from the header of the file.
 *
 * Только те форматы, у которых размер лежит в заголовке. Остальные — `null`.
 *
 * @param {Buffer} bytes the bytes of the file
 * @param {string} mime the mime type of the picture
 * @returns {{ width: number|null, height: number|null }}
 * @exports
 * @ai.hint pure
 */
export function readRasterSize(bytes, mime) {
    const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? []);
    try {
        if (mime === 'image/png' && buffer.length > 24) {
            return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
        }
        if (mime === 'image/gif' && buffer.length > 10) {
            return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) };
        }
        if (mime === 'image/webp' && buffer.length > 30) {
            // Варианты VP8, VP8L и VP8X несут размер в разных местах.
            const chunk = buffer.toString('latin1', 12, 16);
            if (chunk === 'VP8 ') {
                return { width: buffer.readUInt16LE(26) & 0x3fff, height: buffer.readUInt16LE(28) & 0x3fff };
            }
            if (chunk === 'VP8L') {
                const bits = buffer.readUInt32LE(21);
                return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
            }
            if (chunk === 'VP8X') {
                return {
                    width: 1 + (buffer[24] | (buffer[25] << 8) | (buffer[26] << 16)),
                    height: 1 + (buffer[27] | (buffer[28] << 8) | (buffer[29] << 16)),
                };
            }
        }
        if (mime === 'image/jpeg') {
            let offset = 2;
            while (offset + 9 < buffer.length) {
                if (buffer[offset] !== 0xff) { offset += 1; continue; }
                const marker = buffer[offset + 1];
                // SOF0..SOF15, кроме маркеров сжатых данных.
                if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
                    return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) };
                }
                offset += 2 + buffer.readUInt16BE(offset + 2);
            }
        }
        if (mime === 'image/avif') {
            const box = findBox(buffer, 'ispe');
            if (box) {
                return { width: buffer.readUInt32BE(box + 4), height: buffer.readUInt32BE(box + 8) };
            }
        }
        if (mime === 'image/bmp' && buffer.length > 26) {
            // Заголовок DIB: ширина и высота — четыре байта, знаковые, со знаком минус
            // у высоты, когда она растёт вверх.
            const width = buffer.readInt32LE(18);
            const height = Math.abs(buffer.readInt32LE(22));
            return { width: width > 0 ? width : null, height: height > 0 ? height : null };
        }
        if (mime === 'image/x-icon' && buffer.length > 6) {
            // ICO: сколько иконок и какая у первой размер (ноль — 256).
            const count = buffer.readUInt16LE(4);
            if (count > 0 && buffer.length > 8) {
                const width = buffer[6] === 0 ? 256 : buffer[6];
                const height = buffer[7] === 0 ? 256 : buffer[7];
                return { width, height };
            }
        }
    } catch {
        return { width: null, height: null };
    }
    return { width: null, height: null };
}

/**
 * The offset of a box of an ISOBMFF-файла (AVIF, MP4): адрес его полезной части.
 *
 * @param {Buffer} buffer
 * @param {string} name the four-letter name of the box
 * @returns {number|null}
 * @ai.hint pure
 */
function findBox(buffer, name) {
    let offset = 0;
    while (offset + 8 <= buffer.length) {
        const size = buffer.readUInt32BE(offset);
        const type = buffer.toString('latin1', offset + 4, offset + 8);
        if (type === name) return offset + 8;
        if (size < 8) return null;
        offset += size;
    }
    return null;
}

/**
 * The animation of a picture: the frames, the delay of each and the number of repeats.
 *
 * Читаются три формата:
 *
 * - **GIF** — логический экран, расширения Graphic Control (задержка в сотых долях
 *   секунды) и NETSCAPE2.0 (число повторов);
 * - **WebP** — чанк `VP8X` (размер холста и признак анимации), `ANIM` (повторы) и
 *   `ANMF` (по одному кадру);
 * - **APNG** — чанки PNG `acTL` (кадры и повторы) и `fcTL` (задержка каждого кадра).
 *
 * @param {Buffer} bytes the bytes of the file
 * @param {string} mime the mime type of the picture
 * @returns {{ frames: number, delays: number[], loop: number|null, duration: number }}
 *   `loop` — `null`, если формат не говорит о повторах; `0` — бесконечный повтор.
 * @exports
 * @ai.hint pure
 */
export function readAnimationInfo(bytes, mime) {
    const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? []);
    const none = { frames: 0, delays: [], loop: null, duration: 0 };
    try {
        if (mime === 'image/gif') return gifAnimation(buffer);
        if (mime === 'image/webp') return webpAnimation(buffer);
        if (mime === 'image/png') return apngAnimation(buffer);
    } catch {
        return none;
    }
    return none;
}

/**
 * The animation of a GIF: the frames, their delays and the number of repeats.
 *
 * @param {Buffer} buffer
 * @returns {{ frames: number, delays: number[], loop: number|null, duration: number }}
 * @ai.hint pure
 */
function gifAnimation(buffer) {
    const delays = [];
    let frames = 0;
    let loop = null;
    let pending = 0;
    let offset = 13;
    while (offset < buffer.length) {
        const marker = buffer[offset];
        if (marker === 0x3b) break;
        if (marker === 0x21) {
            // Расширение: у него есть метка и цепочка подблоков.
            const label = buffer[offset + 1];
            offset += 2;
            if (label === 0xf9) {
                // Graphic Control: размер блока (4), флаги (1), задержка (2 байта,
                // сотые доли секунды), индекс прозрачного цвета (1).
                const size = buffer[offset];
                pending = buffer.readUInt16LE(offset + 2) * 10;
                offset += size + 1;
                continue;
            }
            if (label === 0xff) {
                // Application extension: NETSCAPE2.0 несёт число повторов.
                const size = buffer[offset];
                const name = buffer.toString('latin1', offset + 1, offset + 1 + size);
                if (/NETSCAPE/i.test(name)) {
                    // Подблок: длина (1), номер подблока (1), повторы (2 байта).
                    const sub = offset + 1 + size;
                    if (buffer[sub + 1] === 0x01) loop = buffer.readUInt16LE(sub + 2);
                }
                offset += 1 + size;
                offset = skipSubBlocks(buffer, offset);
                continue;
            }
            offset = skipSubBlocks(buffer, offset);
            continue;
        }
        if (marker === 0x2c) {
            // Описание картинки: девять байт после маркера, потом — палитра (если
            // она своя), потом байт минимальной длины LZW, потом данные.
            frames += 1;
            delays.push(pending);
            pending = 0;
            const flags = buffer[offset + 9];
            offset += 10;
            if (flags & 0x80) {
                // Своя палитра: её размер — степень двойки, умноженная на три.
                offset += 3 * (2 ** ((flags & 0x07) + 1));
            }
            offset += 1;
            offset = skipSubBlocks(buffer, offset);
            continue;
        }
        offset += 1;
    }
    const duration = delays.reduce((sum, delay) => sum + delay, 0);
    return { frames, delays, loop, duration };
}

/**
 * The end of a chain of sub-blocks: они идут, пока не придёт нулевой байт.
 *
 * @param {Buffer} buffer
 * @param {number} offset the first byte of the chain
 * @returns {number} the offset after the chain
 * @ai.hint pure
 */
function skipSubBlocks(buffer, offset) {
    let at = offset;
    while (at < buffer.length && buffer[at] !== 0) at += buffer[at] + 1;
    return at + 1;
}

/**
 * The animation of a WebP: the frames, their delays and the number of repeats.
 *
 * @param {Buffer} buffer
 * @returns {{ frames: number, delays: number[], loop: number|null, duration: number }}
 * @ai.hint pure
 */
function webpAnimation(buffer) {
    const delays = [];
    let frames = 0;
    let loop = null;
    let offset = 12;
    while (offset + 8 <= buffer.length) {
        const type = buffer.toString('latin1', offset, offset + 4);
        const size = buffer.readUInt32LE(offset + 4);
        const data = offset + 8;
        if (type === 'ANIM' && data + 6 <= buffer.length) {
            // Фон (4 байта) и число повторов (2 байта).
            loop = buffer.readUInt16LE(data + 4);
        }
        if (type === 'ANMF' && data + 16 <= buffer.length) {
            // Один кадр: положение, размер, длительность (3 байта) и флаги.
            frames += 1;
            delays.push(buffer.readUIntLE(data + 12, 3));
        }
        offset = data + size + (size & 1);
    }
    const duration = delays.reduce((sum, delay) => sum + delay, 0);
    return { frames, delays, loop, duration };
}

/**
 * The animation of an APNG: the frames, their delays and the number of repeats.
 *
 * APNG — это PNG с двумя лишними чанками: `acTL` говорит, сколько кадров и сколько
 * раз анимация повторяется, а `fcTL` — по одному на кадр, с его задержкой.
 *
 * @param {Buffer} buffer
 * @returns {{ frames: number, delays: number[], loop: number|null, duration: number }}
 * @ai.hint pure
 */
function apngAnimation(buffer) {
    const delays = [];
    let frames = 0;
    let loop = null;
    let offset = 8;
    while (offset + 8 <= buffer.length) {
        const length = buffer.readUInt32BE(offset);
        const type = buffer.toString('latin1', offset + 4, offset + 8);
        const data = offset + 8;
        if (type === 'acTL' && data + 8 <= buffer.length) {
            frames = buffer.readUInt32BE(data);
            loop = buffer.readUInt32BE(data + 4);
        }
        if (type === 'fcTL' && data + 26 <= buffer.length) {
            // Задержка: числитель и знаменатель. Знаменатель ноль — это сотые доли.
            const numerator = buffer.readUInt16BE(data + 20);
            const denominator = buffer.readUInt16BE(data + 22);
            const delay = denominator === 0
                ? numerator * 10
                : Math.round((numerator / denominator) * 1000);
            delays.push(delay);
        }
        if (type === 'IEND') break;
        offset += 12 + length;
    }
    const duration = delays.reduce((sum, delay) => sum + delay, 0);
    return { frames, delays, loop, duration };
}

/**
 * The size of a vector graphic: its `viewBox` and its `width`/`height`.
 *
 * У SVG нет фиксированного размера: он тянется. Но у него есть **два** числа, которые
 * важны:
 *
 * - `viewBox` — координатное пространство, в котором нарисован вектор. По нему рисуют:
 *   это «размер в единицах рисунка»;
 * - `width`/`height` — размер, который вектор **просит**. Он в единицах CSS, и часто
 *   процентный.
 *
 * @param {string} text the text of the file
 * @returns {{ width: number|null, height: number|null, viewBox: string|null,
 *   unit: string, ratio: number|null }}
 * @exports
 * @ai.hint pure
 */
export function svgSize(text) {
    const source = String(text ?? '');
    const empty = { width: null, height: null, viewBox: null, unit: 'px', ratio: null };
    if (!source.trim()) return empty;
    // `viewBox="0 0 100 100"` — четыре числа, и первые два это начало координат.
    const box = /viewBox\s*=\s*["']([^"']+)["']/i.exec(source);
    let width = null;
    let height = null;
    let viewBox = null;
    let unit = 'px';
    if (box) {
        viewBox = box[1].trim();
        const parts = viewBox.split(/[\s,]+/).map(Number).filter((item) => Number.isFinite(item));
        if (parts.length === 4) {
            width = parts[2];
            height = parts[3];
        }
    }
    // `width="24"` и `height="24"`, и единица рядом: `24px`, `24em`, `100%`.
    const w = /\bwidth\s*=\s*["']([^"']+)["']/i.exec(source);
    const h = /\bheight\s*=\s*["']([^"']+)["']/i.exec(source);
    const number = (value) => {
        const parsed = /^(-?[\d.]+)\s*([a-z%]*)$/i.exec(String(value ?? '').trim());
        if (!parsed) return null;
        const size = Number(parsed[1]);
        if (!Number.isFinite(size)) return null;
        if (parsed[2]) unit = parsed[2];
        return size;
    };
    if (w) width = number(w[1]) ?? width;
    if (h) height = number(h[1]) ?? height;
    // Процент не даёт размера: он говорит «сколько дадут», а не «сколько есть».
    if (unit === '%') {
        width = null;
        height = null;
    }
    const ratio = width && height ? Math.round((width / height) * 1000) / 1000 : null;
    return { width, height, viewBox, unit, ratio };
}

/**
 * The size of a picture of the project.
 *
 * @param {string} root the working directory of the project
 * @param {string} file the path of the picture, relative to the project
 * @returns {Promise<{ path: string, mime: string|null, width: number|null, height: number|null,
 *   viewBox: string|null, ratio: number|null, bytes: number|null, frames: number,
 *   delays: number[], loop: number|null, duration: number, error: string|null }>}
 * @exports
 * @ai.hint io
 */
export async function pictureSize(root, file) {
    const rel = String(file ?? '').trim().replace(/\\/g, '/');
    if (!rel) {
        return {
            path: '', mime: null, width: null, height: null, viewBox: null, ratio: null,
            bytes: null, frames: 0, delays: [], loop: null, duration: 0,
            error: 'The path is empty.',
        };
    }
    const full = path.isAbsolute(rel) ? rel : path.resolve(root, rel);
    let bytes;
    try {
        bytes = await readFile(full);
    } catch (error) {
        return {
            path: rel, mime: null, width: null, height: null, viewBox: null, ratio: null,
            bytes: null, frames: 0, delays: [], loop: null, duration: 0,
            error: `The file is not readable: ${error?.message ?? error}`,
        };
    }
    const mime = detectMediaMime(full, bytes);
    if (mime === 'image/svg+xml' || /\.svg$/i.test(rel)) {
        const size = svgSize(bytes.toString('utf8'));
        return {
            path: rel,
            mime: 'image/svg+xml',
            width: size.width,
            height: size.height,
            viewBox: size.viewBox,
            ratio: size.ratio,
            bytes: bytes.length,
            frames: 0,
            delays: [],
            loop: null,
            duration: 0,
            error: null,
        };
    }
    const size = readRasterSize(bytes, mime);
    const animation = readAnimationInfo(bytes, mime);
    const known = size.width !== null && size.height !== null;
    return {
        path: rel,
        mime,
        width: size.width,
        height: size.height,
        viewBox: null,
        ratio: size.width && size.height ? Math.round((size.width / size.height) * 1000) / 1000 : null,
        bytes: bytes.length,
        frames: animation.frames,
        delays: animation.delays,
        loop: animation.loop,
        duration: animation.duration,
        error: known ? null : 'The size of this format is not read.',
    };
}

/**
 * The sizes of several pictures of the project.
 *
 * @param {string} root the working directory of the project
 * @param {string[]} files the paths, relative to the project
 * @returns {Promise<object[]>}
 * @exports
 * @ai.hint io
 */
export async function pictureSizes(root, files = []) {
    const out = [];
    for (const file of Array.isArray(files) ? files : []) {
        out.push(await pictureSize(root, file));
    }
    return out;
}

/**
 * The size of a picture, in one line.
 *
 * @param {object} size the size
 * @returns {string}
 * @exports
 * @ai.hint pure
 */
export function formatSize(size) {
    if (!size) return '';
    if (size.error && size.width === null) return `${size.path}: ${size.error}`;
    const parts = [];
    if (size.width !== null && size.height !== null) parts.push(`${size.width}×${size.height}`);
    if (size.viewBox) parts.push(`viewBox ${size.viewBox}`);
    if (size.ratio !== null && size.ratio !== undefined) parts.push(`the ratio ${size.ratio}`);
    if (size.bytes !== null && size.bytes !== undefined) parts.push(`${size.bytes} bytes`);
    if (size.frames > 1) {
        const repeats = size.loop === 0 ? 'endless' : (size.loop ?? 'once');
        parts.push(`${size.frames} frames, ${size.duration} ms, ${repeats}`);
    }
    return parts.length ? `${size.path}: ${parts.join(', ')}` : `${size.path}: the size is unknown`;
}
