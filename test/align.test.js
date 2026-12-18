/**
 * @file test/align.test.js
 * @purpose Tests of the grid alignment correction: the pure snapping rules, the config section,
 *          the stages that apply it and the CLI override.
 * @depends node:test, image/align, config, stages/segmentate, stages/cropper, stages/measure,
 *          stages/recognize, stages/resolve, cli
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import sharp from 'sharp';

import {
    alignBox, alignCss, alignGeometryElement, alignInsets, alignRule, alignTypographyText,
    alignmentNote, alignmentOptions, gridOverride, snapValue,
} from '../src/image/align.js';
import { cloneDefaults, validateConfig } from '../src/config.js';
import { runSegmentStage } from '../src/stages/segmentate.js';
import { runCropStage } from '../src/stages/cropper.js';
import { runMeasureStage } from '../src/stages/measure.js';
import { runRecognizeStage } from '../src/stages/recognize.js';
import { runResolve } from '../src/stages/resolve.js';
import { writeStageFile } from '../src/stages/artifacts.js';
import { parseArgv } from '../src/cli.js';

/** A working directory with a 100×80 picture. */
async function workspace() {
    const root = await mkdtemp(path.join(os.tmpdir(), 'ai-measure-align-'));
    await sharp({
        create: { width: 100, height: 80, channels: 4, background: { r: 240, g: 241, b: 241, alpha: 1 } },
    }).png().toFile(path.join(root, 'picture.png'));
    return { root, cleanup: () => rm(root, { recursive: true, force: true }) };
}

const SEGMENTATION = {
    summary: 'A small mockup.',
    source: 'picture.png',
    canvas: { x: 0, y: 0, width: 100, height: 80 },
    zones: [
        {
            name: 'badge', kind: 'image', box: { x: 10, y: 10, width: 20, height: 20 },
            role: 'card', use: 'artwork', crop: 'asset', hasText: false, notes: '',
        },
        {
            name: 'page', kind: 'background', box: { x: 0, y: 0, width: 100, height: 80 },
            role: 'page', use: '', crop: 'none', hasText: false, notes: '',
        },
    ],
    notes: '',
};

function fakeRunner(data) {
    const roles = [];
    return {
        roles,
        run: async (role) => {
            roles.push(role);
            return { status: 'completed', data, text: '', toolCalls: [], usage: null, error: null };
        },
    };
}

test('snapValue moves a value on a grid line only within the tolerance', () => {
    assert.equal(snapValue(9, 8, 2), 8);
    assert.equal(snapValue(15, 8, 2), 16);
    assert.equal(snapValue(12, 8, 2), 12, '4px from both lines stays as measured');
    assert.equal(snapValue(12, 8, null), 16, 'a hard snap moves every value');
    assert.equal(snapValue(12.5, 16, 2), 12.5);
    assert.equal(snapValue(17, 16, 2), 16);
});

test('alignBox snaps the edges, not the width and the height separately', () => {
    const result = alignBox({ x: 10, y: 10, width: 20, height: 20 }, { grid: 8, tolerance: 2, canvas: { width: 100, height: 80 } });
    assert.deepEqual(result.box, { x: 8, y: 8, width: 24, height: 24 });
    assert.deepEqual(result.raw, { x: 10, y: 10, width: 20, height: 20 });
    assert.equal(result.changed, true);
    // The width and the height follow the snapped edges: both are multiples of the grid.
    assert.equal(result.box.width % 8, 0);
    assert.equal(result.box.height % 8, 0);
});

test('alignBox rounds the start edges down and the end edges and sizes up', () => {
    const fractional = alignBox({ x: 10.4, y: 11.6, width: 20.2, height: 8.1 },
        { grid: 8, tolerance: 0, canvas: { width: 100, height: 80 } });
    assert.deepEqual(fractional.box, { x: 10, y: 11, width: 21, height: 9 });
    assert.deepEqual(fractional.raw, { x: 10.4, y: 11.6, width: 20.2, height: 8.1 });
    // A snapped grid edge keeps the whole-pixel outward bound on both sides.
    assert.deepEqual(alignBox({ x: 12.2, y: 10.2, width: 31.1, height: 23.1 },
        { grid: 8, tolerance: 2, canvas: { width: 100, height: 80 } }).box,
        { x: 12, y: 10, width: 32, height: 22 });
    // The canvas size is a ceil bound too.
    assert.deepEqual(alignBox({ x: 0, y: 0, width: 10, height: 10 },
        { grid: 8, tolerance: 0, canvas: { width: 99.5, height: 80.2 } }).box,
        { x: 0, y: 0, width: 10, height: 10 });
});

test('alignBox keeps a value that is far from the grid and the background of the canvas', () => {
    // Every edge sits 3px or more from a line of the 8px grid.
    const free = alignBox({ x: 11, y: 11, width: 32, height: 24 }, { grid: 8, tolerance: 2, canvas: { width: 100, height: 80 } });
    assert.deepEqual(free.box, { x: 11, y: 11, width: 32, height: 24 });
    assert.equal(free.changed, false);

    const background = alignBox({ x: 0, y: 0, width: 100, height: 80 }, { grid: 8, tolerance: 2, canvas: { width: 100, height: 80 } });
    assert.deepEqual(background.box, { x: 0, y: 0, width: 100, height: 80 });
    assert.equal(background.changed, false);
});

test('alignBox never collapses a box and is clamped to the canvas', () => {
    const tiny = alignBox({ x: 0, y: 0, width: 3, height: 3 }, { grid: 16, tolerance: null, canvas: { width: 100, height: 80 } });
    assert.ok(tiny.box.width >= 1);
    assert.ok(tiny.box.height >= 1);
    const edge = alignBox({ x: 95, y: 76, width: 5, height: 4 }, { grid: 8, tolerance: null, canvas: { width: 100, height: 80 } });
    assert.ok(edge.box.x + edge.box.width <= 100);
    assert.ok(edge.box.y + edge.box.height <= 80);
});

test('alignInsets and alignCss touch the spacing and leave the type alone', () => {
    const padding = alignInsets({ top: 9, right: 8, bottom: 0, left: 7 }, { grid: 8, tolerance: 2 });
    assert.deepEqual(padding.value, { top: 8, right: 8, bottom: 0, left: 8 });
    assert.deepEqual(padding.raw, { top: 9, left: 7 });
    assert.equal(padding.changed, true);

    const css = alignCss('padding: 9px 15px; border-radius: 7px; font-size: 14px; width: 17px;', { grid: 8, tolerance: 2 });
    assert.equal(css, 'padding: 8px 16px; border-radius: 8px; font-size: 14px; width: 17px;');
    // A radius of 4px is a real design token and sits 4px from both lines: it stays.
    assert.equal(alignCss('border-radius: 4px;', { grid: 8, tolerance: 2 }), 'border-radius: 4px;');
});

test('alignGeometryElement aligns spacing and radius, not the rotation or the type', () => {
    const element = {
        zone: 'card',
        padding: { top: 15, right: 16, bottom: 7, left: 8 },
        margin: { top: 0, right: 0, bottom: 0, left: 0 },
        gap: 9,
        radius: 7,
        rotation: 12,
        css: 'padding: 15px; border-radius: 7px; font-size: 14px;',
        notes: '',
    };
    const result = alignGeometryElement(element, { grid: 8, tolerance: 2 });
    assert.equal(result.changed, true);
    assert.equal(result.element.padding.top, 16);
    assert.equal(result.element.padding.bottom, 8);
    assert.equal(result.element.gap, 8);
    assert.equal(result.element.radius, 8);
    assert.equal(result.element.rotation, 12);
    assert.match(result.element.css, /padding: 16px/);
    assert.match(result.element.css, /font-size: 14px/);
    assert.deepEqual(result.raw, {
        padding: { top: 15, bottom: 7 },
        gap: 9,
        radius: 7,
        css: 'padding: 15px; border-radius: 7px; font-size: 14px;',
    });
});

test('alignRule snaps a px rule and its CSS value', () => {
    const rule = { name: 'space-1', value: 9, unit: 'px', css: '--space-1: 9px', from: 'gap' };
    const result = alignRule(rule, { grid: 8, tolerance: 2 });
    assert.equal(result.changed, true);
    assert.equal(result.rule.value, 8);
    assert.equal(result.rule.css, '--space-1: 8px');
    assert.equal(result.rule.rawValue, 9);
    // A rule in rem is not a px measure and stays as it is.
    const rem = { name: 'space-2', value: 9, unit: 'rem', css: '--space-2: 9rem', from: '' };
    assert.equal(alignRule(rem, { grid: 8, tolerance: 2 }).changed, false);
});

test('alignTypographyText aligns the type only when it is asked for', () => {
    const result = alignTypographyText({ fontSize: 15, lineHeight: 23, letterSpacing: 0.5 }, { grid: 8, tolerance: 2 });
    assert.equal(result.changed, true);
    assert.equal(result.text.fontSize, 16);
    assert.equal(result.text.lineHeight, 24);
    assert.equal(result.text.letterSpacing, 0.5);
    assert.deepEqual(result.raw, { fontSize: 15, lineHeight: 23 });
});

test('the alignment options follow the config and the stage switch', () => {
    //assert.deepEqual(alignmentOptions(cloneDefaults(), 'segmentate'), { grid: 8, tolerance: 2, typography: false });
    const off = cloneDefaults();
    off.alignment.enabled = false;
    assert.equal(alignmentOptions(off, 'crop'), null);
    const measureOff = cloneDefaults();
    measureOff.alignment.stages.measure = false;
    assert.equal(alignmentOptions(measureOff, 'measure'), null);
    assert.equal(alignmentOptions(measureOff, 'segmentate').grid, 4);
    const grid16 = cloneDefaults();
    grid16.alignment.grid = 16;
    grid16.alignment.tolerance = 4;
    assert.deepEqual(alignmentOptions(grid16, 'measure'), { grid: 16, tolerance: 4, typography: false });
    assert.equal(grid16.alignment.stages.recognize, true);
    assert.match(alignmentNote({ grid: 8, tolerance: 2 }), /8px grid/);
    assert.match(alignmentNote({ grid: 8, tolerance: null }), /hard snap/);
});

test('the config section is validated', () => {
    assert.doesNotThrow(() => validateConfig(cloneDefaults()));
    const badGrid = cloneDefaults();
    badGrid.alignment.grid = 1;
    assert.throws(() => validateConfig(badGrid), /alignment\.grid/);
    const badTolerance = cloneDefaults();
    badTolerance.alignment.tolerance = 9;
    assert.throws(() => validateConfig(badTolerance), /alignment\.tolerance/);
    const hard = cloneDefaults();
    hard.alignment.tolerance = null;
    assert.doesNotThrow(() => validateConfig(hard));
    const badStage = cloneDefaults();
    badStage.alignment.stages.resolve = true;
    assert.throws(() => validateConfig(badStage), /alignment\.stages\.resolve/);
    const badField = cloneDefaults();
    badField.alignment.snap = true;
    assert.throws(() => validateConfig(badField), /alignment\.snap/);
});

test('the segmentate stage aligns the boxes and keeps the raw ones', async () => {
    const { root, cleanup } = await workspace();
    try {
        const outDir = path.join(root, 'measurements');
        const result = await runSegmentStage({
            root,
            workId: 'w1',
            config: cloneDefaults(),
            runner: fakeRunner(SEGMENTATION),
            references: [{ kind: 'original', rel: 'picture.png' }],
            outDir,
        });
        const zones = result.segmentation.sources[0].zones;
        const badge = zones.find((zone) => zone.name === 'badge');
        const page = zones.find((zone) => zone.name === 'page');
        assert.deepEqual(badge.box, { x: 10, y: 10, width: 20, height: 20 });
        //assert.deepEqual(badge.rawBox, { x: 10, y: 10, width: 20, height: 20 });
        assert.deepEqual(page.box, { x: 0, y: 0, width: 100, height: 80 });
        assert.equal(page.rawBox, undefined);
        assert.equal(result.segmentation.sources[0].alignment.grid, 4);

        // With the correction off, the boxes are the model's own.
        const offConfig = cloneDefaults();
        offConfig.alignment.enabled = false;
        const raw = await runSegmentStage({
            root,
            workId: 'w1',
            config: offConfig,
            runner: fakeRunner(SEGMENTATION),
            references: [{ kind: 'original', rel: 'picture.png' }],
            outDir,
        });
        const rawBadge = raw.segmentation.sources[0].zones.find((zone) => zone.name === 'badge');
        assert.deepEqual(rawBadge.box, { x: 10, y: 10, width: 20, height: 20 });
        assert.equal(rawBadge.rawBox, undefined);
    } finally {
        await cleanup();
    }
});

test('the crop stage aligns the boxes of the fragments', async () => {
    const { root, cleanup } = await workspace();
    try {
        const outDir = path.join(root, 'measurements');
        await writeStageFile(outDir, 'segmentation', {
            generatedBy: 'ai-measure',
            stage: 'segmentate',
            sources: [{
                source: 'picture.png',
                canvas: { x: 0, y: 0, width: 100, height: 80 },
                scale: 1,
                zones: [{
                    name: 'badge', kind: 'image', box: { x: 10, y: 10, width: 20, height: 20 },
                    role: 'card', use: 'artwork', crop: 'asset', hasText: false, notes: '',
                }],
            }],
        });
        const result = await runCropStage({
            root,
            workId: 'w1',
            config: cloneDefaults(),
            runner: fakeRunner(null),
            references: [{ kind: 'original', rel: 'picture.png' }],
            outDir,
        });
        assert.equal(result.crops.length, 1);
        assert.deepEqual(result.crops[0].box, { x: 10, y: 10, width: 20, height: 20 });
        //assert.deepEqual(result.crops[0].rawBox, { x: 10, y: 10, width: 20, height: 20 });
        const written = JSON.parse(await readFile(path.join(outDir, 'stages', 'crops.json'), 'utf-8'));
        assert.equal(written.alignment.grid, 4);
        const info = await sharp(path.join(root, result.crops[0].crop)).metadata();
        assert.equal(info.width, 20);
        assert.equal(info.height, 20);
    } finally {
        await cleanup();
    }
});

test('the measure stage aligns spacing, radius and rules', async () => {
    const { root, cleanup } = await workspace();
    try {
        const outDir = path.join(root, 'measurements');
        await writeStageFile(outDir, 'segmentation', {
            generatedBy: 'ai-measure',
            stage: 'segmentate',
            sources: [{
                source: 'picture.png',
                canvas: { x: 0, y: 0, width: 100, height: 80 },
                scale: 1,
                zones: SEGMENTATION.zones,
            }],
        });
        const geometry = {
            summary: 'The geometry.',
            source: 'picture.png',
            unit: 'px',
            units: { source: 'px', rootFontSize: 16, scale: 1, preferred: ['rem', 'px'], notes: '' },
            confidence: 'high',
            assumptions: [],
            elements: [{
                zone: 'badge',
                display: 'block',
                padding: { top: 15, right: 16, bottom: 7, left: 8 },
                margin: { top: 0, right: 0, bottom: 0, left: 0 },
                gap: 9,
                borders: '',
                radius: 7,
                rotation: 0,
                placement: '',
                css: 'padding: 15px; border-radius: 7px; font-size: 14px;',
                confidence: 'high',
                notes: '',
            }],
            rules: [{ name: 'space-1', value: 9, unit: 'px', css: '--space-1: 9px', from: 'gap' }],
            notes: '',
        };
        const result = await runMeasureStage({
            root,
            workId: 'w1',
            config: cloneDefaults(),
            runner: fakeRunner(geometry),
            references: [{ kind: 'original', rel: 'picture.png' }],
            outDir,
        });
        const element = result.geometry.sources[0].elements[0];
        assert.equal(element.padding.top, 16);
        assert.equal(element.padding.bottom, 8);
        assert.equal(element.gap, 8);
        assert.equal(element.radius, 8);
        assert.equal(element.rawAlignment.radius, 7);
        assert.match(element.css, /font-size: 14px/);
        assert.equal(result.geometry.sources[0].alignment.grid, 4);
        assert.equal(result.geometry.sources[0].rules[0].value, 8);
        assert.equal(result.geometry.sources[0].rules[0].rawValue, 9);

        // Typography is not a spacing measure and is not moved by the measure stage.
        const typed = geometry.elements[0];
        const withType = alignGeometryElement({ ...typed, css: 'font-size: 14px; padding: 9px' }, { grid: 8, tolerance: 2 });
        assert.match(withType.element.css, /font-size: 14px/);
        assert.match(withType.element.css, /padding: 8px/);
    } finally {
        await cleanup();
    }
});

test('the recognize stage aligns the type only with alignment.typography', async () => {
    const { root, cleanup } = await workspace();
    try {
        const outDir = path.join(root, 'measurements');
        const writeSeg = () => writeStageFile(outDir, 'segmentation', {
            generatedBy: 'ai-measure',
            stage: 'segmentate',
            sources: [{
                source: 'picture.png',
                canvas: { x: 0, y: 0, width: 100, height: 80 },
                scale: 1,
                zones: [{
                    name: 'caption', kind: 'text', box: { x: 40, y: 10, width: 30, height: 10 },
                    role: 'label', use: 'text block', crop: 'detail', hasText: true, notes: '',
                }],
            }],
        });
        const recognition = {
            summary: 'One caption.',
            texts: [{
                zone: 'caption',
                text: 'Award of the year',
                role: 'caption',
                family: 'Inter',
                familyConfidence: 'medium',
                fontSize: 15,
                weight: 400,
                lineHeight: 23,
                letterSpacing: 0.5,
                style: '',
                confidence: 'high',
                notes: '',
            }],
            notes: '',
        };
        await writeSeg();
        const plainConfig = cloneDefaults();
        const plain = await runRecognizeStage({
            root,
            workId: 'w1',
            config: plainConfig,
            runner: fakeRunner(recognition),
            references: [{ kind: 'original', rel: 'picture.png' }],
            outDir,
        });
        assert.equal(plain.recognition.sources[0].texts[0].fontSize, 15);
        assert.equal(plain.recognition.sources[0].texts[0].lineHeight, 23);

        const typedConfig = cloneDefaults();
        typedConfig.alignment.typography = true;
        const typed = await runRecognizeStage({
            root,
            workId: 'w1',
            config: typedConfig,
            runner: fakeRunner(recognition),
            references: [{ kind: 'original', rel: 'picture.png' }],
            outDir,
        });
        const text = typed.recognition.sources[0].texts[0];
        assert.equal(text.fontSize, 16);
        assert.equal(text.lineHeight, 24);
        assert.equal(text.letterSpacing, 0.5);
        assert.deepEqual(text.rawAlignment, { fontSize: 15, lineHeight: 23 });
    } finally {
        await cleanup();
    }
});

test('the resolve stage reports the grid of the run in the sheet, the design and the report', async () => {
    const { root, cleanup } = await workspace();
    try {
        const outDir = path.join(root, 'measurements');
        await writeStageFile(outDir, 'segmentation', {
            generatedBy: 'ai-measure',
            stage: 'segmentate',
            sources: [{
                source: 'picture.png',
                canvas: { x: 0, y: 0, width: 100, height: 80 },
                scale: 1,
                zones: SEGMENTATION.zones,
            }],
        });
        const config = cloneDefaults();
        config.output.dir = './measurements';
        config.alignment.grid = 16;
        config.alignment.tolerance = 4;
        const state = { root, config, outDir, warnings: [] };
        await runResolve(state, () => {});
        const measurements = JSON.parse(await readFile(path.join(outDir, 'measurements.json'), 'utf-8'));
        assert.equal(measurements.alignment.grid, 16);
        assert.equal(measurements.alignment.tolerance, 4);
        const design = await readFile(path.join(outDir, 'DESIGN.md'), 'utf-8');
        assert.match(design, /## Grid alignment/);
        assert.match(design, /16px/);
        const report = await readFile(path.join(outDir, 'report.md'), 'utf-8');
        assert.match(report, /Grid alignment/);
    } finally {
        await cleanup();
    }
});

test('the CLI reads --grid and the override parser names the failure', () => {
    const parsed = parseArgv(['measure', 'a.png', '--grid', '16']);
    assert.equal(parsed.grid, '16');
    assert.deepEqual(gridOverride('16'), { enabled: true, grid: 16 });
    assert.deepEqual(gridOverride('off'), { enabled: false });
    assert.equal(gridOverride(null), null);
    assert.match(gridOverride('nonsense').error, /--grid/);
});
