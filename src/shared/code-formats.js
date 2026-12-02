/**
 * The formats of the house, reachable from the code of the model.
 *
 *   The house speaks six formats: JSON, JSON5, JSON6, JSOX, TOON and YAML. The model
 *   writes them and the model reads them, and the **parser of the house** knows all six
 *   — it does not guess, it tries and the first that fits wins.
 *
 *   A program of Code Mode may need the same: read a file that is TOON and answer with
 *   JSON5, say. The realm cannot load a module — so the formats come through the facade
 *   of the libraries, exactly like the canvas and the wasm of ImageMagick.
 *
 *   The module is a **thin skin over `shared/formats.js`**: the parser of the house
 *   already knows every format, and there is exactly one parser in the house. The skin
 *   only gives the functions the names the facade calls — и **разворачивает** их ответы:
 *   программе нужен сам разобранный текст, а не обёртка с пометкой «разобралось».
 *
 * @depends shared/formats
 * @usedBy shared/code-libraries
 * @exports FORMAT_NAMES, formatParse, formatEncode, formatDetect, formatBest, formatShape
 * @ai.tags house, code-mode, formats, parse, encode
 * @ai.hint io
 * @changed 2026-12-02 Форматы дома в песочнице Code Mode: JSON, JSON5, JSON6, JSOX, TOON, YAML.
 */

import {
    FORMATS,
    WRITERS,
    bestFormat,
    detectFormat,
    encodeData,
    formatOf,
    parseData,
    shapeOf,
} from './formats.js';

/**
 * The names of the formats of the house.
 *
 * @type {ReadonlyArray<string>}
 * @exports
 * @ai.hint pure
 */
export const FORMAT_NAMES = Object.freeze([
    ...FORMATS.map((format) => format.name),
    ...WRITERS.map((writer) => writer.name),
].filter((name, index, all) => all.indexOf(name) === index));

/**
 * Parse the text of any format the house knows.
 *
 * The answer is **the data itself**, and the format it was read in. A text that is not
 * data is an error: the program sees that it did not read, and says why.
 *
 * @param {string} text
 * @param {{ formats?: string[] }} [options]
 * @returns {{ value: unknown, format: string|null, error: string|null }}
 * @exports
 * @ai.hint io
 */
export function formatParse(text, options = {}) {
    const parsed = parseData(text, options);
    return { value: parsed.value, format: parsed.format, error: parsed.error };
}

/**
 * Write the value in the chosen format.
 *
 * @param {unknown} value
 * @param {string} format
 * @returns {{ text: string, format: string|null, error: string|null }}
 * @exports
 * @ai.hint io
 */
export function formatEncode(value, format = 'json') {
    const encoded = encodeData(value, format);
    return { text: encoded.text, format: encoded.format, error: encoded.error };
}

/**
 * The name of the format of the text, if the house can tell it.
 *
 * @param {string} text
 * @returns {string|null}
 * @exports
 * @ai.hint pure
 */
export function formatDetect(text) {
    return detectFormat(text) ?? formatOf(text);
}

/**
 * The format that is cheaper for the model: the one that takes the fewest tokens.
 *
 * @param {unknown} value
 * @returns {{ format: string, ratio: number }}
 * @exports
 * @ai.hint pure
 */
export function formatBest(value) {
    return bestFormat(value);
}

/**
 * The shape of the data: what it is and how deep it is.
 *
 * @param {unknown} value
 * @returns {object}
 * @exports
 * @ai.hint pure
 */
export function formatShape(value) {
    return shapeOf(value);
}
