import sharp from 'sharp';
import { createWorker, PSM } from 'tesseract.js';
import zxing from '@zxing/library';
import { sanitizeMetadataText } from './services/metadata.js';
const {
  BarcodeFormat,
  BinaryBitmap,
  DecodeHintType,
  HybridBinarizer,
  LuminanceSource,
  MultiFormatOneDReader,
  RGBLuminanceSource,
} = zxing;

let workerPromise;
let ocrQueue = Promise.resolve();
const MAX_OCR_QUEUE_DEPTH = 5;
let pendingOcrCount = 0;

const getWorker = () => {
  // ⚡ Bolt: Load only 'eng' traineddata and restrict character whitelist to digits for barcode OCR
  workerPromise ??= createWorker('eng').then(async (worker) => {
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.AUTO,
      tessedit_char_whitelist: '0123456789 -',
      preserve_interword_spaces: '1',
    });
    return worker;
  });

  return workerPromise;
};

const runSerializedOcr = (imageBuffer) => {
  if (pendingOcrCount >= MAX_OCR_QUEUE_DEPTH) {
    const error = new Error('Barcode OCR queue is busy. Please try again shortly.');
    error.status = 429;
    return Promise.reject(error);
  }
  pendingOcrCount += 1;
  const job = ocrQueue.then(async () => {
    const worker = await getWorker();
    return worker.recognize(imageBuffer);
  }).finally(() => {
    pendingOcrCount = Math.max(0, pendingOcrCount - 1);
  });
  // Keep the queue alive even if a single recognition rejects
  ocrQueue = job.catch(() => undefined);
  return job;
};

export const ALLOWED_SHARP_FORMATS = new Set([
  'jpeg',
  'png',
  'webp',
  'avif',
  'gif',
  'tiff',
  'heif',
]);

// 🛡️ Sentinel: Cap per-axis image dimensions alongside limitInputPixels to block extreme-aspect-ratio decompression DoS
export const MAX_IMAGE_DIMENSION = 16_384;

export const isSupportedSharpMetadata = (meta) => Boolean(
  meta
  && meta.format
  && ALLOWED_SHARP_FORMATS.has(meta.format)
  && Number.isInteger(meta.width)
  && Number.isInteger(meta.height)
  && meta.width >= 1
  && meta.height >= 1
  && meta.width <= MAX_IMAGE_DIMENSION
  && meta.height <= MAX_IMAGE_DIMENSION,
);

export const preprocessBarcodeImage = async (imagePath) => {
  const meta = await sharp(imagePath, { failOn: 'error', limitInputPixels: 25_000_000 }).metadata();
  if (!isSupportedSharpMetadata(meta)) {
    const err = new Error('Unsupported image format or dimensions for barcode preprocessing.');
    err.status = 415;
    throw err;
  }
  const image = sharp(imagePath, { failOn: 'error', limitInputPixels: 25_000_000 })
    .rotate()
    .resize({
      width: 2400,
      height: 3200,
      fit: 'inside',
      withoutEnlargement: false,
    })
    .flatten({ background: '#ffffff' })
    .grayscale()
    .normalize()
    .sharpen({ sigma: 1.2 })
    .png();

  return image.toBuffer();
};

// ⚡ Bolt: Use a single MultiFormatOneDReader with explicit POSSIBLE_FORMATS so
// GlobalHistogramBinarizer.getBlackRow() runs once per scanned row instead of 4x.
// Omitting UPC_A preserves EAN_13 format output from MultiFormatUPCEANReader.
const BARCODE_HINTS = new Map([
  [
    DecodeHintType.POSSIBLE_FORMATS,
    [BarcodeFormat.EAN_13, BarcodeFormat.CODE_128, BarcodeFormat.CODE_39, BarcodeFormat.ITF],
  ],
]);
const BARCODE_READER = new MultiFormatOneDReader(BARCODE_HINTS);

const tryDecodeBitmap = (bitmap) => {
  try {
    const result = BARCODE_READER.decode(bitmap, BARCODE_HINTS);
    return { value: result.getText(), format: result.getBarcodeFormat().toString() };
  } catch (error) {
    if (['NotFoundException', 'FormatException', 'ChecksumException'].includes(error?.name)) {
      return null;
    }
    throw error;
  }
};

// ⚡ Bolt: Lazy 90° clockwise LuminanceSource that extracts only the rows OneDReader scans
// (~25 rows) on demand, avoiding a full-image buffer allocation and strided transpose.
class Rotated90LuminanceSource extends LuminanceSource {
  constructor(luminances, srcWidth, srcHeight) {
    super(srcHeight, srcWidth);
    this.luminances = luminances;
    this.srcWidth = srcWidth;
    this.srcHeight = srcHeight;
  }

  getRow(y, row) {
    const width = this.srcHeight;
    if (!row || row.length < width) {
      row = new Uint8ClampedArray(width);
    }
    const src = this.luminances;
    const step = this.srcWidth;
    let srcOffset = (width - 1) * step + y;
    for (let x = 0; x < width; x++) {
      row[x] = src[srcOffset];
      srcOffset -= step;
    }
    return row;
  }

  getMatrix() {
    const width = this.srcHeight;
    const height = this.srcWidth;
    const matrix = new Uint8ClampedArray(width * height);
    const src = this.luminances;
    for (let y = 0; y < width; y++) {
      const rowOffset = y * height;
      const dstX = width - 1 - y;
      for (let x = 0; x < height; x++) {
        matrix[x * width + dstX] = src[rowOffset + x];
      }
    }
    return matrix;
  }
}

// ⚡ Bolt: Fast 2x grayscale downsample (4x fewer pixels) for rapid ZXing pre-pass
const downsampleGrayscale2x = (src, width, height) => {
  const halfW = Math.floor(width / 2);
  const halfH = Math.floor(height / 2);
  const dst = new Uint8ClampedArray(halfW * halfH);
  for (let y = 0; y < halfH; y++) {
    const srcRow = y * 2 * width;
    const dstRow = y * halfW;
    for (let x = 0; x < halfW; x++) {
      dst[dstRow + x] = src[srcRow + x * 2];
    }
  }
  return { data: dst, width: halfW, height: halfH };
};

const detectBarcodeAcrossAngles = (baseLuminance, baseWidth, baseHeight) => {
  // ⚡ Bolt: Scan 0° and lazy 90° only; OneDReader.doDecode() already reverses every
  // scanned BitArray row in-place to cover 180° and 270° without rotating the image.
  const sources = [
    new RGBLuminanceSource(baseLuminance, baseWidth, baseHeight),
    new Rotated90LuminanceSource(baseLuminance, baseWidth, baseHeight),
  ];

  for (const luminanceSource of sources) {
    const bitmap = new BinaryBitmap(new HybridBinarizer(luminanceSource));
    const result = tryDecodeBitmap(bitmap);
    if (result) {
      return result;
    }
  }

  return null;
};

const detectBarcodeFromBuffer = (baseLuminance, width, height) => {
  // ⚡ Bolt: Try 2x downsampled pass first when image is large (cuts rotation + binarizer work by 75%)
  if (width >= 1000 && height >= 800) {
    const half = downsampleGrayscale2x(baseLuminance, width, height);
    const fastResult = detectBarcodeAcrossAngles(half.data, half.width, half.height);
    if (fastResult) {
      return fastResult;
    }
  }

  return detectBarcodeAcrossAngles(baseLuminance, width, height);
};

// ⚡ Bolt: Convert 8-bit RGB/grayscale pixels to Rec.601 luminance and stretch 1%-99% contrast
// via a 256-entry LUT in JS, bypassing libvips's expensive perceptual sRGB->b-w conversion.
const toNormalizedLuminance = (data, width, height, channels) => {
  const pixelCount = width * height;
  const luma = new Uint8ClampedArray(pixelCount);
  const hist = new Uint32Array(256);

  if (channels >= 3) {
    for (let i = 0, j = 0; i < pixelCount; i++, j += channels) {
      const value = (data[j] * 77 + data[j + 1] * 150 + data[j + 2] * 29) >> 8;
      luma[i] = value;
      hist[value] += 1;
    }
  } else {
    for (let i = 0; i < pixelCount; i++) {
      const value = data[i];
      luma[i] = value;
      hist[value] += 1;
    }
  }

  const tailCount = Math.floor(pixelCount * 0.01);
  let low = 0;
  let seen = 0;
  while (low < 255) {
    seen += hist[low];
    if (seen > tailCount) break;
    low += 1;
  }

  let high = 255;
  seen = 0;
  while (high > 0) {
    seen += hist[high];
    if (seen > tailCount) break;
    high -= 1;
  }

  if (high > low && (low > 0 || high < 255)) {
    const lut = new Uint8Array(256);
    const scale = 255 / (high - low);
    for (let v = low + 1; v < high; v++) {
      lut[v] = Math.round((v - low) * scale);
    }
    for (let v = high; v < 256; v++) {
      lut[v] = 255;
    }
    for (let i = 0; i < pixelCount; i++) {
      luma[i] = lut[luma[i]];
    }
  }

  return luma;
};

const prepareBarcodeGrayscale = async (imagePath, operationLabel) => {
  const meta = await sharp(imagePath, { failOn: 'error', limitInputPixels: 25_000_000 }).metadata();
  if (!isSupportedSharpMetadata(meta)) {
    const err = new Error(`Unsupported image format or dimensions for barcode ${operationLabel}.`);
    err.status = 415;
    throw err;
  }

  // ⚡ Bolt: Decode, resize, and flatten alpha only when present, at 2000x1600 max
  let pipeline = sharp(imagePath, { failOn: 'error', limitInputPixels: 25_000_000 })
    .rotate()
    .resize({ width: 2000, height: 1600, fit: 'inside', withoutEnlargement: true });
  if (meta.hasAlpha) {
    pipeline = pipeline.flatten({ background: '#ffffff' });
  }

  const isStandard8Bit = (!meta.depth || meta.depth === 'uchar')
    && (!meta.space || meta.space === 'srgb' || meta.space === 'rgb' || meta.space === 'b-w');
  if (!isStandard8Bit) {
    const { data, info } = await pipeline.grayscale().normalize().raw().toBuffer({ resolveWithObject: true });
    return {
      luma: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength),
      width: info.width,
      height: info.height,
    };
  }

  const { data, info } = await pipeline.raw().toBuffer({ resolveWithObject: true });
  return {
    luma: toNormalizedLuminance(data, info.width, info.height, info.channels),
    width: info.width,
    height: info.height,
  };
};

export const detectBarcode = async (imagePath) => {
  const { luma, width, height } = await prepareBarcodeGrayscale(imagePath, 'detection');
  return detectBarcodeFromBuffer(luma, width, height);
};

export const sanitizeBarcodeValue = (value) => sanitizeMetadataText(value, { maxLength: 64 });

export const recognizeBarcode = async (imagePath) => {
  const { luma, width, height } = await prepareBarcodeGrayscale(imagePath, 'scan');
  const detectedBarcode = detectBarcodeFromBuffer(luma, width, height);
  // 🛡️ Sentinel: Strip C0/C1 control and Unicode Bidi chars and cap length on free-form CODE_128/CODE_39 ZXing output
  const sanitizedBarcode = detectedBarcode ? sanitizeBarcodeValue(detectedBarcode.value) : '';
  if (sanitizedBarcode) {
    return {
      barcode: sanitizedBarcode,
      barcodeFormat: detectedBarcode.format,
      barcodeSource: 'zxing',
      barcodeValidated: isValidRetailBarcode(sanitizedBarcode),
    };
  }

  // ⚡ Bolt: Downscale OCR fallback to 1200x960 max and skip PNG zlib compression for internal Tesseract buffer
  const rawBuffer = Buffer.from(luma.buffer, luma.byteOffset, luma.byteLength);
  const processedImage = await sharp(rawBuffer, {
    raw: { width, height, channels: 1 },
  })
    .resize({ width: 1200, height: 960, fit: 'inside', withoutEnlargement: true })
    .sharpen({ sigma: 1.2 })
    .png({ compressionLevel: 0 })
    .toBuffer();
  const { data } = await runSerializedOcr(processedImage);
  const barcode = extractBarcodeCandidates(data.text || '')[0] || '';

  return {
    barcode,
    barcodeFormat: barcode ? 'OCR_TEXT' : null,
    barcodeSource: barcode ? 'ocr' : null,
    barcodeValidated: isValidRetailBarcode(barcode),
  };
};

export const extractBarcodeCandidates = (text) => {
  const matches = [...(text || '').matchAll(/(?:\d[\s-]*){8,17}/g)]
    .map((match) => match[0].replace(/\D/g, ''))
    .filter((value) => [8, 12, 13, 14].includes(value.length) && isValidRetailBarcode(value));

  return Array.from(new Set(matches));
};

export const isValidRetailBarcode = (value) => {
  const len = value.length;
  if ((len !== 8 && len !== 12 && len !== 13 && len !== 14) || !/^\d+$/.test(value)) {
    return false;
  }

  let weightedSum = 0;
  let multiplier = 3;
  for (let i = len - 2; i >= 0; i--) {
    weightedSum += (value.charCodeAt(i) - 48) * multiplier;
    multiplier = multiplier === 3 ? 1 : 3;
  }

  const checkDigit = value.charCodeAt(len - 1) - 48;
  return (10 - (weightedSum % 10)) % 10 === checkDigit;
};

export const terminateOcrWorker = async () => {
  if (workerPromise) {
    const worker = await workerPromise;
    await worker.terminate();
    workerPromise = undefined;
  }
};
