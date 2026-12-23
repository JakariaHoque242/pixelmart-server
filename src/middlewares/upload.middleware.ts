import fs from "fs";
import os from "os";
import path from "path";
import multer from "multer";
import { AppError } from "./error.middleware.js";

export const PRIVATE_UPLOADS_DIR = process.env.VERCEL
  ? path.join(os.tmpdir(), "pixelmart-private-uploads")
  : path.resolve(process.cwd(), "private-uploads");

try {
  if (!fs.existsSync(PRIVATE_UPLOADS_DIR)) {
    fs.mkdirSync(PRIVATE_UPLOADS_DIR, { recursive: true });
  }
} catch {
  // Ignore on read-only environments until upload time
}

const ALLOWED_EXTENSIONS = new Set([
  ".zip",
  ".rar",
  ".7z",
  ".pdf",
  ".fig",
  ".sketch",
  ".psd",
  ".ai",
  ".xd",
  ".svg",
  ".pptx",
  ".key",
  ".docx",
  ".epub",
  ".mp4",
  ".json",
]);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    if (!fs.existsSync(PRIVATE_UPLOADS_DIR)) {
      fs.mkdirSync(PRIVATE_UPLOADS_DIR, { recursive: true });
    }
    cb(null, PRIVATE_UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeBase = path
      .basename(file.originalname, ext)
      .replace(/[^a-zA-Z0-9_-]/g, "_")
      .slice(0, 40);
    const uniqueKey = `asset_${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${safeBase}${ext}`;
    cb(null, uniqueKey);
  },
});

export const uploadDigitalAsset = multer({
  storage,
  limits: {
    fileSize: 50 * 1024 * 1024, // 50 MB max
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      return cb(
        new AppError(
          `Unsupported file type (${ext}). Allowed: ${Array.from(ALLOWED_EXTENSIONS).join(", ")}`,
          400
        )
      );
    }
    cb(null, true);
  },
});
