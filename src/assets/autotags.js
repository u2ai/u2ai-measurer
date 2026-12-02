/**
 * @file src/assets/autotags.js
 * @module assets/autotags
 * @purpose The tags of a new asset, named by a model that looks at it.
 *
 *   A picture that goes into the library is worth a few words: the words are what the next
 *   run searches for, and a picture without them is a picture nobody finds. A person may
 *   write the words by hand — and the model writes them when the flag says so.
 *
 *   The model is a **small** one: it sees the picture and answers with a few words. It is a
 *   cheap request, and it is paid for once — at the moment the asset goes into the library.
 *
 *   The rule of the flag: `assets.autoTags` is off by default, because a paid request that
 *   nobody asked for is a surprise. With the flag on, the tags of the model are added to the
 *   tags of the person, and the person still has the last word — the tags are merged, not
 *   replaced.
 *
 *   **A model that fails is not a failure of the run.** The tags stay as they were, the
 *   picture goes into the library anyway, and the answer says that the model said nothing.
 *
 *   The module is self-contained on purpose: it asks the client by itself and reads the
 *   answer by itself, so the copy of it in the other packages of the house is the same
 *   file, byte by byte.
 *
 * @depends node:path, node:fs/promises, assets/tags
 * @usedBy u2ai-measurer/agent/tools, u2ai-measurer/commands/assets
 * @exports TAGGER_INSTRUCTIONS, ASSET_TAGS_SCHEMA, tagAsset, autoTagsFor, mimeOf
 * @ai.tags assets, tags, vision
 * @ai.hint io
 */

import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { normalizeTags } from './tags.js';

/**
 * The instructions of the namer of the tags.
 *
 * The model sees one picture and answers with words. The words are for a person who looks
 * for the picture later, so they are the plain words of the picture and not the words of the
 * design.
 */
export const TAGGER_INSTRUCTIONS = `You name the assets of a library. You see one picture and you answer with the words that lead to it later.

Answer with:
- tags — at most five short words, lower case, one word each: what the picture shows, what it is for, and what it looks like. "fox", "logo", "dark", "flat". Not the words of the design ("premium", "modern"), and not the name of the file.
- description — one sentence: what the picture shows and what it may be used for.

Answer with nothing else. When the picture shows nothing that a word may name, answer with an empty list of tags and a plain description.`;

/**
 * The strict shape of the answer of the namer of the tags.
 *
 * The same shape the Responses API takes in `text.format`: a JSON schema with every property
 * required and no extras.
 */
export const ASSET_TAGS_SCHEMA = Object.freeze({
    type: 'object',
    properties: {
        tags: {
            type: 'array',
            description: 'The tags of the asset: short words, at most five of them.',
            items: { type: 'string', maxLength: 40 },
        },
        description: {
            type: 'string',
            description: 'One sentence about the asset: what it shows and what it is for.',
            maxLength: 240,
        },
    },
    required: ['tags', 'description'],
    additionalProperties: false,
});

/**
 * The mime type of a file, by the name of it and, when the name lies, by its first bytes.
 * @param {string} file the name of the file
 * @param {Buffer} [bytes] the bytes of the file
 * @returns {string} the mime type, or `application/octet-stream`
 */
export function mimeOf(file, bytes = null) {
    const ext = path.extname(String(file ?? '')).toLowerCase();
    const known = {
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.webp': 'image/webp',
        '.gif': 'image/gif',
        '.avif': 'image/avif',
        '.bmp': 'image/bmp',
        '.svg': 'image/svg+xml',
        '.ico': 'image/x-icon',
    };
    if (known[ext]) return known[ext];
    const data = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? []);
    if (data.length >= 4) {
        if (data[0] === 0x89 && data[1] === 0x50) return 'image/png';
        if (data[0] === 0xff && data[1] === 0xd8) return 'image/jpeg';
        if (data.subarray(0, 4).toString('ascii') === 'RIFF') return 'image/webp';
        if (data.subarray(0, 3).toString('ascii') === 'GIF') return 'image/gif';
    }
    return 'application/octet-stream';
}

/**
 * Read the JSON out of an answer of a model.
 *
 * The strict schema makes the answer JSON, but a host that does not know `text.format`
 * answers with prose, and a model that ignores the schema wraps its JSON in a fence. The
 * answer is found in all three cases; when it is not there at all, the caller falls back.
 * @param {string} text
 * @returns {object|null}
 */
function parseJsonAnswer(text) {
    const raw = String(text ?? '').trim();
    if (!raw) return null;
    try {
        return JSON.parse(raw);
    } catch { /* the answer may be fenced */ }
    const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
    if (fenced) {
        try {
            return JSON.parse(fenced[1].trim());
        } catch { /* the answer may hold the JSON among the prose */ }
    }
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start >= 0 && end > start) {
        try {
            return JSON.parse(raw.slice(start, end + 1));
        } catch { return null; }
    }
    return null;
}

/**
 * The tags and the description of an asset, named by the model.
 *
 * @param {{ client: object, config?: object|null, file: string, model?: string|null,
 *   cwd?: string, signal?: AbortSignal|null }} options
 * @returns {Promise<{ tags: string[], description: string, model: string|null, errors: string[] }>}
 * @exports
 * @ai.hint io
 */
export async function tagAsset({
    client, config = null, file, model = null, cwd = process.cwd(), signal = null,
}) {
    const empty = { tags: [], description: '', model: model ?? null, errors: [] };
    if (!client?.responses) return { ...empty, errors: ['no text model is configured'] };

    const abs = path.isAbsolute(String(file ?? '')) ? String(file) : path.resolve(cwd, String(file ?? ''));
    const bytes = await readFile(abs).catch(() => null);
    if (!bytes) return { ...empty, errors: ['the file of the asset is not readable'] };

    const used = model ?? config?.assets?.tagModel ?? config?.roles?.assetTagger?.model ?? config?.model ?? null;
    try {
        const answer = await client.responses.create({
            model: used,
            instructions: TAGGER_INSTRUCTIONS,
            input: [
                { type: 'input_text', text: 'Name this picture for a library of the assets.' },
                {
                    type: 'input_image',
                    image_url: `data:${mimeOf(abs, bytes)};base64,${bytes.toString('base64')}`,
                },
            ],
            text: {
                type: 'json_schema',
                name: 'tags',
                strict: true,
                schema: ASSET_TAGS_SCHEMA,
            },
            signal,
            effort: config?.reasoning?.effort ?? null,
        });
        const text = typeof client.responses.text === 'function'
            ? client.responses.text(answer)
            : String(answer?.output_text ?? '');
        const data = parseJsonAnswer(text);
        if (!data || !Array.isArray(data.tags)) {
            return { ...empty, model: used, errors: ['the answer is not the shape of the tags'] };
        }
        return {
            tags: normalizeTags(data.tags),
            description: String(data.description ?? '').trim().slice(0, 240),
            model: used,
            errors: [],
        };
    } catch (error) {
        return { ...empty, model: used, errors: [error?.message ?? String(error)] };
    }
}

/**
 * The tags of an asset, with the tags of the model added to the tags of the person.
 *
 * The tags of the model are added only when the flag says so, and the tags of the person
 * come first: the person knows what the asset is for, and the model only sees the picture.
 * @param {{ client: object, config?: object|null, file: string, model?: string|null,
 *   tags?: string[]|string, cwd?: string, signal?: AbortSignal|null }} options
 * @returns {Promise<{ tags: string[], description: string, model: string|null, errors: string[] }>}
 * @exports
 * @ai.hint io
 */
export async function autoTagsFor({
    client, config = null, file, model = null, tags = [], cwd = process.cwd(), signal = null,
}) {
    const mine = normalizeTags(tags);
    if (config?.assets?.autoTags !== true) {
        return { tags: mine, description: '', model: null, errors: [] };
    }
    const named = await tagAsset({ client, config, file, model, cwd, signal });
    if (!named.tags.length && !named.description) {
        return { ...named, tags: mine };
    }
    return { ...named, tags: normalizeTags([...mine, ...named.tags]) };
}
