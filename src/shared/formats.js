/**
 * @file src/shared/formats.js
 * @module shared/formats
 * @purpose The universal parser of the house: it understands every format the house speaks.
 *
 *   Данные приходят к модели и уходят от неё в разных форматах: строгий JSON от пайплайна,
 *   JSON5 от модели, который пишет «почти JSON», YAML от пользователя, TOON от инструмента,
 *   который экономит токены. Разбирать это в восьми местах отдельно — значит забыть
 *   формат в одном из них.
 *
 *   Модуль делает три вещи:
 *
 *   1. **Разбирает** — `parseData(text)` понимает JSON, JSON5, JSON6, JSOX, TOON и YAML, и
 *      не гадает: формат определяется по тому, что сходится.
 *   2. **Кодирует** — `encodeData(value, format)` пишет в выбранный формат.
 *   3. **Выбирает формат** — `bestFormat(value)` говорит, какой формат выгоднее для модели.
 *
 *   Форматы стоят в порядке **строгости к свободе**: JSON5 разбирает почти всё, что
 *   разбирает JSON6, а JSON6 — почти всё, что разбирает JSOX. Порядок проб — от самого
 *   строгого к самому свободному, и первый, кто разобрал, и есть ответ: более свободный
 *   формат разбирает всё, что разбирает строгий, и потому может **съесть** текст, который
 *   стогий бы отверг.
 *
 *   Чего модуль **не** делает: он не угадывает формат по расширению файла и не
 *   спрашивает модель, когда формат нестандартный. Нестандартный формат — это отдельная
 *   задача: модель должна сгенерировать нормальный формат, а парсер — честно сказать,
 *   что не разобрал.
 *
 * @depends json5, json-6, jsox, yaml, @toon-format/toon
 * @usedBy util/text, openai/responses, agent/tools
 * @exports FORMATS, parseData, encodeData, bestFormat, detectFormat, formatOf
 * @ai.tags house, formats, parse, encode
 * @ai.hint pure
 * @changed 2026-11-29 Универсальный парсер дома: JSON, JSON5, JSON6, JSOX, TOON, YAML.
 */

import JSON5 from 'json5';
import JSON6 from 'json-6';
import JSOX from 'jsox';
import YAML from 'yaml';
import { encode as toonEncode, decode as toonDecode } from '@toon-format/toon';

/**
 * The formats of the house, from the strictest to the loosest.
 *
 * Порядок важен: он же — порядок проб. Строгий JSON разбирает меньше всего, и потому
 * проверяется первым: если он разобрал, то это точно JSON.
 *
 * **YAML стоит не по строгости, а по форме.** Он разбирает `a: 1` как строку `"a"`, и
 * потому JSOX съедает YAML раньше него. YAML узнаётся по форме — «строка: значение» без
 * фигурных скобок, — и проверяется первым среди свободных форматов.
 *
 * @type {ReadonlyArray<{ name: string, parse: Function, encode?: Function }>}
 * @exports
 * @ai.hint pure
 */
export const FORMATS = Object.freeze([
    { name: 'json', parse: (text) => JSON.parse(text) },
    { name: 'json5', parse: (text) => JSON5.parse(text) },
    { name: 'json6', parse: (text) => JSON6.parse(text) },
    { name: 'jsox', parse: (text) => JSOX.parse(text) },
    { name: 'toon', parse: (text) => toonDecode(text) },
    { name: 'yaml', parse: (text) => YAML.parse(text) },
]);

/**
 * The formats that can write.
 *
 * TOON пишет лучше всех для модели, но не для всех данных: он выигрывает на однородных
 * массивах и проигрывает на глубоко вложенных. YAML пишет, но он медленный и не строгий.
 *
 * @type {ReadonlyArray<{ name: string, encode: Function }>}
 * @exports
 * @ai.hint pure
 */
export const WRITERS = Object.freeze([
    { name: 'toon', encode: (value) => toonEncode(value) },
    { name: 'json5', encode: (value) => JSON5.stringify(value, null, 2) },
    { name: 'json6', encode: (value) => JSON6.stringify(value, null, 2) },
    { name: 'jsox', encode: (value) => JSOX.stringify(value, null, 2) },
    { name: 'yaml', encode: (value) => YAML.stringify(value) },
    { name: 'json', encode: (value) => JSON.stringify(value, null, 2) },
]);

/**
 * The name of the format of the text.
 *
 * @param {string} text the text
 * @returns {string|null} the name of the format, or null when the text is not data
 * @exports
 * @ai.hint pure
 */
export function detectFormat(text) {
    const raw = String(text ?? '').trim();
    if (!raw) return null;
    // TOON узнаётся по заголовку массива: `name[3]{a,b}:` или `name[3]:`.
    if (/^[A-Za-z_$][\w$-]*\[\d+\](\{[^}]*\})?:/m.test(raw)) return 'toon';
    // YAML — по строкам «ключ: значение» без фигурных скобок.
    if (/^[^\s{[\]"'#].*:\s+\S/m.test(raw) && !raw.includes('{') && !raw.includes('[')) return 'yaml';
    return null;
}

/**
 * The name of the format the text is written in, if the house can tell.
 *
 * @param {string} text the text
 * @returns {string|null}
 * @exports
 * @ai.hint pure
 */
export function formatOf(text) {
    const raw = String(text ?? '').trim();
    if (!raw) return null;
    const guessed = detectFormat(raw);
    if (guessed) return guessed;
    for (const format of FORMATS) {
        try {
            format.parse(raw);
            return format.name;
        } catch { /* the next one */ }
    }
    return null;
}

/**
 * Parse the text of any format the house knows.
 *
 * Порядок проб — не по строгости, а по **форме**: сначала форматы, которые узнаются по
 * виду текста (TOON — по заголовку массива, YAML — по строкам «ключ: значение»), потом
 * JSON, JSON5, JSON6 и JSOX — от строгого к свободному.
 *
 * The order matters twice over. Формат, узнаваемый по форме, проверяется **первым**:
 * иначе свободный JSOX съест YAML (`a: 1` — это для него строка `"a"`). А среди
 * JSON-подобных — от строгого к свободному: тот, кто разобрал первым, и есть формат.
 *
 * The result says which format won: `parseData` не молчит о том, что он нашёл, — иначе
 * вызов не знает, в каком формате писать ответ.
 *
 * @param {string|unknown} text the text, or a value that is already data
 * @param {{ formats?: string[] }} [options]
 *   `formats` names the formats to try, in order. By default — все.
 * @returns {{ ok: boolean, value: unknown, format: string|null, error: string|null }}
 * @exports
 * @ai.hint pure
 */
export function parseData(text, { formats = null } = {}) {
    if (text && typeof text === 'object') {
        return { ok: true, value: text, format: null, error: null };
    }
    const raw = String(text ?? '').trim();
    if (!raw) return { ok: false, value: null, format: null, error: 'The text is empty.' };
    const wanted = Array.isArray(formats) && formats.length
        ? formats.map((name) => String(name ?? '').trim()).filter(Boolean)
        : null;
    const list = wanted
        ? FORMATS.filter((format) => wanted.includes(format.name))
        : FORMATS;

    // Форматы, которые узнаются по виду текста, идут первыми: они не «строже» и не
    // «свободнее» — они **узнаваемы**.
    const byShape = list.filter((format) => format.name === 'toon' || format.name === 'yaml');
    const byParse = list.filter((format) => format.name !== 'toon' && format.name !== 'yaml');

    let last = null;
    for (const format of [...byShape, ...byParse]) {
        // Формат по виду проверяется, только если текст действительно на него похож.
        if (format.name === 'toon' && detectFormat(raw) !== 'toon') continue;
        if (format.name === 'yaml' && detectFormat(raw) !== 'yaml') continue;
        try {
            const value = format.parse(raw);
            if (value === undefined) continue;
            // **Проза — это не данные.** YAML разбирает любую фразу в строку, а JSOX — в
            // слово до первого пробела: ответ модели «no plan here» стал бы данными. Строка
            // без структуры — это текст, а не ответ.
            if (typeof value === 'string' && !isStructured(value, raw)) continue;
            return { ok: true, value, format: format.name, error: null };
        } catch (error) {
            last = error;
        }
    }
    return {
        ok: false,
        value: null,
        format: null,
        error: last?.message ?? 'The text is not a format the house knows.',
    };
}

/**
 * Is the string a **structure** or a **phrase**?
 *
 * Свободный формат разбирает любую фразу в строку: YAML — всю фразу, JSOX — слово до
 * первого пробела. Строка-структура — это когда в тексте есть **две** строки, или в
 * строке есть фигурная скобка: у ответа модели есть форма, а у фразы — нет.
 *
 * @param {string} value the value the parser gave
 * @param {string} raw the text that was parsed
 * @returns {boolean}
 * @exports
 * @ai.hint pure
 */
export function isStructured(value, raw) {
    const text = String(raw ?? '').trim();
    if (!text) return false;
    // Скобка или двоеточие — это структура: объект, массив или отображение YAML.
    if (/[{}[\]:]/.test(text)) return true;
    // Две строки — это структура: список или отображение.
    const lines = text.split('\n').filter((line) => line.trim());
    if (lines.length >= 2) return true;
    // Одно слово без пробелов — это, может быть, имя: `42`, `true`, `null`.
    if (!/\s/.test(text)) return true;
    // Строка в кавычках — это тоже данные: `"a string"`.
    if (/^(['"`]).*\1$/.test(text)) return true;
    return false;
}

/**
 * Write the value in the format.
 *
 * @param {unknown} value the value
 * @param {string} [format] the name of the format: `toon`, `json5`, `json6`, `jsox`, `yaml`, `json`
 * @returns {{ ok: boolean, text: string, format: string|null, error: string|null }}
 * @exports
 * @ai.hint pure
 */
export function encodeData(value, format = 'json') {
    const name = String(format ?? 'json').trim().toLowerCase();
    const writer = WRITERS.find((item) => item.name === name);
    if (!writer) {
        return { ok: false, text: '', format: null, error: `The house does not write ${name}.` };
    }
    try {
        return { ok: true, text: writer.encode(value), format: name, error: null };
    } catch (error) {
        return { ok: false, text: '', format: name, error: error?.message ?? String(error) };
    }
}

/**
 * How uniform the data is: доля элементов массива с одинаковыми ключами.
 *
 * TOON выигрывает на однородных данных и проигрывает на вложенных. Это число решает,
 * какой формат выгоднее.
 *
 * **Глубоко вложенные данные не считаются однородными, даже если у массива одинаковые
 * ключи.** TOON складывает поля массива в строку заголовка, и вложенный объект внутри
 * строки не помещается: он раздувает строку, а не сжимает её. Поэтому однородность
 * считается по **глубине**: объект считается однородным, только если его поля — примитивы.
 *
 * @param {unknown} value the value
 * @returns {number} 0..1
 * @exports
 * @ai.hint pure
 */
export function uniformity(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return 0;
    // Массивы — и массивы объектов, и **объекты по имени**: у обоих TOON пишет
    // таблицей, и оба выигрывают. Таблица из одной строки — тоже таблица.
    const tables = [];
    for (const item of Object.values(value)) {
        if (Array.isArray(item) && item.length) tables.push(item);
        else if (item && typeof item === 'object' && !Array.isArray(item)) {
            const entries = Object.values(item);
            if (entries.length) tables.push(entries);
        }
    }
    if (!tables.length) return 0;

    let total = 0;
    let uniform = 0;
    for (const list of tables) {
        const objects = list.filter((item) => item && typeof item === 'object' && !Array.isArray(item));
        if (objects.length !== list.length) continue;
        if (!objects.length) continue;
        // Таблица — это **одни и те же поля** в каждой строке. Именно их TOON пишет в
        // заголовок, и именно их отсутствие делает данные не-таблицей. Типы значений
        // на это не влияют: пустая клетка — это клетка, а не другое поле.
        const fields = objects.map((item) => fieldsOf(item));
        const first = fields[0];
        total += fields.length;
        uniform += fields.filter((shape) => shape === first).length;
    }
    return total ? uniform / total : 0;
}

/**
 * The shape of a value: its keys and the shapes of their values.
 *
 * **Пустая клетка — это не другая форма.** Поле, у которого у одного элемента есть
 * значение, а у другого — `null`, остаётся тем же полем таблицы: TOON пишет его в
 * заголовок, а пустую клетку оставляет пустой.
 *
 * @param {unknown} value the value
 * @returns {string} the shape
 * @exports
 * @ai.hint pure
 */
export function shapeOf(value) {
    if (value === null || value === undefined) return 'null';
    if (!value || typeof value !== 'object') return typeof value;
    if (Array.isArray(value)) return `[${value.map((item) => shapeOf(item)).join('|')}]`;
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${key}:${shapeOf(value[key])}`).join(',')}}`;
}

/**
 * The shape of a row of a table: **the names of its fields**, and not the types of their
 * values.
 *
 * Это то, что TOON пишет в строку заголовка, и потому то, по чему таблица считается
 * таблицей: у строк должны быть **одни и те же поля**. Типы значений на это не влияют:
 * пустая клетка — это клетка, а не другое поле.
 *
 * @param {object} row the row
 * @returns {string} the names of the fields
 * @exports
 * @ai.hint pure
 */
export function fieldsOf(row) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return '';
    return Object.keys(row).sort().join(',');
}

/**
 * How deep the data is: how many levels of objects it holds.
 *
 * TOON выигрывает на **плоских** данных — на однородных массивах, чьи поля простые. Он
 * складывает поля в строку заголовка, и вложенный объект туда не помещается: он
 * раздувает строку, а не сжимает её.
 *
 * @param {unknown} value the value
 * @param {number} [level] how deep we already are
 * @returns {number} the depth of the value
 * @exports
 * @ai.hint pure
 */
export function depthOf(value, level = 0) {
    if (!value || typeof value !== 'object') return level;
    if (Array.isArray(value)) {
        let deepest = level;
        for (const item of value) {
            deepest = Math.max(deepest, depthOf(item, level + 1));
        }
        return deepest;
    }
    let deepest = level;
    for (const item of Object.values(value)) {
        deepest = Math.max(deepest, depthOf(item, level + 1));
    }
    return deepest;
}

/**
 * The format that is **most advantageous** for the model on this data.
 *
 * Правило дома:
 *
 * - **TOON** — на однородных данных: он сжимает поля и стоит на треть дешевле JSON.
 * - **JSON5** — на глубоко вложенных и неоднородных: он читается как JSON, но без
 *   кавычек и скобок впустую, и модель его понимает.
 * - **JSON** — когда ничего лучше нет: он строгий, и его понимает любой хост.
 *
 * The choice is made by the **shape of the data**, and not by taste: TOON на вложенном
 * проигрывает JSON, и «выгодный» формат, который больше, — не выгодный.
 *
 * @param {unknown} value the value
 * @param {{ threshold?: number }} [options]
 *   `threshold` is the share of uniform elements above which TOON wins. By default 0.8.
 * @returns {{ format: string, reason: string, size: Record<string, number> }}
 * @exports
 * @ai.hint pure
 */
export function bestFormat(value, { threshold = 0.8 } = {}) {
    const sizes = {};
    for (const writer of WRITERS) {
        try {
            sizes[writer.name] = writer.encode(value).length;
        } catch {
            sizes[writer.name] = Number.POSITIVE_INFINITY;
        }
    }
    const even = uniformity(value);
    // Глубина **общих** вложенных объектов: TOON складывает одинаковые в заголовок
    // (`forecast[3]{day,temp{min,max},…}`), и вложенность мешает только там, где
    // вложенные объекты разные.
    const depth = sharedDepthOf(value);
    if (even >= threshold && depth <= 1 && sizes.toon < sizes.json) {
        return {
            format: 'toon',
            reason: `The data is uniform (${Math.round(even * 100)}%) and flat, and TOON is smaller.`,
            size: sizes,
        };
    }
    // Не-однородные и вложенные данные: JSON5 читается как JSON и стоит меньше.
    if (sizes.json5 < sizes.json) {
        return { format: 'json5', reason: 'The data is not uniform or flat, and JSON5 is smaller than JSON.', size: sizes };
    }
    return { format: 'json', reason: 'JSON is the format every host understands.', size: sizes };
}

/**
 * The depth of the objects that are the same in every element of the arrays.
 *
 * Считается по **всему** значению, а не только по массивам: глубокая вложенность
 * **вне** таблицы тоже мешает TOON — там нет строки заголовка, в которую можно было бы
 * сложить поля, и он пишет каждый уровень отдельно.
 *
 * @param {unknown} value the value
 * @returns {number} the depth
 * @exports
 * @ai.hint pure
 */
export function sharedDepthOf(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return 0;
    let deepest = 0;
    for (const item of Object.values(value)) {
        if (Array.isArray(item)) {
            const objects = item.filter((entry) => entry && typeof entry === 'object' && !Array.isArray(entry));
            if (objects.length) {
                // Глубина таблицы: одинаковые вложенные объекты складываются в
                // заголовок, и вложенность таблицы не растёт от их числа.
                deepest = Math.max(deepest, sharedDepth(objects));
            }
            continue;
        }
        if (!item || typeof item !== 'object') continue;
        // Объект вне массива: его вложенность — это вложенность всего значения.
        deepest = Math.max(deepest, 1 + sharedDepthOf(item));
    }
    return deepest;
}

/**
 * The depth of the objects that live inside the arrays.
 *
 * Это та глубина, которая важна для TOON: он складывает поля объекта массива в строку
 * заголовка, и вложенный объект туда не помещается — он раздувает строку.
 *
 * @param {unknown} value the value
 * @param {number} [level] how deep we already are
 * @returns {number} the depth of the objects of the arrays
 * @exports
 * @ai.hint pure
 */
export function arrayDepth(value, level = 0) {
    if (!value || typeof value !== 'object') return level;
    if (Array.isArray(value)) {
        // Глубина **объектов внутри** массива: сам массив уровня не добавляет, потому
        // что TOON и есть записью массива — строкой заголовка.
        let deepest = level;
        for (const item of value) {
            if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
            deepest = Math.max(deepest, arrayDepth(item, level + 1));
        }
        return deepest;
    }
    let deepest = level;
    for (const item of Object.values(value)) {
        if (Array.isArray(item)) {
            deepest = Math.max(deepest, arrayDepth(item, level));
            continue;
        }
        if (!item || typeof item !== 'object') continue;
        deepest = Math.max(deepest, arrayDepth(item, level + 1));
    }
    return deepest;
}

/**
 * The depth of the objects **that are the same** in every element of the array.
 *
 * TOON складывает в строку заголовка не только простые поля, но и **одинаковые**
 * вложенные объекты: `forecast[3]{day,temp{min,max},condition,rainChance}`. Поэтому
 * вложенность мешает только там, где вложенные объекты **разные** — тогда заголовок не
 * сложится, и строка раздуется вместо того, чтобы сжаться.
 *
 * @param {object[]} objects the elements of the array
 * @returns {number} the depth of the objects that are the same in every element
 * @exports
 * @ai.hint pure
 */
export function sharedDepth(objects = []) {
    const list = Array.isArray(objects) ? objects.filter((item) => item && typeof item === 'object' && !Array.isArray(item)) : [];
    if (!list.length) return 0;
    // Ключи, которые есть у всех: только они могут попасть в заголовок.
    const common = Object.keys(list[0]).filter((key) => list.every((item) => key in item));
    let deepest = 0;
    for (const key of common) {
        const values = list.map((item) => item[key]);
        // Вложенный объект, одинаковый во всех: он входит в заголовок.
        if (values.every((value) => value && typeof value === 'object' && !Array.isArray(value))) {
            const shapes = new Set(values.map((value) => fieldsOf(value)));
            if (shapes.size === 1) {
                deepest = Math.max(deepest, 1 + sharedDepth(values));
                continue;
            }
        }
        // Массив внутри объекта: TOON его не складывает.
        if (values.some((value) => Array.isArray(value))) {
            deepest = Math.max(deepest, 2);
            continue;
        }
    }
    return deepest;
}
