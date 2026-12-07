/**
 * @file test/code-mode.test.js
 * @module test/code-mode
 * @purpose Tests of Code Mode in the measurer: the tool, the sandbox and the libraries.
 * @depends node:test, node:assert, agent/code-mode, shared/code-mode, agent/tool-specs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';

import { createCodeModeRunner, codeModeBudgetFor, codeModeInstruction } from '@u2ai/shared/agent-code-mode';
import { runCodeModeWorker } from '@u2ai/shared/code-mode';
import { libraryCatalog } from '@u2ai/shared/code-libraries';
import { TOOL_SPECS, toolSpecs, configKeyFor } from '../src/agent/tool-specs.js';
import { defaults } from '../src/config/defaults.js';
import { createToolset } from '../src/agent/tools.js';

async function tempDir() {
    return await mkdtemp(path.join(os.tmpdir(), 'ai-measure-code-mode-'));
}

test('the tool of Code Mode is in the catalogue of the measurer', () => {
    assert.ok(TOOL_SPECS.code_mode, 'the tool of Code Mode is in the catalogue');
    assert.equal(configKeyFor('code_mode'), 'code_mode');
    assert.equal(defaults.tools.code_mode, true);
    const specs = toolSpecs(defaults.tools, { names: ['code_mode'] });
    assert.equal(specs.length, 1);
    assert.equal(specs[0].name, 'code_mode');
    assert.match(specs[0].description, /sandbox/);
    // The switch turns the tool off.
    assert.equal(toolSpecs({ code_mode: false }, { names: ['code_mode'] }).length, 0);
});

test('the note of Code Mode tells the model what is inside the program', () => {
    const note = codeModeInstruction(['view_image', 'sample_colors']);
    assert.match(note, /await tools/);
    assert.match(note, /catalogue\.names/);
    assert.match(note, /library\.call/);
    assert.match(note, /view_image, sample_colors/);
});

test('the budget of a turn with a program is bigger than the budget of a read', () => {
    // **The share of the read is the share of the measurer.** The measurer reads many
    // small things, and a turn of inspection gets an eighth of the cap.
    assert.equal(codeModeBudgetFor(1000, false, { readShare: 8 }), 125);
    assert.equal(codeModeBudgetFor(1000, true, { factor: 2, ceiling: 65_536 }), 6400);
    assert.equal(codeModeBudgetFor(1000, true, { factor: 8, ceiling: 1500 }), 1500);
    assert.equal(codeModeBudgetFor(null, true), null);
    // The share of the house is a sixth of the cap.
    assert.equal(codeModeBudgetFor(1000, false), 156);
});

test('a program of the measurer calls the tools of the measurer', async () => {
    const calls = [];
    const runner = createCodeModeRunner({
        execute: async (name, args) => {
            calls.push({ name, args });
            return name === 'view_image' ? 'Image a.png: 100x50 png' : 'the answer';
        },
        specs: [
            { name: 'view_image', description: 'opens a picture', parameters: {} },
            { name: 'sample_colors', description: 'samples the colours', parameters: {} },
        ],
    });
    const answer = await runner({
        code: `
            const picture = await tools.view_image({ path: 'a.png' });
            const colours = await tools.sample_colors({ path: 'a.png' });
            return { picture, colours };
        `,
    });
    assert.match(answer, /The program ran/);
    assert.deepEqual(calls.map((call) => call.name), ['view_image', 'sample_colors']);
    assert.deepEqual(calls[0].args, { path: 'a.png' });
});

test('a tool the measurer did not name is not reachable from the program', async () => {
    const runner = createCodeModeRunner({
        execute: async () => 'ok',
        specs: [
            { name: 'view_image', description: 'opens a picture', parameters: {} },
            { name: 'write_file', description: 'writes a file', parameters: {} },
        ],
        tools: ['view_image'],
    });
    const answer = await runner({
        code: 'return { hidden: typeof tools.write_file, names: catalogue.names };',
    });
    assert.match(answer, /"hidden": "undefined"/);
    assert.match(answer, /"names": \[\s*"view_image"/);
});

test('the toolset of the measurer runs a program of the model', async () => {
    const root = await tempDir();
    try {
        await writeFile(path.join(root, 'note.txt'), 'the note', 'utf8');
        const toolset = createToolset({ root, config: defaults, role: 'designer' });
        const answer = await toolset.execute('code_mode', {
            code: `
                const note = await tools.read_file({ path: 'note.txt' });
                return { note };
            `,
        });
        assert.match(answer, /The program ran/);
        assert.match(answer, /the note/);
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test('the access of the run is a facility of the measurer too', async () => {
    const root = await tempDir();
    try {
        await writeFile(path.join(root, 'note.txt'), 'the note', 'utf8');
        const toolset = createToolset({ root, config: defaults, role: 'designer' });
        const answer = await toolset.execute('code_mode', {
            code: `
                const catalog = await library.catalog();
                const read = await library.call('access.readFile', [{ path: 'note.txt' }]);
                return {
                    hasAccess: catalog.some((entry) => entry.facility && entry.name === 'access.readFile'),
                    content: read.content,
                };
            `,
        });
        assert.match(answer, /The program ran/);
        assert.match(answer, /"hasAccess": true/);
        assert.match(answer, /the note/);
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test('the program of the measurer has no process, no require and no import', async () => {
    const report = await runCodeModeWorker({
        spec: {
            code: 'return { process: typeof process, require: typeof require, module: typeof module };',
            tools: [],
        },
        onCall: async () => 'ok',
    });
    assert.equal(report.ok, true);
    assert.deepEqual(report.value, {
        process: 'undefined',
        require: 'undefined',
        module: 'undefined',
    });
});

test('the libraries of the house are reachable from the program of the measurer', async () => {
    const catalog = await libraryCatalog();
    const names = catalog.map((entry) => entry.name);
    assert.ok(names.includes('canvas'));
    assert.ok(names.includes('magick'));

    const report = await runCodeModeWorker({
        spec: {
            code: `
                const catalog = await library.catalog();
                const here = catalog.filter((item) => item.available).map((item) => item.name);
                const version = here.includes('magick')
                    ? String(await library.call('magick.Magick.imageMagickVersion', []))
                    : 'no magick';
                return { here, version: version.slice(0, 40) };
            `,
            tools: [],
        },
        onCall: async () => 'ok',
    });
    assert.equal(report.ok, true);
    assert.ok(report.value.here.includes('canvas'));
    assert.match(report.value.version, /ImageMagick|no magick/);
});

test('the facade of the libraries is not a way out of the sandbox', async () => {
    const report = await runCodeModeWorker({
        spec: {
            code: `
                const probe = (fn) => {
                    try { return String(fn()); } catch (error) { return 'BLOCKED:' + error.constructor.name; }
                };
                return {
                    viaCall: probe(() => library.call.constructor('return typeof process')()),
                    viaCatalog: probe(() => library.catalog.constructor('return typeof process')()),
                    viaBytes: probe(() => library.bytes.constructor('return typeof process')()),
                };
            `,
            tools: [],
        },
        onCall: async () => 'ok',
    });
    assert.equal(report.ok, true);
    for (const [name, value] of Object.entries(report.value)) {
        assert.ok(
            value === 'BLOCKED' || value.startsWith('BLOCKED:') || value === 'undefined',
            `the program walked out through ${name}: ${value}`,
        );
    }
});
