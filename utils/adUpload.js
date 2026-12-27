// Shared upload rules for ad media (video, banner, poster).
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { UPLOAD_ROOT } = require('./adPolicy');

const ALLOWED_AD_MEDIA = {
  'video/mp4': 'video',
  'video/webm': 'video',
  'image/jpeg': 'image',
  'image/png': 'image',
  'image/webp': 'image',
};
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const SOKO_UPLOAD_ROOT = path.join(__dirname, '..', 'public', 'uploads', 'soko');

const ALLOWED_PRODUCT_IMAGES = {
  'image/jpeg': 'image',
  'image/png': 'image',
  'image/webp': 'image',
  'image/gif': 'image',
};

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
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, !!ALLOWED_AD_MEDIA[file.mimetype]),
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
  fileFilter: (req, file, cb) => cb(null, !!ALLOWED_PRODUCT_IMAGES[file.mimetype]),
});

module.exports = { adUpload, sokoImageUpload, ALLOWED_AD_MEDIA, ALLOWED_PRODUCT_IMAGES, MAX_IMAGE_BYTES, SOKO_UPLOAD_ROOT };
