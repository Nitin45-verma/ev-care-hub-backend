import multer from "multer";
import { HttpError } from "./errorHandler.js";

export const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024;

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_IMAGE_SIZE_BYTES,
    files: 1,
  },
  fileFilter(_req, file, callback) {
    if (!ALLOWED_IMAGE_MIME_TYPES.has(file.mimetype)) {
      callback(
        new HttpError(
          400,
          "INVALID_FILE_TYPE",
          "Only JPEG, PNG, WebP, GIF, and AVIF images are allowed"
        )
      );
      return;
    }
    callback(null, true);
  },
});

const singleImage = upload.single("image");

export function uploadSingleImage(req, res, next) {
  singleImage(req, res, (err) => {
    if (!err) {
      next();
      return;
    }

    if (err instanceof HttpError) {
      next(err);
      return;
    }

    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") {
        next(
          new HttpError(
            400,
            "FILE_TOO_LARGE",
            "Image must be 5 MB or smaller"
          )
        );
        return;
      }
      next(new HttpError(400, "UPLOAD_ERROR", err.message));
      return;
    }

    next(err);
  });
}
