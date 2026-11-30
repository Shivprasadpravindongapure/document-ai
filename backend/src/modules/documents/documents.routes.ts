import crypto from "node:crypto";
import path from "node:path";
import { Router, type Request, type Response } from "express";
import { pool, query } from "../../config/db.js";
import {
  createPresignedDownloadUrl,
  createPresignedUploadUrl,
  deleteStorageObject,
  headStorageObject,
  readStorageHeaderBytes,
} from "../../config/storage.js";
import { env } from "../../config/env.js";
import { requireAuth } from "../../middleware/auth.js";
import { AppError } from "../../middleware/errorHandler.js";
import { assertWorkspaceAccess } from "../../middleware/workspace.js";
import { batchCompleteUploadSchema, batchUploadUrlSchema } from "./documents.schema.js";
import { getFormatSpec, validateMagicBytes } from "./formats.js";

export const documentsRouter = Router();
documentsRouter.use(requireAuth);

/**
 * POST /documents/upload-url
 * Accepts 1 to 20 files (up to 100 MB each), validates formats, creates pending_upload rows,
 * and returns presigned PUT URLs for direct browser-to-storage upload.
 */
documentsRouter.post("/documents/upload-url", async (req: Request, res: Response, next) => {
  try {
    const body = batchUploadUrlSchema.parse(req.body);
    await assertWorkspaceAccess(body.workspaceId, req.user!.id, ["owner", "admin", "member"]);

    const validatedFiles = body.files.map((file) => {
      const spec = getFormatSpec(file.filename);
      if (!spec) {
        throw new AppError(
          400,
          "UNSUPPORTED_FORMAT",
          `Unsupported file format for "${file.filename}".`,
        );
      }
      return { ...file, spec };
    });

    const client = await pool.connect();
    const uploads: Array<{
      documentId: string;
      filename: string;
      storageKey: string;
      uploadUrl: string;
      mimeType: string;
    }> = [];

    try {
      await client.query("BEGIN");

      for (const item of validatedFiles) {
        const docId = crypto.randomUUID();
        const safeBase = path.basename(item.filename).replace(/[^a-zA-Z0-9._-]/g, "_");
        const storageKey = `workspaces/${body.workspaceId}/documents/${docId}/${safeBase}`;

        await client.query(
          `INSERT INTO documents (
            id, workspace_id, uploaded_by, filename, storage_key,
            mime_type, file_extension, file_size, status
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending_upload')`,
          [
            docId,
            body.workspaceId,
            req.user!.id,
            item.filename,
            storageKey,
            item.mimeType,
            item.spec.extension,
            item.fileSize,
          ],
        );

        const uploadUrl = await createPresignedUploadUrl(storageKey, item.mimeType, 900);
        uploads.push({
          documentId: docId,
          filename: item.filename,
          storageKey,
          uploadUrl,
          mimeType: item.mimeType,
        });
      }

      await client.query("COMMIT");
      res.status(201).json({ uploads });
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
});

/**
 * POST /documents/complete-upload
 * Verifies uploaded objects exist in storage, checks actual size <= 100MB and magic bytes,
 * and enqueues processing_jobs for the Python worker.
 */
documentsRouter.post("/documents/complete-upload", async (req: Request, res: Response, next) => {
  try {
    const body = batchCompleteUploadSchema.parse(req.body);
    await assertWorkspaceAccess(body.workspaceId, req.user!.id, ["owner", "admin", "member"]);

    const docsRes = await query<{
      id: string;
      filename: string;
      storage_key: string;
      file_extension: string;
      status: string;
    }>(
      `SELECT id, filename, storage_key, file_extension, status
       FROM documents
       WHERE workspace_id = $1 AND id = ANY($2::uuid[])`,
      [body.workspaceId, body.documentIds],
    );

    if (docsRes.rows.length !== body.documentIds.length) {
      throw new AppError(404, "DOCUMENT_NOT_FOUND", "One or more documents were not found in this workspace");
    }

    const queued: Array<{ documentId: string; jobId: string; status: string }> = [];
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      for (const doc of docsRes.rows) {
        if (doc.status !== "pending_upload") {
          continue;
        }

        const head = await headStorageObject(doc.storage_key);
        if (head.contentLength <= 0 || head.contentLength > env.MAX_FILE_SIZE_BYTES) {
          throw new AppError(
            400,
            "INVALID_UPLOAD_SIZE",
            `Uploaded file "${doc.filename}" has invalid size (${head.contentLength} bytes)`,
          );
        }

        const spec = getFormatSpec(doc.filename);
        if (!spec) {
          throw new AppError(400, "UNSUPPORTED_FORMAT", `Unsupported format for "${doc.filename}"`);
        }

        const headerBytes = await readStorageHeaderBytes(doc.storage_key, 512);
        if (!validateMagicBytes(headerBytes, spec.signature)) {
          await deleteStorageObject(doc.storage_key).catch(() => undefined);
          await client.query(
            `UPDATE documents SET status = 'failed', error_message = $1, updated_at = NOW() WHERE id = $2`,
            ["File signature does not match declared file extension", doc.id],
          );
          throw new AppError(
            400,
            "INVALID_FILE_SIGNATURE",
            `File "${doc.filename}" failed signature verification`,
          );
        }

        await client.query(
          `UPDATE documents
           SET status = 'queued', file_size = $1, updated_at = NOW()
           WHERE id = $2`,
          [head.contentLength, doc.id],
        );

        const jobRes = await client.query<{ id: string }>(
          `INSERT INTO processing_jobs (document_id, status, progress_percent)
           VALUES ($1, 'queued', 0)
           RETURNING id`,
          [doc.id],
        );

        queued.push({
          documentId: doc.id,
          jobId: jobRes.rows[0].id,
          status: "queued",
        });
      }

      await client.query("COMMIT");
      res.status(200).json({ queued });
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
});

/**
 * GET /documents?workspaceId=...
 */
documentsRouter.get("/documents", async (req: Request, res: Response, next) => {
  try {
    const workspaceId = String(req.query.workspaceId || "");
    if (!workspaceId) {
      throw new AppError(400, "MISSING_WORKSPACE_ID", "workspaceId query parameter is required");
    }
    await assertWorkspaceAccess(workspaceId, req.user!.id);

    const result = await query(
      `SELECT d.id, d.workspace_id, d.filename, d.mime_type, d.file_extension,
              d.file_size, d.status, d.page_count, d.error_message,
              d.created_at, d.updated_at,
              COALESCE(j.progress_percent, 0) AS progress_percent
       FROM documents d
       LEFT JOIN LATERAL (
         SELECT progress_percent
         FROM processing_jobs
         WHERE document_id = d.id
         ORDER BY created_at DESC
         LIMIT 1
       ) j ON TRUE
       WHERE d.workspace_id = $1
       ORDER BY d.created_at DESC`,
      [workspaceId],
    );

    res.json({ documents: result.rows });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /documents/:id
 */
documentsRouter.get("/documents/:id", async (req: Request, res: Response, next) => {
  try {
    const docRes = await query<{
      id: string;
      workspace_id: string;
      filename: string;
      storage_key: string;
      mime_type: string;
      file_extension: string;
      file_size: string;
      status: string;
      page_count: number | null;
      error_message: string | null;
      created_at: string;
    }>(
      `SELECT id, workspace_id, filename, storage_key, mime_type, file_extension,
              file_size, status, page_count, error_message, created_at
       FROM documents WHERE id = $1`,
      [req.params.id],
    );

    if (docRes.rows.length === 0) {
      throw new AppError(404, "DOCUMENT_NOT_FOUND", "Document not found");
    }

    const doc = docRes.rows[0];
    await assertWorkspaceAccess(doc.workspace_id, req.user!.id);

    const downloadUrl = await createPresignedDownloadUrl(doc.storage_key, 300);
    res.json({
      document: {
        ...doc,
        storage_key: undefined,
        downloadUrl,
      },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /documents/:id/status
 */
documentsRouter.get("/documents/:id/status", async (req: Request, res: Response, next) => {
  try {
    const docRes = await query<{
      id: string;
      workspace_id: string;
      status: string;
      page_count: number | null;
      error_message: string | null;
      progress_percent: number;
      attempts: number;
    }>(
      `SELECT d.id, d.workspace_id, d.status, d.page_count, d.error_message,
              COALESCE(j.progress_percent, 0) AS progress_percent,
              COALESCE(j.attempts, 0) AS attempts
       FROM documents d
       LEFT JOIN LATERAL (
         SELECT progress_percent, attempts
         FROM processing_jobs
         WHERE document_id = d.id
         ORDER BY created_at DESC
         LIMIT 1
       ) j ON TRUE
       WHERE d.id = $1`,
      [req.params.id],
    );

    if (docRes.rows.length === 0) {
      throw new AppError(404, "DOCUMENT_NOT_FOUND", "Document not found");
    }

    const doc = docRes.rows[0];
    await assertWorkspaceAccess(doc.workspace_id, req.user!.id);

    res.json({ status: doc });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /documents/:id/retry
 */
documentsRouter.post("/documents/:id/retry", async (req: Request, res: Response, next) => {
  try {
    const docRes = await query<{ id: string; workspace_id: string; status: string }>(
      `SELECT id, workspace_id, status FROM documents WHERE id = $1`,
      [req.params.id],
    );

    if (docRes.rows.length === 0) {
      throw new AppError(404, "DOCUMENT_NOT_FOUND", "Document not found");
    }
    const doc = docRes.rows[0];
    await assertWorkspaceAccess(doc.workspace_id, req.user!.id, ["owner", "admin", "member"]);

    if (doc.status !== "failed") {
      throw new AppError(409, "RETRY_NOT_ALLOWED", "Only failed documents can be retried");
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `UPDATE documents SET status = 'queued', error_message = NULL, updated_at = NOW() WHERE id = $1`,
        [doc.id],
      );
      const jobRes = await client.query<{ id: string }>(
        `INSERT INTO processing_jobs (document_id, status, progress_percent)
         VALUES ($1, 'queued', 0) RETURNING id`,
        [doc.id],
      );
      await client.query("COMMIT");
      res.json({ documentId: doc.id, jobId: jobRes.rows[0].id, status: "queued" });
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
});

/**
 * DELETE /documents/:id
 */
documentsRouter.delete("/documents/:id", async (req: Request, res: Response, next) => {
  try {
    const docRes = await query<{ id: string; workspace_id: string; storage_key: string }>(
      `SELECT id, workspace_id, storage_key FROM documents WHERE id = $1`,
      [req.params.id],
    );
    if (docRes.rows.length === 0) {
      throw new AppError(404, "DOCUMENT_NOT_FOUND", "Document not found");
    }
    const doc = docRes.rows[0];
    await assertWorkspaceAccess(doc.workspace_id, req.user!.id, ["owner", "admin", "member"]);

    await deleteStorageObject(doc.storage_key).catch((err) => {
      console.warn(`Failed to delete object ${doc.storage_key} from storage:`, err);
    });

    await query(`DELETE FROM documents WHERE id = $1`, [doc.id]);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});
