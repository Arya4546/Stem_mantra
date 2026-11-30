import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { env } from '../../config/env';
import { uploadLimiter } from '../../config/rate-limit';
import { asyncHandler } from '../../shared/utils/async-handler';
import { sendSuccess } from '../../shared/utils/response';
import { AppError, HttpStatus } from '../../shared/errors/app-error';
import { UPLOAD_PURPOSES, type UploadPurpose } from '../../shared/utils/image-processor';
import { customGuard } from '../../shared/middleware/auth';
import { can } from '../../shared/permissions/request';
import type { Permission } from '../../shared/permissions/catalogue';
import { createUploadedAsset } from '../media/media.service';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024, files: 1, fields: 5, parts: 8 },
  fileFilter: (_req, file, cb) => {
    // Cheap early rejection; the real check is done on the decoded bytes by sharp.
    if (!file.mimetype.startsWith('image/')) {
      cb(new AppError('Only image files can be uploaded.', HttpStatus.UNSUPPORTED_MEDIA_TYPE));
      return;
    }
    cb(null, true);
  },
});

const bodySchema = z.object({ purpose: z.enum(UPLOAD_PURPOSES).default('gallery') });

/** Uploading an image is part of creating/editing the thing it belongs to. */
const UPLOAD_PERMISSIONS: Record<UploadPurpose, Permission[]> = {
  gallery: ['gallery.create', 'gallery.update'],
  'client-logo': ['clients.create', 'clients.update'],
  testimonial: ['testimonials.create', 'testimonials.update'],
  'blog-cover': ['blog.create', 'blog.update'],
  'blog-inline': ['blog.create', 'blog.update'],
};
const mayUpload = (req: Request, purpose: UploadPurpose) => UPLOAD_PERMISSIONS[purpose].some((p) => can(req, p));

const router = Router();

router.post(
  '/',
  uploadLimiter,
  // Cheap check before the file is read: may this user upload anything at all?
  customGuard('upload', (req) => UPLOAD_PURPOSES.some((p) => mayUpload(req, p))),
  upload.single('file'),
  asyncHandler(async (req: Request, res: Response) => {
    if (!req.file) throw AppError.badRequest('Choose an image to upload.');
    const parsed = bodySchema.safeParse(req.body ?? {});
    if (!parsed.success) throw AppError.badRequest('Invalid upload purpose.');
    if (!mayUpload(req, parsed.data.purpose)) throw AppError.forbidden();

    const asset = await createUploadedAsset({
      buffer: req.file.buffer,
      originalName: req.file.originalname,
      purpose: parsed.data.purpose,
      userId: req.user!.id,
    });
    sendSuccess(res, asset, 'Image uploaded', HttpStatus.CREATED);
  }),
);

export { router as uploadRoutes };
