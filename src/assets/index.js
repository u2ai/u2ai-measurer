/**
 * @file src/assets/index.js
 * @module assets
 * @purpose The barrel of the library of the assets: the paths, the index, the blobs, the store,
 *          the tags and the tools.
 *
 *   The library is shared by every system of the house, so it lives in one place and is
 *   reached by its name: `import { openAssetsStore } from '@u2ai/images/assets'`.
 *
 * @ai.hint keep
 * @usedBy u2ai-measurer/agent/tools, u2ai-measurer/commands/assets
 */

export {
    defaultAssetsHome,
    assetsHomeFile,
    assetsBlobsDir,
    assetsDbFile,
    ensureAssetsHome,
} from './paths.js';
export { ASSETS_SCHEMA_VERSION, openAssetsDb, ftsQuery, tagsToText } from './db.js';
export {
    blobPath,
    blobExists,
    hashBytes,
    storeBlob,
    readBlob,
    blobSize,
    removeBlob,
} from './blobs.js';
export {
    openAssetsStore,
    assetKindOf,
    assetNameOf,
    assetTagList,
} from './store.js';
export {
    normalizeTag,
    normalizeTags,
    mergeTags,
    tagsText,
    tagListText,
} from './tags.js';
export {
    TAGGER_INSTRUCTIONS,
    ASSET_TAGS_SCHEMA,
    tagAsset,
    autoTagsFor,
    mimeOf,
} from './autotags.js';
export { ASSET_USE_MODES, assetTools, assetUsePayload } from './tools.js';
