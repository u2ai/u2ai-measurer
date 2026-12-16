/**
 * @file src/index.js
 * @module index
 * @purpose Barrel re-export: everything the CLI and the public API use.
 * @ai.hint keep
 * @ai.hint legacy-0.2
 */

export * from '@u2ai/shared/openai-client';
export * from '@u2ai/shared/openai-errors';
export * from '@u2ai/shared/openai-responses';
export * from '@u2ai/shared/openai-fallback';
export * from '@u2ai/shared/openai-chat';
export * from './config.js';
export * from './image/sharp.js';
export * from './image/crop.js';
export * from './image/align.js';
export * from './image/colors.js';
export * from './image/quantizer.js';
export * from '@u2ai/shared/model';
export * from '@u2ai/shared/model-refs';
export * from './model/trust.js';
export * from './roles/index.js';
export * from './agent/tools.js';
export * from './agent/tool-specs.js';
export * from './agent/mcp.js';
export * from './agent/skills.js';
export * from './agent/schemas.js';
export * from './agent/documentation.js';
export * from '@u2ai/shared/agent-paths-words';
export * from './shared/pipeline.js';
export * from './stages/index.js';
export * from './stages/artifacts.js';
export * from './stages/references.js';
export * from './stages/cropper.js';
export * from './stages/segmentate.js';
export * from './stages/recognize.js';
export * from './stages/sample.js';
export * from './stages/measure.js';
export * from './stages/design.js';
export * from './stages/resolve.js';
export * from './stages/publish.js';
export * from '@u2ai/shared/house';
export * from '@u2ai/shared/child-log';

// --- the shared memory, the protocol, the worker and the ramdisk of the house -------------
export * from '@u2ai/shared/shared';
export * from '@u2ai/shared/protocol';
export * from '@u2ai/shared/worker';
export * from '@u2ai/shared/tools';
export * from '@u2ai/shared/ramdisk';
export * from '@u2ai/shared/code-mode';
export * from '@u2ai/shared/code-libraries';
export * from '@u2ai/shared/agent-code-mode';
