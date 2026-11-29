/**
 * @file src/shared/model-format.js
 * @module shared/model-format
 * @purpose The format of the data that goes to the model and comes back from it.
 *
 *   Данные идут к модели в том формате, в котором их дешевле всего прочитать, и
 *   приходят в том, в котором модель их написала. Модуль решает две задачи:
 *
 *   1. **Кодирование** — `encodeForModel(value)` выбирает формат по **форме данных** и
 *      пишет в него. Однородные таблицы — TOON (он сжимает поля и стоит на треть
 *      дешевле JSON); вложенные и неоднородные — JSON5 (он читается как JSON и стоит
 *      меньше); строка, число и логика — JSON (его понимает любой хост).
 *   2. **Разбор** — `parseFromModel(text)` разбирает ответ модели в любом формате, что
 *      дом знает, и **отличает данные от прозы**.
 *
 *   Формат ответа модели и формат данных в запросе — **разные вещи**. Модель отвечает
 *   в том формате, в котором её попросили (схема ответа роли — это JSON), а читает она
 *   то, что дом прислал. Поэтому кодирование выбирается по данным, а не по схеме.
 *
 * @depends shared/formats
 * @usedBy roles/index, agent/tools, openai/responses
 * @exports encodeForModel, parseFromModel, formatHint
 * @ai.tags house, formats, model, tokens
 * @ai.hint pure
 * @changed 2026-11-29 Формат данных для модели выбирается по форме: TOON на однородных
 *                       таблицах, JSON5 на вложенных, JSON на всём прочем.
 */

import { parseData, encodeData, bestFormat } from './formats.js';

/**
 * The data in the format that is most advantageous for the model.
 *
 * The choice is made by the **shape of the data**, and not by taste: TOON на вложенном
 * проигрывает JSON, и «выгодный» формат, который больше, — не выгодный.
 *
 * @param {unknown} value the data
 * @param {{ format?: string|null, indent?: number }} [options]
 *   `format` names the format to use. Without it — выбирается по форме данных.
 * @returns {{ text: string, format: string, reason: string }}
 * @exports
 * @ai.hint pure
 */
export function encodeForModel(value, { format = null, indent = 2 } = {}) {
    const chosen = format
        ? { format: String(format).trim().toLowerCase(), reason: 'The format was named.' }
        : bestFormat(value);
    const encoded = encodeData(value, chosen.format);
    if (!encoded.ok) {
        // Формат не пишется — пишем JSON: он пишется всегда.
        const fallback = encodeData(value, 'json');
        return {
            text: fallback.text,
            format: 'json',
            reason: `${chosen.reason} The format ${chosen.format} failed, so it is JSON.`,
        };
    }
    // Отступы стоят токенов: у ответа модели они не нужны, а у данных — тем более.
    const text = indent > 0 ? encoded.text : encoded.text.replace(/\n\s*/g, '\n');
    return { text, format: encoded.format, reason: chosen.reason };
}

/**
 * The answer of the model, in the data it holds.
 *
 * **Проза — это не данные.** Ответ «the file is written» разбирается свободным форматом
 * в строку, и роль решила бы, что получила структуру. Модуль отличает данные от фразы
 * и говорит, когда это фраза.
 *
 * @param {string} text the answer of the model
 * @param {{ formats?: string[] }} [options]
 * @returns {{ ok: boolean, value: unknown, format: string|null, error: string|null }}
 * @exports
 * @ai.hint pure
 */
export function parseFromModel(text, options = {}) {
    const parsed = parseData(text, options);
    if (!parsed.ok) {
        return { ...parsed, error: 'The answer of the model holds no data in any format the house knows.' };
    }
    return parsed;
}

/**
 * The hint for the model: the format, in one line.
 *
 * Модель, которая пишет в TOON, должна знать, что от неё ждут TOON, и видеть пример.
 * Без примера модель пишет JSON — и половина выгоды теряется.
 *
 * @param {string} format the name of the format
 * @returns {string}
 * @exports
 * @ai.hint pure
 */
export function formatHint(format) {
    const name = String(format ?? '').trim().toLowerCase();
    if (name === 'toon') {
        return [
            'The answer is in TOON. The header of an array says how many rows it has and',
            'what fields they have: `name[3]{id,title}:` and then one row per element, indented',
            'by two spaces. The values are separated by commas, and a value that holds a comma',
            'or a quote is put in quotes.',
        ].join('\n');
    }
    if (name === 'json5') {
        return [
            'The answer is in JSON5: the same as JSON, but the keys need no quotes, the strings',
            'may be single-quoted, the commas may hang, and `//` comments are allowed.',
        ].join('\n');
    }
    if (name === 'json6') {
        return [
            'The answer is in JSON6: the same as JSON5, and the numbers may hold `_` between the',
            'digits, the strings may be written with back-ticks, and a newline may live inside',
            'a quoted string.',
        ].join('\n');
    }
    if (name === 'jsox') {
        return [
            'The answer is in JSOX: the same as JSON6, and the dates, the big numbers and the',
            'typed arrays travel as themselves.',
        ].join('\n');
    }
    if (name === 'yaml') {
        return 'The answer is in YAML: the keys are followed by a colon, and the nesting is the indentation.';
    }
    return 'The answer is in JSON.';
}

/**
 * The format of the answer of a role, chosen by the **shape of its schema**.
 *
 * Схема ответа — это обещание структуры: список шагов, список файлов, список замечаний.
 * Когда такой список длинный и у его элементов **одинаковые поля**, TOON складывает поля
 * в строку заголовка и стоит втрое дешевле JSON. Когда поля разные или вложенные — TOON
 * раздувает строку, и выигрывает JSON5.
 *
 * **Ограничение, которое важнее выгоды.** Ответ роли приходит как вызов инструмента со
 * схемой, а аргументы вызова хост читает **только как JSON**. Сказать модели «пиши в
 * TOON» там, где ответ уходит вызовом инструмента, — значит сломать разбор ответа.
 * Поэтому формат ответа выбирается лишь там, где ответ идёт **текстом**:
 *
 * - роль без схемы отвечает текстом — формат можно выбрать;
 * - роль со схемой отвечает вызовом инструмента — формат остаётся JSON.
 *
 * @param {object|null} schema the schema of the answer of the role
 * @param {object} [config] the config of the house
 * @returns {string|null} the name of the format, or null when the answer is JSON
 * @exports
 * @ai.hint pure
 */
export function outputFormatFor(schema, config = {}) {
    // Формат ответа задаёт оператор: молча менять формат нельзя.
    const asked = String(config?.models?.outputFormat ?? config?.outputFormat ?? '').trim().toLowerCase();
    if (asked && asked !== 'auto') return asked;
    // Схема отвечает вызовом инструмента, и аргументы вызова — это JSON. Формат там
    // менять нельзя: хост его иначе не прочитает.
    if (!schema || typeof schema !== 'object') return null;
    // Схема — это объект с полями, и у каждого поля своя форма. Формат ответа выбирает
    // **главное** поле: то, ради которого роль и отвечает.
    const fields = Array.isArray(schema.properties) ? schema.properties : Object.values(schema.properties ?? {});
    const tables = fields.filter((field) => {
        if (!field || typeof field !== 'object') return false;
        if (field.type !== 'array') return false;
        const items = field.items;
        if (!items || typeof items !== 'object') return false;
        // Таблица: у её элементов есть **несколько** полей, и все они простые.
        const properties = items.properties;
        if (!properties || typeof properties !== 'object') return false;
        const keys = Object.keys(properties);
        if (keys.length < 2) return false;
        return keys.every((key) => {
            const type = properties[key]?.type;
            return type === 'string' || type === 'number' || type === 'integer' || type === 'boolean';
        });
    });
    if (!tables.length) return null;
    return 'toon';
}
