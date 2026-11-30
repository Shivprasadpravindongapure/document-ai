import { z } from "zod";
import { env } from "../../config/env.js";

export const uploadItemSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  mimeType: z.string().trim().min(1).max(128).default("application/octet-stream"),
  fileSize: z
    .number()
    .int()
    .positive()
    .max(env.MAX_FILE_SIZE_BYTES, `File size cannot exceed ${env.MAX_FILE_SIZE_BYTES} bytes (100 MB)`),
});

export const batchUploadUrlSchema = z.object({
  workspaceId: z.string().uuid(),
  files: z
    .array(uploadItemSchema)
    .min(1, "At least 1 file is required")
    .max(env.MAX_BATCH_FILES, `A batch can contain at most ${env.MAX_BATCH_FILES} files`),
});

export const batchCompleteUploadSchema = z.object({
  workspaceId: z.string().uuid(),
  documentIds: z
    .array(z.string().uuid())
    .min(1, "At least 1 documentId is required")
    .max(env.MAX_BATCH_FILES, `A batch can contain at most ${env.MAX_BATCH_FILES} documents`),
});
