/**
 * @file test/worker.test.js
 * @module test/worker
 * @purpose Tests of the internal worker: its operator channel, its protocol and its child process.
 * @depends node:test, node:assert, cli/protocol, cli/worker, tui/worker-client
 * @ai.tags test, worker, ipc
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkerFrame, WORKER_FRAME, isWorkerFrame, WORKER_PROTOCOL_VERSION } from '@u2ai/shared/cli-protocol';
import { createWorkerInput } from '../src/cli/worker.js';
import { createWorkerClient } from '../src/tui/worker-client.js';

test('a protocol frame carries its version and only a known kind', () => {
    const frame = createWorkerFrame(WORKER_FRAME.ready, { pid: 42 });
    assert.equal(frame.v, WORKER_PROTOCOL_VERSION);
    assert.equal(frame.type, 'ready');
    assert.equal(frame.pid, 42);
    assert.equal(isWorkerFrame(frame), true);
    assert.equal(isWorkerFrame({ v: 99, type: 'ready' }), false);
    assert.throws(() => createWorkerFrame('unknown'), /Unknown protocol frame/);
});

test('the worker operator channel keeps steering, questions, skips and quit apart', async () => {
    const frames = [];
    const input = createWorkerInput({ send: (frame) => frames.push(frame) });

    input.receive(createWorkerFrame(WORKER_FRAME.input, { text: 'measure the header' }));
    assert.deepEqual(input.takeSteering(), ['measure the header']);

    input.setLocation({ stage: 'measure', role: 'measurer', model: 'test/model', effort: 'high' });
    assert.equal(frames.at(-1).type, 'status');
    assert.equal(frames.at(-1).location.role, 'measurer');
    assert.equal(frames.at(-1).location.model, 'test/model');

    const answer = input.askUser('Which picture?');
    const question = frames.at(-1);
    assert.equal(question.type, 'question');
    assert.equal(question.kind, 'ask_user');
    assert.equal(input.receive(createWorkerFrame(WORKER_FRAME.answer, { id: question.id, text: 'screen.png' })), true);
    assert.equal(await answer, 'screen.png');

    input.receive(createWorkerFrame(WORKER_FRAME.command, { name: 'skip', target: 'measure' }));
    assert.equal(input.takePendingSkips({ namedOnly: true })[0].target, 'measure');

    input.receive(createWorkerFrame(WORKER_FRAME.command, { name: 'quit' }));
    assert.equal(input.shouldQuit(), true);
    input.close();
});

test('the worker is a child process with a ready frame, live output and a result', async () => {
    const frames = [];
    const logs = [];
    const client = createWorkerClient({
        args: ['docs'],
        onFrame: (frame) => frames.push(frame),
        onLog: (line) => logs.push(line),
    });
    const exit = await client.finished;

    assert.equal(exit.code, 0);
    assert.equal(frames[0].type, 'ready');
    assert.equal(frames.at(-1).type, 'result');
    assert.equal(frames.at(-1).code, 0);
    assert.ok(logs.some((item) => item.stream === 'stdout' && item.line.length > 0));
});
