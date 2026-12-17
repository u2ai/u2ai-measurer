/**
 * @file src/image/smartcrop.js
 * @module image/smartcrop
 * @purpose The content-aware crop of the measurer: the canonical analysis of
 *          `@u2ai/shared/utils-smartcrop` over a picture of the reference and the snapping of
 *          the chosen box for a fragment.
 *
 *   The analysis lives once in the shared package (`src/utils/smartcrop.js`): a port of
 *   smartcrop.js with alpha-aware attention, `focus` regions and Node.js use without a canvas.
 *   The measurer adds its own rules on top: a fragment that is slightly larger than its
 *   zone (the padding of a margin) keeps the whole important object inside, and the box of a
 *   fragment may be snapped to the alignment grid of the run.
 *
 * @depends @u2ai/shared/utils-smartcrop, image/sharp, image/crop
 * @usedBy stages/cropper, agent/tools, cli
 * @exports smartCropBox, smartCropFrame, smartcrop, parseSmartcropAspect, parseSmartcropFocus,
 *          DEFAULT_SMARTCROP_OPTIONS, smartFragmentBox, smartCropFile
 * @ai.tags image, crop, smartcrop
 * @ai.hint io
 */

import { smartCropBox, smartCropFrame, smartcrop, smartCropAnalysis, parseSmartcropAspect, parseSmartcropFocus, DEFAULT_SMARTCROP_OPTIONS } from '@u2ai/shared/utils-smartcrop';
import { rasterRgba, rasterInfo } from './sharp.js';
import { clampRect } from './crop.js';

export {
    smartCropBox,
    smartCropFrame,
    smartcrop,
    smartCropAnalysis,
    parseSmartcropAspect,
    parseSmartcropFocus,
    DEFAULT_SMARTCROP_OPTIONS,
};

/**
 * The smart box of a picture file of the measurer: the area the content draws attention to,
 * for the target aspect ratio and with an optional focus box (the main element that must
 * stay inside).
 *
 * @param {{ abs: string, aspect?: number|string|object|null, focus?: unknown,
 *   step?: number, minScale?: number, maxScale?: number }} options
 * @returns {Promise<{ x: number, y: number, width: number, height: number, score: object,
 *   source: { width: number, height: number } }>}
 * @exports
 * @ai.hint io
 */
export async function smartCropFile({ abs, aspect = null, focus = null, step = null, minScale = null, maxScale = null }) {
    const info = await rasterInfo(abs);
    const frame = await rasterRgba(abs);
    const constraints = await fragmentConstraints({ frame, focus, aspect });
    const box = smartCropBox(frame, constraints);
    const clamped = clampRect(box, { width: frame.width, height: frame.height });
    return {
        x: clamped.x,
        y: clamped.y,
        width: clamped.width,
        height: clamped.height,
        score: box.score,
        source: { width: info.width, height: info.height },
    };
}

/**
 * The constraints of the analysis for a fragment: the focus box and its aspect ratio.
 *
 * The focus may arrive as a box (`{ x, y, width, height }`) or as a string `"x,y,w,h"`; a
 * fragment with a focus keeps the aspect of the box unless the caller names another one.
 * @param {{ frame: object, focus?: unknown, aspect?: unknown }} input
 * @returns {{ aspect?: number, focus?: object }}
 * @ai.hint pure
 */
async function fragmentConstraints({ frame, focus = null, aspect = null }) {
    const options = {};
    const ratio = parseSmartcropAspect(aspect);
    if (ratio > 0) options.aspect = ratio;
    if (focus != null && focus !== '') {
        const box = parseSmartcropFocus(focus, frame);
        if (box) {
            options.focus = box;
            if (!(ratio > 0)) options.aspect = box.width / Math.max(1, box.height);
        }
    }
    return options;
}

/**
 * The box of one fragment of a reference: the focus box is the main element, the aspect is
 * the shape of the fragment (the zone, or the focus itself), and the smart analysis picks
 * the crop inside the picture that keeps the important details of that object.
 *
 *   - With no focus the zone is the focus: the smart analysis searches around the box.
 *   - With a subject box (`subject`) and a wanted aspect (a thumbnail, a card, a cover) the
 *     subject stays inside the crop: the box of the subject is the focus.
 *
 * @param {{ frame: { width: number, height: number, data: Uint8Array }, box?: object|null,
 *   subject?: object|null, aspect?: number|string|null, pad?: number }} input
 * @returns {{ x: number, y: number, width: number, height: number, score: object, smart: boolean }}
 * @exports
 * @ai.hint pure
 */
export function smartFragmentBox({ frame, box = null, subject = null, aspect = null, pad = 0 }) {
    const width = Number(frame?.width) || 0;
    const height = Number(frame?.height) || 0;
    if (width <= 0 || height <= 0) return { x: 0, y: 0, width: 0, height: 0, score: null, smart: false };
    const zone = box ? clampRect({ ...box, x: Number(box.x) + pad, y: Number(box.y) + pad, width: Number(box.width) - pad * 2, height: Number(box.height) - pad * 2 }, { width, height }) : null;
    const focus = subject ? clampRect(subject, { width, height }) : (zone ?? null);
    const targetAspect = parseSmartcropAspect(aspect) || (zone ? zone.width / Math.max(1, zone.height) : 0);
    if (!focus && !(targetAspect > 0)) {
        return { x: 0, y: 0, width, height, score: null, smart: false };
    }
    const picked = smartCropBox(frame, {
        ...(targetAspect > 0 ? { aspect: targetAspect } : {}),
        ...(focus ? { focus } : {}),
    });
    const clamped = clampRect(picked, { width, height });
    return { x: clamped.x, y: clamped.y, width: clamped.width, height: clamped.height, score: picked.score, smart: true };
}
