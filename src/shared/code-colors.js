/**
 * @file src/shared/code-colors.js
 * @module shared/code-colors
 * @purpose The colours of the house, reachable from the code of the model.
 *
 *   A colour is written in many ways: `#ff0000`, `rgb(255 0 0)`, `oklch(62.8% 0.257 29.2)`,
 *   `hsl(0 100% 50%)`. A model that compares them by eye compares the **writing**, not
 *   the colour: two spellings of the same red look different. The house converts them
 *   into one space and lets the program compare the numbers.
 *
 *   The library behind it is **`culori`**: it knows every space of the colour and the
 *   conversions between them. It is optional: a house without it works, and the
 *   catalogue says plainly that it is not there.
 *
 * @depends none
 * @usedBy shared/code-libraries
 * @exports COLOR_NAMES, COLOR_FUNCTIONS, colorConvert, colorParse, colorFormat
 * @ai.tags house, code-mode, colors, culori
 * @ai.hint io
 * @changed 2026-12-02 Цвета Code Mode: culori отвечает за пространства цвета.
 */

/**
 * The names of the operations над цветом.
 *
 * @type {ReadonlyArray<string>}
 * @exports
 * @ai.hint pure
 */
export const COLOR_NAMES = Object.freeze(['convert', 'parse', 'format']);

/**
 * The spaces of the colour, which the house knows.
 *
 * @type {ReadonlyArray<string>}
 * @exports
 * @ai.hint pure
 */
export const COLOR_SPACES = Object.freeze([
    'rgb',
    'hsl',
    'hsv',
    'hwb',
    'lab',
    'lch',
    'oklab',
    'oklch',
    'p3',
    'a98',
    'prophoto',
]);

/**
 * The module of `culori`, or null when the package has no such library.
 *
 * @type {Promise<object|null>|null}
 */
let culoriModule = null;

/**
 * @returns {Promise<object|null>}
 */
async function culoriOf() {
    if (!culoriModule) {
        culoriModule = import('culori').catch(() => null);
    }
    return culoriModule;
}

/**
 * The colour, written as a number: the numbers of it, без его названия.
 *
 * @param {object} color the colour of `culori`
 * @returns {object|null}
 * @ai.hint pure
 */
function plainColor(color) {
    if (!color || typeof color !== 'object') return null;
    const out = {};
    for (const [key, value] of Object.entries(color)) {
        if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
        else if (typeof value === 'string') out[key] = value;
    }
    return Object.keys(out).length ? out : null;
}

/**
 * The colour of the text: разбирается тем, кто умеет.
 *
 * @param {{ text?: string }} request
 * @returns {Promise<{ ok: boolean, color: object|null, error: string|null }>}
 * @exports
 * @ai.hint io
 */
export async function colorParse({ text = '' } = {}) {
    const raw = String(text ?? '').trim();
    if (!raw) {
        return { ok: false, color: null, error: 'the text of the colour is needed' };
    }
    const culori = await culoriOf();
    if (!culori) {
        return { ok: false, color: null, error: 'culori is not installed' };
    }
    try {
        const color = culori.parse(raw);
        if (!color) {
            return { ok: false, color: null, error: 'the text is not a colour' };
        }
        return { ok: true, color: plainColor(color), error: null };
    } catch (error) {
        return { ok: false, color: null, error: error?.message ?? String(error) };
    }
}

/**
 * The colour of the text, в другом пространстве.
 *
 * @param {{ text?: string, space?: string }} request
 * @returns {Promise<{ ok: boolean, color: object|null, error: string|null }>}
 * @exports
 * @ai.hint io
 */
export async function colorConvert({ text = '', space = 'oklch' } = {}) {
    const raw = String(text ?? '').trim();
    if (!raw) {
        return { ok: false, color: null, error: 'the text of the colour is needed' };
    }
    const culori = await culoriOf();
    if (!culori) {
        return { ok: false, color: null, error: 'culori is not installed' };
    }
    const wanted = String(space ?? 'oklch').trim();
    if (!COLOR_SPACES.includes(wanted)) {
        return { ok: false, color: null, error: `the house does not know the space ${wanted}` };
    }
    try {
        const color = culori.converter(wanted)(culori.parse(raw));
        if (!color) {
            return { ok: false, color: null, error: 'the text is not a colour' };
        }
        return { ok: true, color: plainColor(color), error: null };
    } catch (error) {
        return { ok: false, color: null, error: error?.message ?? String(error) };
    }
}

/**
 * The colour of the текста, в виде `#rrggbb`.
 *
 * @param {{ text?: string }} request
 * @returns {Promise<{ ok: boolean, hex: string|null, error: string|null }>}
 * @exports
 * @ai.hint io
 */
export async function colorFormat({ text = '' } = {}) {
    const raw = String(text ?? '').trim();
    if (!raw) {
        return { ok: false, hex: null, error: 'the text of the colour is needed' };
    }
    const culori = await culoriOf();
    if (!culori) {
        return { ok: false, hex: null, error: 'culori is not installed' };
    }
    try {
        const hex = culori.formatHex(culori.parse(raw));
        if (!hex) {
            return { ok: false, hex: null, error: 'the text is not a colour' };
        }
        return { ok: true, hex, error: null };
    } catch (error) {
        return { ok: false, hex: null, error: error?.message ?? String(error) };
    }
}

/**
 * The operations над цветом, by name.
 *
 * @type {Readonly<Record<string, Function>>}
 * @exports
 * @ai.hint pure
 */
export const COLOR_FUNCTIONS = Object.freeze({
    convert: (request) => colorConvert(request ?? {}),
    parse: (request) => colorParse(request ?? {}),
    format: (request) => colorFormat(request ?? {}),
});
