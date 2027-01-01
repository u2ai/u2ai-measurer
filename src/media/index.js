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
} from '@u2ai/shared/media-image-size';
export { mediaTools, mediaSize, mediaRel } from '@u2ai/shared/media-tools';
export {
    MEDIA_NAMES,
    MEDIA_FUNCTIONS,
    mediaDecode,
    mediaInfo,
    mediaFrames,
} from '@u2ai/shared/media-code';
export {
    ANIMATION_FORMATS,
    animationFrames,
    animationInfo,
    writeAnimation,
} from '@u2ai/shared/media-animation';
export { APNG_AVAILABLE, readApng, writeApng } from '@u2ai/shared/media-apng';

export {
    JXL_MIME,
    isJxlBytes,
    readJxlSize,
    rgbaToPng,
    jxlAvailable,
    jxlInfo,
    jxlDecode,
    jxlDecodePng,
    jxlToPng,
    jxlDataUrl,
    jxlEncode,
    jxlEncodeAnimation,
    jxlDecodeFrames,
    jxlPackLayers,
    jxlComposite,
    jxlFrameDifference,
} from '@u2ai/shared/media-jxl';
