/**
 * @file test/roles.test.js
 * @purpose Tests of the roles: the resolution of the model and the effort, the schemas and the
 *          loop that talks to the API and runs the tools.
 * @depends node:test, roles/index, agent/schemas, agent/documentation
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { ROLE_INSTRUCTIONS, createRoleRunner, readOnlyRequest, resolveRole, resolveRoleInstructions, roleContext } from '../src/roles/index.js';
import {
    CROP_PLAN_SCHEMA,
    DESIGN_SCHEMA,
    MEASUREMENT_SCHEMA,
    SEGMENTATION_SCHEMA,
    schemaProblems,
    schemaProblemsText,
    strictnessProblems,
} from '../src/agent/schemas.js';
import { documentationFor, documentationNames } from '../src/agent/documentation.js';

const configFor = (overrides = {}) => ({
    model: 'vendor/default',
    reasoning: { effort: 'high' },
    roles: { default: {}, measurer: {}, cropper: {}, designer: {} },
    documentation: { roles: { measurer: ['cssUnits'], designer: [] } },
    ...overrides,
});

test('every role has its instructions', () => {
    for (const name of ['segmentator', 'cropper', 'measurer', 'recognizer', 'sampler', 'resolver', 'designer']) {
        assert.ok(ROLE_INSTRUCTIONS[name].length > 100, `${name} has no instructions`);
        assert.equal(resolveRoleInstructions(name), ROLE_INSTRUCTIONS[name]);
    }
    assert.equal(resolveRoleInstructions('nothing'), null);
});

test('the model of a role wins over the default and over the top level', () => {
    const config = configFor({ roles: { default: { model: 'vendor/default-role' }, measurer: { model: 'vendor/measurer' } } });
    assert.equal(resolveRole(config, 'measurer').model, 'vendor/measurer');
    // The default entry applies to every role that does not name a model of its own.
    assert.equal(resolveRole(config, 'cropper').model, 'vendor/default-role');
    // Without a default the top level of the config is used.
    assert.equal(resolveRole(configFor(), 'designer').model, 'vendor/default');
});

test('the model of the run wins over the config', () => {
    const config = configFor({ roles: { default: {}, measurer: { model: 'vendor/measurer' } } });
    assert.equal(resolveRole(config, 'measurer', { model: 'vendor/run' }).model, 'vendor/run');
});

test('the effort of the config is snapped to what the model accepts', () => {
    const config = configFor({ model: 'openai/gpt-6-luna', reasoning: { effort: 'xhigh' } });
    const role = resolveRole(config, 'measurer');
    assert.ok(['low', 'medium', 'high', 'xhigh'].includes(role.effort), `unexpected effort ${role.effort}`);
});

test('the role of a role limits its effort', () => {
    const config = configFor({ reasoning: { effort: 'high' }, roles: { default: {}, measurer: { maxEffort: 'low' } } });
    assert.equal(resolveRole(config, 'measurer').effort, 'low');
});

test('the ceiling of the run lowers the effort of the stage and never raises it', () => {
    const config = configFor({ model: 'google/gemini-4-hydrogen', reasoning: { effort: 'xhigh' } });
    // The stage asks for a lot, the run promises less: the promise wins.
    assert.equal(resolveRole(config, 'measurer', { effort: 'xhigh', ceiling: 'medium' }).effort, 'medium');
    // A stage that asks for less than the ceiling keeps its own effort.
    assert.equal(resolveRole(config, 'measurer', { effort: 'low', ceiling: 'xhigh' }).effort, 'low');
    // Without a ceiling the stage keeps what it asks for.
    assert.equal(resolveRole(config, 'measurer', { effort: 'high' }).effort, 'high');
});

test('the effort of the role wins over the effort of the stage', () => {
    const config = configFor({
        model: 'google/gemini-4-hydrogen',
        reasoning: { effort: 'high' },
        roles: { default: {}, measurer: { effort: 'low' } },
    });
    assert.equal(resolveRole(config, 'measurer', { effort: 'xhigh' }).effort, 'low');
});

test('the two ceilings of a role are the lower of them', () => {
    const config = configFor({
        model: 'google/gemini-4-hydrogen',
        reasoning: { effort: 'xhigh' },
        roles: { default: {}, measurer: { maxEffort: 'medium' } },
    });
    // The role caps at medium, the run at high: medium wins.
    assert.equal(resolveRole(config, 'measurer', { effort: 'xhigh', ceiling: 'high' }).effort, 'medium');
    // The run caps at low, the role at medium: low wins.
    assert.equal(resolveRole(config, 'measurer', { effort: 'xhigh', ceiling: 'low' }).effort, 'low');
});

test('the Kimi is the fast model and the ceiling of its effort is medium', () => {
    const config = configFor({ model: 'moonshotai/kimi-k3.1-pro', reasoning: { effort: 'high' } });
    // The levels above `medium` cost the same seconds: the ceiling of the model wins.
    assert.equal(resolveRole(config, 'measurer').effort, 'high');
    // The reasoning may be turned off: the request is not refused, it is only fast.
    const fast = configFor({ model: 'moonshotai/kimi-k3.1-pro', reasoning: { effort: 'none' } });
    assert.equal(resolveRole(fast, 'measurer').effort, 'none');
});

test('the documentation of a role comes from the config', () => {
    const config = configFor();
    assert.match(roleContext(config, 'measurer'), /CSS units/);
    assert.equal(roleContext(config, 'designer'), '');
});

test('the documentation names are the ones the config accepts', () => {
    assert.ok(documentationNames().includes('wcagColors'));
    assert.equal(documentationFor(['nothing']), '');
    assert.match(documentationFor(['wcagColors']), /4\.5/);
});

test('the schemas of the roles are strict', () => {
    assert.deepEqual(strictnessProblems(MEASUREMENT_SCHEMA), []);
    assert.deepEqual(strictnessProblems(DESIGN_SCHEMA), []);
    assert.deepEqual(strictnessProblems(CROP_PLAN_SCHEMA), []);
});

test('a schema that is not strict is reported', () => {
    const problems = strictnessProblems({
        type: 'object',
        properties: { a: { type: 'string' }, b: { type: 'string' } },
        required: ['a'],
    });
    assert.equal(problems.length, 2);
});

test('an answer that does not follow the schema is reported', () => {
    // The answer the model gives when the backend drops the format rule: the field that says
    // which zone is worth cutting is called something else.
    const problems = schemaProblems({
        summary: 'A page.',
        zones: [{ name: 'hero', kind: 'image', mark: 'asset' }],
    }, SEGMENTATION_SCHEMA);
    assert.ok(problems.some((item) => /crop/.test(item)), 'the missing field is not named');
    assert.ok(problems.some((item) => /mark/.test(item)), 'the extra field is not named');
    // An answer that follows the schema has no problems.
    assert.deepEqual(schemaProblems({ summary: 'ok' }, {
        type: 'object',
        properties: { summary: { type: 'string' } },
        required: ['summary'],
    }), []);
});

test('the problems of an answer are told as one line', () => {
    assert.equal(schemaProblemsText([]), '');
    assert.match(schemaProblemsText(['a: the field is missing', 'b: the field is missing']), /a: the field is missing/);
    assert.match(schemaProblemsText(new Array(10).fill('x'), 3), /and 7 more/);
});

test('the runner reads the JSON answer of a role', async () => {
    let request;
    const client = {
        responses: {
            async create(params) {
                request = params;
                assert.equal(params.model, 'vendor/default');
                assert.match(params.instructions, /measurer/);
                return { output_text: JSON.stringify({ summary: 'ok' }), output: [] };
            },
        },
    };
    const runner = createRoleRunner({ client, config: configFor() });
    const answer = await runner.run('measurer', { text: 'measure', schema: MEASUREMENT_SCHEMA, schemaName: 'measurement' });
    assert.equal(answer.status, 'completed');
    assert.deepEqual(answer.data, { summary: 'ok' });
    assert.equal(answer.error, null);
    assert.equal(request.maxOutputTokens, 16_384, 'report operations keep the full model cap');
    assert.equal(request.verbosity, null);
});

test('only explicit read-only calls with read tools get the reduced budget', () => {
    const readers = [{ name: 'view_image' }, { name: 'read_file' }];
    assert.equal(readOnlyRequest({ mode: 'plain', tools: readers, outputMode: 'read' }), true);
    assert.equal(readOnlyRequest({ mode: 'plain', tools: null, outputMode: 'read' }), true);
    assert.equal(readOnlyRequest({ mode: 'plain', tools: readers }), false, 'reports default to full output');
    assert.equal(readOnlyRequest({ mode: 'plain', tools: [{ name: 'crop_image' }], outputMode: 'read' }), false);
    assert.equal(readOnlyRequest({ mode: 'plain', tools: [{ name: 'call_ai_decompose' }], outputMode: 'read' }), false);
    assert.equal(readOnlyRequest({ mode: 'separate', tools: readers, outputMode: 'read' }), false);
    assert.equal(readOnlyRequest({ mode: 'plain', tools: [{ name: 'mcp:search' }], outputMode: 'read' }), false);
});

test('explicit read-only role requests send one quarter of maxOutput and low verbosity', async () => {
    const calls = [];
    const client = {
        responses: {
            async create(params) {
                calls.push(params);
                return { output_text: 'Found the reference.', output: [] };
            },
        },
    };
    const toolset = { specsFor: () => [{ type: 'function', name: 'read_file' }] };
    const runner = createRoleRunner({ client, config: configFor({ model: 'google/gemini-4-hydrogen' }), toolset });
    await runner.run('measurer', { text: 'Inspect only.', outputMode: 'read' });
    assert.equal(calls[0].maxOutputTokens, 8_192);
    assert.equal(calls[0].verbosity, 'low');
});

test('configured verbosity overrides the low read-only default', async () => {
    let request;
    const client = {
        responses: {
            async create(params) {
                request = params;
                return { output_text: 'Found the reference.', output: [] };
            },
        },
    };
    const toolset = { specsFor: () => [{ type: 'function', name: 'read_file' }] };
    const runner = createRoleRunner({
        client,
        config: configFor({ model: 'google/gemini-4-hydrogen', verbosity: 'high' }),
        toolset,
    });
    await runner.run('measurer', { text: 'Inspect only.', outputMode: 'read' });
    assert.equal(request.maxOutputTokens, 8_192);
    assert.equal(request.verbosity, 'high');
});

test('the runner executes the tools the model asks for and feeds the answers back', async () => {
    const calls = [];
    const client = {
        responses: {
            async create(params) {
                calls.push(params);
                if (calls.length === 1) {
                    return {
                        output: [{
                            type: 'function_call',
                            id: 'call-1',
                            name: 'view_image',
                            arguments: JSON.stringify({ path: 'picture.png' }),
                        }],
                        output_text: '',
                    };
                }
                return { output_text: JSON.stringify({ summary: 'done' }), output: [] };
            },
        },
    };
    const toolset = {
        specsFor: () => [],
        async execute(name, args) {
            assert.equal(name, 'view_image');
            assert.deepEqual(args, { path: 'picture.png' });
            return 'Image picture.png: 10×10 png';
        },
    };
    const runner = createRoleRunner({ client, config: configFor(), toolset });
    const answer = await runner.run('measurer', { text: 'measure', maxTurns: 3 });
    assert.equal(calls.length, 2);
    assert.equal(answer.data.summary, 'done');
    // The answer of the tool is in the second request.
    const second = JSON.stringify(calls[1].input);
    assert.match(second, /Image picture\.png/);
    assert.match(second, /function_call_output/);
});

test('a role with tools looks first and answers afterwards', async () => {
    const calls = [];
    const client = {
        responses: {
            async create(params) {
                calls.push(params);
                if (calls.length === 1) {
                    return {
                        output: [{
                            type: 'function_call',
                            id: 'call-1',
                            call_id: 'call-1',
                            name: 'view_image',
                            arguments: JSON.stringify({ path: 'picture.png' }),
                        }],
                        output_text: '',
                    };
                }
                if (calls.length === 2) {
                    return { output_text: 'I measured a box of 10 by 10.', output: [] };
                }
                return { output_text: JSON.stringify({ summary: 'done' }), output: [] };
            },
        },
    };
    const toolset = {
        specsFor: () => [{ type: 'function', name: 'view_image', parameters: { type: 'object' } }],
        async execute() { return 'Image picture.png: 10×10 png'; },
    };
    const runner = createRoleRunner({ client, config: configFor(), toolset });
    const answer = await runner.run('measurer', {
        text: 'measure',
        parts: [{ type: 'input_image', image_url: 'data:image/png;base64,AA' }],
        schema: MEASUREMENT_SCHEMA,
        schemaName: 'measurement',
        maxTurns: 3,
    });
    assert.equal(calls.length, 3);
    // The first phase looks and carries no schema.
    assert.equal(calls[0].schema, null);
    assert.ok(calls[0].tools.length > 0);
    assert.equal(calls[0].maxOutputTokens, 16_384, 'the measurement/prose phase keeps the report budget');
    assert.equal(calls[0].verbosity, null);
    // The second phase answers under the schema and calls no tool.
    assert.equal(calls[2].tools, null);
    assert.equal(calls[2].schemaChannel, 'format');
    assert.equal(calls[2].maxOutputTokens, 16_384, 'the structured sheet keeps the report budget');
    assert.equal(calls[2].verbosity, null);
    assert.deepEqual(answer.data, { summary: 'done' });
});

test('the answer phase carries the schema in the prompt as well', async () => {
    const calls = [];
    const client = {
        responses: {
            async create(params) {
                calls.push(params);
                if (calls.length === 1) {
                    return {
                        output: [{
                            type: 'function_call',
                            id: 'call-1',
                            call_id: 'call-1',
                            name: 'view_image',
                            arguments: JSON.stringify({ path: 'picture.png' }),
                        }],
                        output_text: '',
                    };
                }
                if (calls.length === 2) return { output_text: 'I measured a box of 10 by 10.', output: [] };
                return { output_text: JSON.stringify({ summary: 'done' }), output: [] };
            },
        },
    };
    const toolset = {
        specsFor: () => [{ type: 'function', name: 'view_image', parameters: { type: 'object' } }],
        async execute() { return 'Image picture.png: 10×10 png'; },
    };
    const runner = createRoleRunner({ client, config: configFor(), toolset });
    await runner.run('measurer', {
        text: 'measure',
        schema: MEASUREMENT_SCHEMA,
        schemaName: 'measurement',
        maxTurns: 3,
    });
    // A backend that does not apply the format rule still has to tell the model the names of
    // the fields: the schema is in the prompt of the answer phase.
    assert.match(calls[2].instructions, /property names/);
    assert.ok(calls[2].instructions.includes('"rootFontSize"'), 'the schema is not in the prompt');
    // The phase that looks carries no schema.
    assert.equal(calls[0].instructions.includes('"rootFontSize"'), false);
});

test('an answer that does not follow the schema is reported to the stage', async () => {
    const client = {
        responses: {
            async create() {
                return {
                    output_text: JSON.stringify({
                        summary: 'A page.',
                        zones: [{ name: 'hero', kind: 'image', mark: 'asset' }],
                    }),
                    output: [],
                };
            },
        },
    };
    const runner = createRoleRunner({ client, config: configFor() });
    const answer = await runner.run('segmentator', {
        text: 'split',
        schema: SEGMENTATION_SCHEMA,
        schemaName: 'segmentation',
    });
    assert.ok(answer.schemaProblems.length > 0);
    assert.match(answer.schemaProblems.join(' '), /crop/);
});

test('the schema travels as a tool when the mode says so', async () => {
    const calls = [];
    const client = {
        responses: {
            async create(params) {
                calls.push(params);
                return {
                    output: [{
                        type: 'function_call',
                        id: 'call-1',
                        call_id: 'call-1',
                        name: 'measurement',
                        arguments: JSON.stringify({ summary: 'done' }),
                    }],
                    output_text: '',
                };
            },
        },
    };
    const toolset = {
        specsFor: () => [{ type: 'function', name: 'view_image', parameters: { type: 'object' } }],
        async execute() { return 'never'; },
    };
    const runner = createRoleRunner({ client, config: configFor(), toolset });
    const answer = await runner.run('measurer', {
        text: 'measure',
        schema: MEASUREMENT_SCHEMA,
        schemaName: 'measurement',
        schemaMode: 'tool',
        maxTurns: 3,
    });
    assert.equal(calls.length, 1);
    assert.deepEqual(answer.data, { summary: 'done' });
});

test('a failed call is reported as an error, not as an exception', async () => {
    const client = {
        responses: {
            async create() {
                throw new Error('the host is down');
            },
        },
    };
    const runner = createRoleRunner({ client, config: configFor() });
    const answer = await runner.run('measurer', { text: 'measure' });
    assert.equal(answer.status, 'error');
    assert.match(answer.error, /the host is down/);
});

test('an unknown role is refused', async () => {
    const client = { responses: { async create() { throw new Error('must not be called'); } } };
    const runner = createRoleRunner({ client, config: configFor() });
    const answer = await runner.run('nothing', { text: 'x' });
    assert.equal(answer.status, 'error');
    assert.match(answer.error, /Unknown role/);
});

// --- the write gate of the role ------------------------------------------------

/**
 * A model that answers with tool calls, one turn after another.
 * @param {Array<Array<{ name: string, args?: object }>>} turns the calls of every turn
 * @returns {{ client: object, requests: object[] }} the client and the requests it saw
 */
function gatedModel(turns) {
    const requests = [];
    const client = {
        responses: {
            async create(params) {
                requests.push(params);
                const calls = turns[requests.length - 1] ?? [];
                if (!calls.length) return { output_text: 'done', output: [] };
                return {
                    output: calls.map((call, index) => ({
                        type: 'function_call',
                        id: `call-${requests.length}-${index}`,
                        call_id: `call-${requests.length}-${index}`,
                        name: call.name,
                        arguments: JSON.stringify(call.args ?? {}),
                    })),
                    output_text: '',
                };
            },
        },
    };
    return { client, requests };
}

/** A toolset with one inspection tool and one action tool, which records what ran. */
function gatedToolset() {
    const ran = [];
    const gate = { closed: null };
    return {
        ran,
        gate,
        specsFor: () => [
            { type: 'function', name: 'read_file', parameters: { type: 'object' } },
            { type: 'function', name: 'crop_image', parameters: { type: 'object' } },
        ],
        async execute(name, args) {
            ran.push(name);
            return `${name} ran with ${JSON.stringify(args)}`;
        },
        setWriteGate(open) { gate.closed = !open; },
    };
}

test('code_mode is offered before write_ready, and so are the inspection tools only', async () => {
    const { client, requests } = gatedModel([[{ name: 'write_ready' }], []]);
    const toolset = gatedToolset();
    toolset.specsFor = () => [
        { type: 'function', name: 'read_file', parameters: { type: 'object' } },
        { type: 'function', name: 'crop_image', parameters: { type: 'object' } },
        { type: 'function', name: 'code_mode', parameters: { type: 'object' } },
    ];
    const runner = createRoleRunner({ client, config: configFor(), toolset });
    await runner.run('measurer', { text: 'measure', outputMode: 'read', maxTurns: 2 });
    // Before the gate: the inspection tools, code_mode and write_ready — and no action tool.
    assert.deepEqual(requests[0].tools.map((tool) => tool.name).sort(), ['code_mode', 'read_file', 'write_ready']);
    // After the gate: every tool of the role, and write_ready is gone from the list.
    assert.deepEqual(requests[1].tools.map((tool) => tool.name).sort(), ['code_mode', 'crop_image', 'read_file']);
    assert.match(requests[0].instructions, /code_mode` is open from the first turn/);
});

test('write_ready opens the gate even when it travels together with reads', async () => {
    // The model calls write_ready and a read in one turn, and crops in the next one.
    const { client, requests } = gatedModel([
        [{ name: 'write_ready' }, { name: 'read_file', args: { path: 'a.json' } }],
        [{ name: 'crop_image', args: { path: 'landing.png', x: 0, y: 0, width: 10, height: 10 } }],
        [],
    ]);
    const toolset = gatedToolset();
    const runner = createRoleRunner({ client, config: configFor(), toolset });
    const answer = await runner.run('measurer', { text: 'measure', outputMode: 'read', maxTurns: 3 });
    assert.equal(answer.error, null);
    // The read of the first turn ran, and the crop of the second turn ran after it.
    assert.deepEqual(toolset.ran, ['read_file', 'crop_image']);
    const second = JSON.stringify(requests[1].input);
    assert.match(second, /read_file ran with/, 'the read of the turn of the gate was run');
    assert.match(second, /Write-ready\. The reads of this turn were run/);
});

test('a writing call made before write_ready is refused and the gate follows the role', async () => {
    const { client, requests } = gatedModel([
        [{ name: 'crop_image', args: { path: 'landing.png', x: 0, y: 0, width: 10, height: 10 } }],
        [{ name: 'write_ready' }],
        [],
    ]);
    const toolset = gatedToolset();
    const runner = createRoleRunner({ client, config: configFor(), toolset });
    const answer = await runner.run('measurer', { text: 'measure', outputMode: 'read', maxTurns: 3 });
    assert.equal(answer.error, null);
    // The crop was never run: the gate was closed when the call was made.
    assert.deepEqual(toolset.ran, []);
    assert.match(JSON.stringify(requests[1].input), /The tool was not run: the write gate was still closed/);
    // The gate of the executor was closed for the role and is open again when the role is over.
    assert.equal(toolset.gate.closed, false);
});

test('a role without the write gate runs every tool of its list — code_mode included', async () => {
    // The stages call their roles in the default `report` mode, where the role has no write
    // gate and no `write_ready` in its list. Such a role used to refuse any tool that was
    // not an inspection tool — `code_mode`, `crop_image` — with the words of the gate, and
    // the model had no way to open a gate that did not exist.
    const { client, requests } = gatedModel([
        [{ name: 'code_mode', args: { code: 'return 1;', purpose: 'probe' } }],
        [],
    ]);
    const toolset = gatedToolset();
    toolset.specsFor = () => [
        { type: 'function', name: 'read_file', parameters: { type: 'object' } },
        { type: 'function', name: 'crop_image', parameters: { type: 'object' } },
        { type: 'function', name: 'code_mode', parameters: { type: 'object' } },
    ];
    const runner = createRoleRunner({ client, config: configFor(), toolset });
    const answer = await runner.run('segmentator', { text: 'Split the picture.', maxTurns: 2 });
    assert.equal(answer.error, null);
    // Every tool of the list was offered from the first turn, and write_ready is not among them.
    assert.deepEqual(requests[0].tools.map((tool) => tool.name).sort(), ['code_mode', 'crop_image', 'read_file']);
    // The program ran: the executor was called with the name of the tool.
    assert.deepEqual(toolset.ran, ['code_mode']);
    assert.match(JSON.stringify(requests[1].input), /code_mode ran with/);
    assert.doesNotMatch(JSON.stringify(requests[1].input), /The tool was not run/);
    // A role without the gate never touches the gate of the executor.
    assert.equal(toolset.gate.closed, null);
});
