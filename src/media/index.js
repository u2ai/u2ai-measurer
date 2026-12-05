/**
 * @file src/media/index.js
 * @module media
 * @purpose The barrel of the media layer: the size of a picture, the animation of it and the
 *          tools, которые зовут их.
 *
 *   Модули второй волны лежат здесь, отдельно от старого кода: их можно откатить
 *   целиком, не трогая основу пакета.
 *
 * @ai.hint keep
 * @usedBy u2ai-measurer/agent/tools
 */

export {
    MEDIA_EXTENSIONS,
    MIME_BY_EXTENSION,
    detectMediaMime,
    readRasterSize,
    readAnimationInfo,
    svgSize,
    pictureSize,
    pictureSizes,
    formatSize,
} from './image-size.js';
export { mediaTools, mediaSize, mediaRel } from './tools.js';
export {
    MEDIA_NAMES,
    MEDIA_FUNCTIONS,
    mediaDecode,
    mediaInfo,
    mediaFrames,
} from './code-media.js';
export {
    ANIMATION_FORMATS,
    animationFrames,
    animationInfo,
    writeAnimation,
} from './animation.js';
export { APNG_AVAILABLE, readApng, writeApng } from './apng.js';
