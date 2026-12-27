// Shared upload rules for ad media (video, banner, poster).
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { UPLOAD_ROOT } = require('./adPolicy');

const ALLOWED_AD_MEDIA = {
  'video/mp4': 'video',
  'video/webm': 'video',
  'video/quicktime': 'video',
  'video/x-m4v': 'video',
  'video/ogg': 'video',
  'video/3gpp': 'video',
  'video/3gpp2': 'video',
  'video/x-matroska': 'video',
  'video/x-msvideo': 'video',
  'video/avi': 'video',
  'video/mpeg': 'video',
  'image/jpeg': 'image',
  'image/jpg': 'image',
  'image/png': 'image',
  'image/webp': 'image',
  'image/gif': 'image',
  'image/heic': 'image',
  'image/heif': 'image',
  'image/avif': 'image',
  'image/bmp': 'image',
};
const ALLOWED_AD_EXTS = {
  '.mp4': 'video',
  '.m4v': 'video',
  '.webm': 'video',
  '.mov': 'video',
  '.ogv': 'video',
  '.3gp': 'video',
  '.3g2': 'video',
  '.mkv': 'video',
  '.avi': 'video',
  '.mpeg': 'video',
  '.mpg': 'video',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.png': 'image',
  '.webp': 'image',
  '.gif': 'image',
  '.heic': 'image',
  '.heif': 'image',
  '.avif': 'image',
  '.bmp': 'image',
};
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_AD_MEDIA_BYTES = 100 * 1024 * 1024;
const SOKO_UPLOAD_ROOT = path.join(__dirname, '..', 'public', 'uploads', 'soko');
const AD_CHUNK_ROOT = path.join(__dirname, '..', 'public', 'uploads', 'chunks');

const ALLOWED_PRODUCT_IMAGES = {
  'image/jpeg': 'image',
  'image/jpg': 'image',
  'image/png': 'image',
  'image/webp': 'image',
  'image/gif': 'image',
  'image/heic': 'image',
  'image/heif': 'image',
  'image/avif': 'image',
  'image/bmp': 'image',
};
const ALLOWED_PRODUCT_EXTS = {
  '.jpg': 'image',
  '.jpeg': 'image',
  '.png': 'image',
  '.webp': 'image',
  '.gif': 'image',
  '.heic': 'image',
  '.heif': 'image',
  '.avif': 'image',
  '.bmp': 'image',
};

function classifyAdMedia(file) {
  if (!file) return null;
  const mime = String(file.mimetype || '').toLowerCase();
  if (ALLOWED_AD_MEDIA[mime]) return ALLOWED_AD_MEDIA[mime];
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (!mime || mime === 'application/octet-stream' || mime.startsWith('video/') || mime.startsWith('image/')) {
    return ALLOWED_AD_EXTS[ext] || null;
  }
  return null;
}

function classifyProductImage(file) {
  if (!file) return null;
  const mime = String(file.mimetype || '').toLowerCase();
  if (ALLOWED_PRODUCT_IMAGES[mime]) return ALLOWED_PRODUCT_IMAGES[mime];
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (!mime || mime === 'application/octet-stream' || mime.startsWith('image/')) {
    return ALLOWED_PRODUCT_EXTS[ext] || null;
  }
  return null;
}

const adUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      fs.mkdirSync(UPLOAD_ROOT, { recursive: true });
      cb(null, UPLOAD_ROOT);
    },
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, `ad_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`);
    },
  }),
  limits: { fileSize: MAX_AD_MEDIA_BYTES },
  fileFilter: (req, file, cb) => {
    if (classifyAdMedia(file)) return cb(null, true);
    return cb(Object.assign(new Error('Upload MP4, WebM, MOV video or JPG, PNG, WebP image.'), { statusCode: 400 }));
  },
});

const sokoImageUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      fs.mkdirSync(SOKO_UPLOAD_ROOT, { recursive: true });
      cb(null, SOKO_UPLOAD_ROOT);
    },
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, `soko_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`);
    },
  }),
  limits: { fileSize: MAX_IMAGE_BYTES },
  fileFilter: (req, file, cb) => {
    if (classifyProductImage(file)) return cb(null, true);
    return cb(Object.assign(new Error('Upload a valid product image (JPG, PNG, WebP, GIF).'), { statusCode: 400 }));
  },
});

const chunkUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
});

module.exports = {
  adUpload,
  sokoImageUpload,
  chunkUpload,
  classifyAdMedia,
  classifyProductImage,
  ALLOWED_AD_MEDIA,
  ALLOWED_AD_EXTS,
  ALLOWED_PRODUCT_IMAGES,
  ALLOWED_PRODUCT_EXTS,
  MAX_IMAGE_BYTES,
  MAX_AD_MEDIA_BYTES,
  SOKO_UPLOAD_ROOT,
  AD_CHUNK_ROOT,
};
