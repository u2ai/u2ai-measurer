/**
 * @file src/assets/tags.js
 * @module assets/tags
 * @purpose The tags of the assets: how they are written, how they are read, and how the tags of
 *          an asset are changed.
 *
 *   The tags are the words a person would use to find the asset: "logo", "sign", "dark".
 *   They are the fastest way into the library — the full-text index reads them together with
 *   the name and the description — and they are the thing that the model of the house names
 *   when it looks at a picture.
 *
 *   The rules of the tags:
 *
 *   - a tag is one word: it is trimmed, lowered, and the spaces inside it become a dash;
 *   - the tags of an asset are a **set**: the same tag is not written twice;
 *   - a tag that no asset carries is forgotten: the counter of it goes down to zero and the
 *     row leaves the index.
 *
 * @depends none
 * @usedBy u2ai-measurer/agent/tools, u2ai-measurer/commands/assets
 * @exports normalizeTag, normalizeTags, mergeTags, tagsText, tagListText
 * @ai.tags assets, tags
 * @ai.hint pure
 */

/**
 * One tag: trimmed, lowered, and with the spaces inside it as dashes.
 * @param {unknown} tag
 * @returns {string} the tag, or an empty string when there is nothing in it
 * @exports
 * @ai.hint pure
 */
export function normalizeTag(tag) {
    return String(tag ?? '')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, '-')
        .replace(/^-+|-+$/g, '');
}

/**
 * The tags of an asset: a list of the normalized tags, without the repeats.
 * @param {unknown} tags
 * @returns {string[]}
 * @exports
 * @ai.hint pure
 */
export function normalizeTags(tags) {
    const list = Array.isArray(tags) ? tags : String(tags ?? '').split(',');
    const out = [];
    for (const tag of list) {
        const clean = normalizeTag(tag);
        if (clean && !out.includes(clean)) out.push(clean);
    }
    return out;
}

/**
 * The tags of two lists together: the tags of the asset and the tags that are added.
 * @param {unknown} current
 * @param {unknown} added
 * @returns {string[]}
 * @exports
 * @ai.hint pure
 */
export function mergeTags(current, added) {
    return normalizeTags([...normalizeTags(current), ...normalizeTags(added)]);
}

/**
 * The tags of an asset as one text: the form the index reads them in.
 * @param {unknown} tags
 * @returns {string}
 * @exports
 * @ai.hint pure
 */
export function tagsText(tags) {
    return normalizeTags(tags).join(',');
}

/**
 * The tags of the library as a readable text: the tags and their counters.
 * @param {Array<{ name: string, uses: number }>} tags
 * @returns {string}
 * @exports
 * @ai.hint pure
 */
export function tagListText(tags) {
    const list = Array.isArray(tags) ? tags : [];
    if (!list.length) return 'No tag is in use.';
    return list.map((item) => `${item.name} (${item.uses})`).join(', ');
}
