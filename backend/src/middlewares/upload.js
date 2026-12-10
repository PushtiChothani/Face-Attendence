const multer = require("multer");

const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

const storage = multer.memoryStorage();

/**
 * Multer file filter allowing only common image formats.
 */
function imageFileFilter(_req, file, cb) {
  if (ALLOWED_MIME_TYPES.has(file.mimetype)) {
    cb(null, true);
  } else {
    const err = new Error(
      `Unsupported file type '${file.mimetype}'. Only JPEG, PNG, and WebP images are allowed.`
    );
    err.statusCode = 400;
    cb(err, false);
  }
}

const upload = multer({
  storage,
  limits: {
    files: 5,
    fileSize: 10 * 1024 * 1024, // 10 MB per image
  },
  fileFilter: imageFileFilter,
});

module.exports = upload;
