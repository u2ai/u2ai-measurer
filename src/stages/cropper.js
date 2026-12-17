/**
 * @file src/stages/cropper.js
 * @module stages/cropper
 * @purpose Stage `crop`: cut the fragments of the references into files.
 *
 * The stage works in two modes:
 *   - local (the default): the harness cuts the boxes the segmentation named. No model, no
 *     tokens, no money — and the boxes are the ones the segmentator already looked at.
 *   - ai: the cropper reads the picture and names the fragments that are worth cutting; the
 *     harness cuts them anyway.
 *
 * The fragments land in `<out>/crops/` and their list in `<out>/stages/crops.json`, so that the
 * stages after this one — and the next run — know what was cut and from where.
 *
 * @depends node:path, node:fs/promises, image/sharp, image/crop, agent/schemas,
 *          stages/artifacts, stages/references
 * @usedBy stages/index, shared/pipeline
 * @exports runCropStage, planFromZones
 * @ai.tags stage, crops, images
 * @ai.hint io
 */

import path from 'node:path';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import { rasterCrop, rasterInfo, rasterRgba } from '../image/sharp.js';
import { clampRect, sameFragment } from '../image/crop.js';
import { smartFragmentBox } from '../image/smartcrop.js';
import { alignBox, alignmentNote, alignmentOptions } from '../image/align.js';
import { CROP_PLAN_SCHEMA, schemaProblemsText } from '../agent/schemas.js';
import { attachReference, attachmentBlock, pictureBlock, splitReferences } from './references.js';
import { CROPS_DIR, cropRelPath, cropSlug, readStageFile, scaleBox, writeStageFile } from './artifacts.js';

/**
 * The fragments the segmentation named.
 *
 * A zone that is marked `none` is not cut: the box of the zone is enough. A zone that is marked
 * `asset` or `detail` is worth a file of its own.
 * @param {object} segmentation the segmentation file
 * @returns {Array<object>}
 * @exports
 * @ai.hint pure
 */
export function planFromZones(segmentation) {
    const sources = Array.isArray(segmentation?.sources) ? segmentation.sources : [];
    const plan = [];
    for (const entry of sources) {
        for (const zone of Array.isArray(entry?.zones) ? entry.zones : []) {
            const kind = String(zone?.crop ?? 'none');
            if (kind === 'none') continue;
            const box = zone?.box ?? {};
            if (![box.x, box.y, box.width, box.height].every((value) => Number.isFinite(Number(value)))) continue;
            plan.push({
                name: String(zone?.name ?? ''),
                kind: kind === 'asset' ? 'asset' : 'detail',
                box,
                source: String(entry?.source ?? ''),
                role: String(zone?.role ?? ''),
                use: String(zone?.use ?? ''),
            });
        }
    }
    return plan;
}

/**
 * Run the crop stage.
 *
 * @param {{ root: string, workId: string, config: object, runner: object, references?: object[],
 *   outDir?: string, notify?: Function|null, signal?: AbortSignal|null }} options
 * @returns {Promise<{ crops: object[], file: string|null, warnings: string[] }>}
 * @exports
 * @ai.hint io
 */
export async function runCropStage({
    root,
    workId,
    config,
    runner,
    references = [],
    outDir = null,
    notify = null,
    signal = null,
}) {
    const warnings = [];
    const mode = config?.stages?.crop?.mode ?? 'local';
    const maxTurns = Math.max(1, Number(config?.stages?.crop?.maxTurns) || 6);
    const maxCrops = Number.isSafeInteger(config?.stages?.crop?.maxCrops) ? config.stages.crop.maxCrops : 192;

    const segmentation = await readStageFile(outDir, 'segmentation');
    if (!segmentation) {
        return { crops: [], file: null, warnings: ['There is no segmentation to cut: run the segmentate stage first.'] };
    }

    // The folder of the fragments belongs to this run.
    //
    // The fragments of the previous run are not the fragments of this one: a folder that keeps
    // them holds every picture ever cut, and the reader cannot tell which of them the
    // measurement sheet talks about.
    const dir = path.join(outDir, CROPS_DIR);
    await mkdir(dir, { recursive: true });
    await clearCrops(dir, warnings);

    let plan = planFromZones(segmentation);
    if (mode === 'ai') {
        const asked = await askCropper({ root, workId, config, runner, references, segmentation, maxTurns, signal, warnings });
        if (asked.length) plan = asked;
        else warnings.push('The cropper named no fragment: the fragments of the segmentation are cut.');
    }
    if (!plan.length) {
        // An empty plan is a fact the reader needs, not a silent nothing: the folder of the
        // fragments is there and it is empty, and the file of the stage says so.
        warnings.push('No fragment was cut: the segmentation names no zone as an asset or a detail.');
    }

    // The files the fragments are cut from: the references of the run.
    const files = new Map();
    for (const item of references) {
        if (item?.rel) files.set(item.rel, path.resolve(root, item.rel));
        if (item?.rel) files.set(path.basename(item.rel), path.resolve(root, item.rel));
    }

    const crops = [];
    const alignment = alignmentOptions(config, 'crop');
    const smartMode = config?.stages?.crop?.smart !== false;
    const smartPad = Number.isFinite(Number(config?.stages?.crop?.smartPad))
        ? Math.max(0, Number(config.stages.crop.smartPad))
        : 2;
    // The decoded frames of the pictures, once per source: the smart analysis reads pixels.
    const frames = new Map();
    // The rectangles that are already cut, per picture.
    //
    // Two zones of the same picture that name the same object are the same fragment: the model
    // names the box a little differently every time it looks, so the boxes are compared by the
    // place they cover and the size they have, not by their numbers. Two pictures may hold the
    // same box: the key is the picture, not the box.
    const cutRects = new Map();
    const cap = maxCrops > 0 ? maxCrops : null;
    for (const item of plan) {
        if (cap && crops.length >= cap) {
            warnings.push(`The cap of ${cap} fragments was reached: the rest was not cut.`);
            break;
        }
        const source = String(item?.source ?? '');
        const file = files.get(source) ?? files.get(path.basename(source)) ?? [...files.values()][0];
        if (!file) {
            warnings.push(`The source "${source}" of the fragment "${String(item?.name ?? '')}" is not among the references.`);
            continue;
        }
        // The boxes of the plan are the pixels of the file already: the segmentation scaled them
        // when it wrote them down, and the cropper scaled them when it named them.
        const box = item?.box ?? {};
        if (![box.x, box.y, box.width, box.height].every((value) => Number.isFinite(Number(value)))) {
            warnings.push(`The fragment "${String(item?.name ?? '')}" has no usable box.`);
            continue;
        }
        const info = await rasterInfo(file).catch(() => null);
        if (!info?.width || !info?.height) {
            warnings.push(`The size of ${path.basename(file)} could not be read: the fragment was not cut.`);
            continue;
        }
        const clamped = clampRect(box, info);
        // **The smart crop: the box of the fragment keeps the object whole.** A zone that the
        // segmenter named may be a few pixels off, and a straight cut of the zone cuts the
        // edge of the main object. The smart analysis looks at the pixels and picks the box
        // of the wanted shape that keeps the focus (the object) inside it.
        let chosen = clamped;
        if (smartMode) {
            try {
                if (!frames.has(file)) frames.set(file, await decodeFrameOf(file, config));
                const frame = frames.get(file);
                if (frame) {
                    const subject = item.subject ? clampRect(item.subject, info) : null;
                    // The aspect of a fragment: the named one, or the shape of the zone.
                    const aspect = item.aspect ?? (clamped.width / Math.max(1, clamped.height));
                    const smart = smartFragmentBox({ frame, box: clamped, subject, aspect, pad: smartPad });
                    if (smart.smart && !(smart.width === clamped.width && smart.height === clamped.height
                        && smart.x === clamped.x && smart.y === clamped.y)) {
                        const grown = {
                            x: Math.min(clamped.x, smart.x),
                            y: Math.min(clamped.y, smart.y),
                            width: Math.max(clamped.x + clamped.width, smart.x + smart.width) - Math.min(clamped.x, smart.x),
                            height: Math.max(clamped.y + clamped.height, smart.y + smart.height) - Math.min(clamped.y, smart.y),
                        };
                        // A fragment that is already right stays as it was; a fragment whose
                        // object does not fit the zone is corrected toward the object.
                        if (grown.width * grown.height <= clamped.width * clamped.height * 1.5) {
                            chosen = clampRect(grown, info);
                        }
                    }
                }
            } catch {
                // The smart pass is a help: a picture the decoder cannot read is cut as before.
            }
        }
        // The alignment is applied to the box of the fragment when the stage is on; the box
        // is clamped to the frame a second time after the edges moved.
        const aligned = alignment ? alignBox(chosen, { ...alignment, canvas: info }) : null;
        const rect = aligned?.changed ? clampRect(aligned.box, info) : chosen;
        const taken = cutRects.get(file) ?? [];
        const twin = taken.find((other) => sameFragment(other, rect));
        if (twin) {
            warnings.push(`The fragment "${String(item?.name ?? '')}" covers the same object as the fragment "${twin.name}": it was not cut again.`);
            continue;
        }
        taken.push({ ...rect, name: String(item?.name ?? '') });
        cutRects.set(file, taken);
        const name = `${String(crops.length + 1).padStart(2, '0')}-${item.kind === 'asset' ? 'asset' : 'detail'}-${cropSlug(item?.name, 'crop')}.png`;
        const output = path.join(dir, name);
        try {
            const cut = await rasterCrop({
                input: file,
                output,
                x: rect.x,
                y: rect.y,
                width: rect.width,
                height: rect.height,
            });
            crops.push({
                name: String(item?.name ?? ''),
                kind: item.kind === 'asset' ? 'asset' : 'detail',
                // The path of a fragment counts from the root of the project: one base for the
                // stage files, the prompt and the sheet of the delivery.
                crop: cropRelPath({ root, outDir, crop: `${CROPS_DIR}/${name}` }),
                box: rect,
                ...(aligned?.changed ? { rawBox: aligned.raw } : {}),
                source: source || path.basename(file),
                role: String(item?.role ?? ''),
                use: String(item?.use ?? ''),
                width: cut.width,
                height: cut.height,
                bytes: cut.bytes,
            });
        } catch (error) {
            warnings.push(`The fragment "${String(item?.name ?? '')}" could not be cut: ${error?.message ?? error}`);
        }
    }

    if (crops.length) {
        notify?.({
            type: 'crop.done',
            crops: crops.map((item) => ({ crop: item.crop, kind: item.kind, name: item.name })),
        });
    }

    const file = outDir ? await writeStageFile(outDir, 'crops', {
        generatedBy: 'ai-measure',
        stage: 'crop',
        mode,
        createdAt: new Date().toISOString(),
        ...(alignment ? { alignment: { grid: alignment.grid, tolerance: alignment.tolerance, note: alignmentNote(alignment) } } : {}),
        crops,
    }) : null;
    return { crops, file, warnings };
}

/**
 * The decoded frame of a picture for the smart pass, or null when it cannot be read.
 * @param {string} file absolute path
 * @param {object|null} config
 * @returns {Promise<{ width: number, height: number, data: Buffer }|null>}
 * @ai.hint io
 */
async function decodeFrameOf(file, config) {
    try {
        return await rasterRgba(file);
    } catch {
        return null;
    }
}

/**
 * Clear the folder of the fragments before the run cuts new ones.
 * Only the files are removed: a folder of the run that holds something else is left alone.
 * @param {string} dir the folder of the fragments
 * @param {string[]} warnings the warnings of the stage
 * @returns {Promise<void>}
 */
async function clearCrops(dir, warnings) {
    let names = [];
    try {
        names = await readdir(dir);
    } catch {
        return;
    }
    for (const name of names) {
        const file = path.join(dir, name);
        try {
            const info = await stat(file);
            if (!info.isFile()) continue;
            await rm(file, { force: true });
        } catch (error) {
            warnings.push(`The old fragment ${name} could not be removed: ${error?.message ?? error}`);
        }
    }
}

/**
 * Ask the cropper which fragments are worth cutting.
 * @param {object} options the options of the stage
 * @returns {Promise<Array<object>>}
 */
async function askCropper({ root, workId, config, runner, references, segmentation, maxTurns, signal, warnings }) {
    const { attached } = splitReferences(references);
    const plan = [];
    for (const item of attached) {
        const image = await attachReference({ root, rel: item.rel, config });
        if (!image) continue;
        const text = [
            attachmentBlock([{ rel: item.rel, role: item.kind === 'subref' ? 'sub-reference' : 'original' }]),
            '',
            pictureBlock(attached),
            '',
            'Name the fragments of this picture that are worth cutting out.',
            'One fragment per object: an object that stands in front of another — a piece in front of a board — is two fragments.',
        ].join('\n');
        const answer = await runner.run('cropper', {
            text,
            parts: [image.part],
            schema: CROP_PLAN_SCHEMA,
            schemaName: 'crop_plan',
            maxTurns,
            effort: config?.stages?.crop?.effort ?? null,
            signal,
            stage: 'crop',
        });
        if (answer.error) {
            warnings.push(`The cropper failed on ${item.rel}: ${answer.error}`);
            continue;
        }
        const issues = schemaProblemsText(answer.schemaProblems);
        if (issues) {
            warnings.push(`The crop plan of ${item.rel} does not follow the schema: ${issues}.`);
        }
        for (const crop of Array.isArray(answer.data?.crops) ? answer.data.crops : []) {
            const box = scaleBox(crop?.box, image.scale);
            if (!box) continue;
            plan.push({
                name: String(crop?.name ?? ''),
                kind: 'asset',
                box,
                source: item.rel,
                role: String(crop?.how ?? ''),
                use: String(crop?.use ?? ''),
            });
        }
    }
    return plan;
}
