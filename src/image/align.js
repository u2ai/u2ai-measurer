/**
 * @file src/image/align.js
 * @module image/align
 * @purpose Grid alignment correction: snap boxes, insets and spacing to a pixel grid.
 *
 * Designers work on a grid (4, 8 or 16 px), and a vision model names the edges of a zone a
 * pixel or two off the grid. The correction is deterministic: a value within the tolerance of
 * a grid line is moved onto the line, a value further away stays as it was measured. Boxes are
 * rounded outwards: the start edges (`x`, `y`, `left`, `top`) go down to whole pixels, the
 * end edges (`right`, `bottom`) and the sizes (`width`, `height`) go up. The original values
 * are kept next to the corrected ones so a reader can tell a measurement from a correction.
 *
 * The rules are pure and shared by the stages:
 *   - `segmentate` aligns the boxes of the zones;
 *   - `crop` aligns the boxes of the fragments before cutting;
 *   - `measure` aligns the numeric spacing, the radius and the rules — not the typography
 *     unless `alignment.typography` says so;
 *   - `recognize` aligns the typography only when `alignment.typography` says so.
 *
 * @exports ALIGNMENT_DEFAULTS, alignmentOptions, alignmentNote, snapValue, alignBox, alignInsets,
 *          alignCss, alignGeometryElement, alignRule, alignTypographyText, gridOverride
 * @ai.tags image, align, grid, geometry
 * @ai.hint pure
 */

/** The default knobs of the alignment correction. */
export const ALIGNMENT_DEFAULTS = Object.freeze({
    enabled: true,
    grid: 4,
    tolerance: 1,
    typography: false,
    stages: Object.freeze({ segmentate: true, crop: true, measure: true, recognize: true }),
});

/**
 * The alignment options in force for one stage, or null when the correction is off for it.
 *
 * `tolerance: null` is a hard snap: every edge lands on the nearest grid line. A number is a
 * soft snap: a value further than the tolerance from a grid line stays as it was measured.
 *
 * @param {object|null} [config] the configuration of the run
 * @param {'segmentate'|'crop'|'measure'|null} [stage] the stage that asks
 * @returns {{ grid: number, tolerance: number|null, typography: boolean }|null}
 * @exports
 * @ai.hint pure
 */
export function alignmentOptions(config = null, stage = null) {
    const section = config?.alignment && typeof config.alignment === 'object' ? config.alignment : {};
    if (section.enabled === false) return null;
    if (stage && section.stages && typeof section.stages === 'object' && section.stages[stage] === false) return null;
    const grid = Number(section.grid ?? ALIGNMENT_DEFAULTS.grid);
    if (!Number.isSafeInteger(grid) || grid < 2) return null;
    const rawTolerance = section.tolerance === undefined ? ALIGNMENT_DEFAULTS.tolerance : section.tolerance;
    const tolerance = rawTolerance === null
        ? null
        : Math.max(0, Number.isFinite(Number(rawTolerance)) ? Number(rawTolerance) : ALIGNMENT_DEFAULTS.tolerance);
    return { grid, tolerance, typography: section.typography === true };
}

/**
 * The alignment of a stage as one sentence a person reads.
 * @param {{ grid: number, tolerance?: number|null }|null} alignment
 * @returns {string}
 * @exports
 * @ai.hint pure
 */
export function alignmentNote(alignment) {
    if (!alignment) return '';
    const grid = Number(alignment.grid);
    if (!Number.isFinite(grid) || grid <= 0) return '';
    const tolerance = alignment.tolerance;
    const snap = tolerance === null || tolerance === undefined
        ? 'hard snap'
        : `±${Number(tolerance)}px tolerance`;
    return `Aligned to the ${grid}px grid (${snap}). The original values are kept in raw fields.`;
}

/**
 * Snap one number to the nearest grid line when it is within the tolerance.
 *
 * @param {number} value the measured value
 * @param {number} [grid=4] the step of the grid
 * @param {number|null} [tolerance=1] the distance a value may be from a line; null = hard snap
 * @returns {number} the snapped value, or the value itself when it is off the grid
 * @exports
 * @ai.hint pure
 */
export function snapValue(value, grid = 4, tolerance = 1) {
    const number = Number(value);
    if (!Number.isFinite(number)) return value;
    const step = Number(grid);
    if (!Number.isFinite(step) || step <= 0) return number;
    const nearest = Math.round(number / step) * step;
    if (tolerance === null || tolerance === undefined || tolerance === Infinity) return nearest;
    const limit = Number(tolerance);
    if (!Number.isFinite(limit) || limit < 0) return number;
    return Math.abs(nearest - number) <= limit + 1e-9 ? nearest : number;
}

/**
 * Align a box to the grid by its edges: the width and the height then follow the edges.
 *
 * The edges are rounded outwards to whole pixels: `x` and `y` go down with `Math.floor`, the
 * right and bottom edges go up with `Math.ceil`, so the width and the height never shrink below
 * the measured box. A box that fills the whole canvas is a background and is never moved. Every
 * other box is kept at least one pixel wide and one pixel high, and is clamped to the canvas.
 *
 * @param {{ x: number, y: number, width: number, height: number }} box
 * @param {{ grid?: number, tolerance?: number|null, canvas?: { width: number, height: number }|null }} [options]
 * @returns {{ box: { x: number, y: number, width: number, height: number }, raw: object, changed: boolean }|null}
 * @exports
 * @ai.hint pure
 */
export function alignBox(box, options = {}) {
    const source = box?.box ?? box ?? {};
    const x = Number(source.x);
    const y = Number(source.y);
    const width = Number(source.width);
    const height = Number(source.height);
    if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
    const grid = options.grid ?? ALIGNMENT_DEFAULTS.grid;
    const tolerance = options.tolerance === undefined ? ALIGNMENT_DEFAULTS.tolerance : options.tolerance;
    const raw = { x, y, width, height };
    const canvas = options.canvas ?? null;
    const frameW = Number.isFinite(Number(canvas?.width)) ? Math.max(1, Math.ceil(Number(canvas.width))) : null;
    const frameH = Number.isFinite(Number(canvas?.height)) ? Math.max(1, Math.ceil(Number(canvas.height))) : null;

    // A box that covers the whole frame is the background: there is nothing to align.
    if (frameW && frameH && x <= 0 && y <= 0 && x + width >= frameW && y + height >= frameH) {
        return { box: raw, raw, changed: false };
    }

    let left = Math.floor(snapValue(x, grid, tolerance));
    let top = Math.floor(snapValue(y, grid, tolerance));
    let right = Math.ceil(snapValue(x + width, grid, tolerance));
    let bottom = Math.ceil(snapValue(y + height, grid, tolerance));

    // A narrow box may collapse when both edges land on the same grid line: keep its size.
    if (right - left < 1) {
        const keep = Math.max(1, Math.ceil(width));
        const grown = left + Math.ceil(snapValue(keep, grid, tolerance));
        right = grown - left >= 1 ? grown : left + keep;
    }
    if (bottom - top < 1) {
        const keep = Math.max(1, Math.ceil(height));
        const grown = top + Math.ceil(snapValue(keep, grid, tolerance));
        bottom = grown - top >= 1 ? grown : top + keep;
    }

    if (frameW) {
        left = Math.max(0, Math.min(left, frameW - 1));
        right = Math.min(frameW, Math.max(left + 1, right));
    }
    if (frameH) {
        top = Math.max(0, Math.min(top, frameH - 1));
        bottom = Math.min(frameH, Math.max(top + 1, bottom));
    }

    const next = { x: left, y: top, width: right - left, height: bottom - top };
    const changed = next.x !== raw.x || next.y !== raw.y
        || next.width !== raw.width || next.height !== raw.height;
    return { box: changed ? next : raw, raw, changed };
}

/**
 * Align the four sides of an inset object (padding or margin); null sides stay null.
 * @param {object|null} insets
 * @param {{ grid?: number, tolerance?: number|null }} [options]
 * @returns {{ value: object|null, raw: object|null, changed: boolean }}
 * @exports
 * @ai.hint pure
 */
export function alignInsets(insets, options = {}) {
    if (!insets || typeof insets !== 'object') return { value: insets ?? null, raw: null, changed: false };
    const grid = options.grid ?? ALIGNMENT_DEFAULTS.grid;
    const tolerance = options.tolerance === undefined ? ALIGNMENT_DEFAULTS.tolerance : options.tolerance;
    const next = { ...insets };
    const raw = {};
    let changed = false;
    for (const side of ['top', 'right', 'bottom', 'left']) {
        const value = insets[side];
        if (typeof value !== 'number' || !Number.isFinite(value)) continue;
        const snapped = snapValue(value, grid, tolerance);
        if (snapped !== value) {
            raw[side] = value;
            next[side] = snapped;
            changed = true;
        }
    }
    return { value: next, raw: changed ? raw : null, changed };
}

/** The CSS properties whose px values the alignment correction follows. */
const CSS_SPACING_PROPERTIES = /^(?:padding(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?|margin(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?|gap|row-gap|column-gap|border-radius|border-(?:top|bottom)-(?:left|right)-radius|border-(?:start|end)-(?:start|end)-radius)$/i;

/**
 * Snap the px values of the spacing declarations of a CSS string to the grid.
 *
 * Only the spacing properties are touched: a font size or a width written by the model is not
 * a spacing measure and keeps its value.
 * @param {string} css
 * @param {{ grid?: number, tolerance?: number|null }} [options]
 * @returns {string}
 * @exports
 * @ai.hint pure
 */
export function alignCss(css, options = {}) {
    if (typeof css !== 'string' || !css.trim()) return css;
    const grid = options.grid ?? ALIGNMENT_DEFAULTS.grid;
    const tolerance = options.tolerance === undefined ? ALIGNMENT_DEFAULTS.tolerance : options.tolerance;
    let changed = false;
    const out = css.split(';').map((declaration) => {
        const index = declaration.indexOf(':');
        if (index < 0) return declaration;
        const property = declaration.slice(0, index).trim();
        if (!CSS_SPACING_PROPERTIES.test(property)) return declaration;
        const value = declaration.slice(index + 1);
        const nextValue = value.replace(/(-?\d*\.?\d+)px/g, (match, digits) => {
            const number = Number(digits);
            const snapped = snapValue(number, grid, tolerance);
            if (!Number.isFinite(snapped) || snapped === number) return match;
            changed = true;
            const text = Number.isInteger(snapped) ? String(snapped) : String(Number(snapped.toFixed(2)));
            return `${text}px`;
        });
        return `${declaration.slice(0, index + 1)}${nextValue}`;
    }).join(';');
    return changed ? out : css;
}

/**
 * Align the numeric geometry of one measured element: padding, margin, gap and radius, plus
 * the spacing declarations of its CSS string. Typography and rotation are never touched.
 *
 * @param {object} element one element of the geometry answer
 * @param {{ grid?: number, tolerance?: number|null }} [options]
 * @returns {{ element: object, changed: boolean, raw: object|null }}
 * @exports
 * @ai.hint pure
 */
export function alignGeometryElement(element, options = {}) {
    if (!element || typeof element !== 'object') return { element, changed: false, raw: null };
    const grid = options.grid ?? ALIGNMENT_DEFAULTS.grid;
    const tolerance = options.tolerance === undefined ? ALIGNMENT_DEFAULTS.tolerance : options.tolerance;
    const next = { ...element };
    const raw = {};
    for (const key of ['padding', 'margin']) {
        if (element[key] && typeof element[key] === 'object') {
            const result = alignInsets(element[key], { grid, tolerance });
            if (result.changed) {
                next[key] = result.value;
                raw[key] = result.raw;
            }
        }
    }
    for (const key of ['gap', 'radius']) {
        const value = element[key];
        if (typeof value !== 'number' || !Number.isFinite(value)) continue;
        const snapped = snapValue(value, grid, tolerance);
        if (snapped !== value) {
            next[key] = snapped;
            raw[key] = value;
        }
    }
    if (typeof element.css === 'string') {
        const css = alignCss(element.css, { grid, tolerance });
        if (css !== element.css) {
            next.css = css;
            raw.css = element.css;
        }
    }
    const changed = Object.keys(raw).length > 0;
    return { element: changed ? next : element, changed, raw: changed ? raw : null };
}

/**
 * Align the value of one repeated measure (rule) when it is in pixels.
 * @param {object} rule
 * @param {{ grid?: number, tolerance?: number|null }} [options]
 * @returns {{ rule: object, changed: boolean, raw: number|null }}
 * @exports
 * @ai.hint pure
 */
export function alignRule(rule, options = {}) {
    if (!rule || typeof rule !== 'object') return { rule, changed: false, raw: null };
    const unit = String(rule.unit ?? '').trim().toLowerCase();
    if (unit && unit !== 'px') return { rule, changed: false, raw: null };
    const value = rule.value;
    if (typeof value !== 'number' || !Number.isFinite(value)) return { rule, changed: false, raw: null };
    const grid = options.grid ?? ALIGNMENT_DEFAULTS.grid;
    const tolerance = options.tolerance === undefined ? ALIGNMENT_DEFAULTS.tolerance : options.tolerance;
    const snapped = snapValue(value, grid, tolerance);
    if (snapped === value) return { rule, changed: false, raw: null };
    let css = rule.css;
    if (typeof css === 'string' && css.includes(`${value}px`)) {
        css = css.split(`${value}px`).join(`${snapped}px`);
    }
    return {
        rule: { ...rule, value: snapped, ...(css !== rule.css ? { css } : {}), rawValue: value },
        changed: true,
        raw: value,
    };
}

/**
 * Align the typography numbers of one recognized text: the font size, the line height and the
 * letter spacing. The typography is aligned only when the option says so — a font size of 14
 * is a real value, not a broken edge of a box.
 *
 * @param {object} text one text of the recognition answer
 * @param {{ grid?: number, tolerance?: number|null }} [options]
 * @returns {{ text: object, changed: boolean, raw: object|null }}
 * @exports
 * @ai.hint pure
 */
export function alignTypographyText(text, options = {}) {
    if (!text || typeof text !== 'object') return { text, changed: false, raw: null };
    const grid = options.grid ?? ALIGNMENT_DEFAULTS.grid;
    const tolerance = options.tolerance === undefined ? ALIGNMENT_DEFAULTS.tolerance : options.tolerance;
    const next = { ...text };
    const raw = {};
    for (const key of ['fontSize', 'lineHeight']) {
        const value = text[key];
        if (typeof value !== 'number' || !Number.isFinite(value)) continue;
        const snapped = snapValue(value, grid, tolerance);
        if (snapped !== value) {
            next[key] = snapped;
            raw[key] = value;
        }
    }
    const changed = Object.keys(raw).length > 0;
    return { text: changed ? next : text, changed, raw: changed ? raw : null };
}

/**
 * Parse the `--grid` override of the command line: a whole number of pixels or `off`.
 * @param {string|null|undefined} value
 * @returns {{ enabled?: boolean, grid?: number, error?: string }|null}
 * @exports
 * @ai.hint pure
 */
export function gridOverride(value) {
    if (value === null || value === undefined) return null;
    const text = String(value).trim().toLowerCase();
    if (!text) return null;
    if (['off', 'none', 'false', '0'].includes(text)) return { enabled: false };
    const number = Number(text);
    if (!Number.isSafeInteger(number) || number < 2 || number > 256) {
        return { error: `--grid expects a whole number of pixels (2..256) or "off", got "${value}".` };
    }
    return { enabled: true, grid: number };
}
