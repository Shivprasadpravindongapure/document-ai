import { describe, expect, it } from "vitest";
import { batchUploadUrlSchema } from "./documents.schema.js";
import { SUPPORTED_FORMATS, getFormatSpec, validateMagicBytes } from "./formats.js";

describe("Document formats and batch upload limits", () => {
  it("supports at least 25 distinct document formats", () => {
    expect(Object.keys(SUPPORTED_FORMATS).length).toBeGreaterThanOrEqual(25);
    expect(getFormatSpec("paper.pdf")?.signature).toBe("pdf");
    expect(getFormatSpec("thesis.tex")?.signature).toBe("text");
    expect(getFormatSpec("README.md")?.signature).toBe("text");
    expect(getFormatSpec("report.docx")?.signature).toBe("zip_office");
    expect(getFormatSpec("malware.exe")).toBeNull();
  });

  it("validates magic bytes accurately", () => {
    expect(validateMagicBytes(Buffer.from("%PDF-1.7\n"), "pdf")).toBe(true);
    expect(validateMagicBytes(Buffer.from("MZ\x90\x00"), "pdf")).toBe(false);
    expect(validateMagicBytes(Buffer.from([0x50, 0x4b, 0x03, 0x04]), "zip_office")).toBe(true);
    expect(validateMagicBytes(Buffer.from("{\\rtf1\\ansi"), "rtf")).toBe(true);
    expect(validateMagicBytes(Buffer.from("\\documentclass{article}"), "text")).toBe(true);
    expect(validateMagicBytes(Buffer.from("hello\x00world"), "text")).toBe(false);
  });

  it("allows up to 100MB per file and 20 files per batch", () => {
    const workspaceId = "11111111-1111-4111-8111-111111111111";
    const files20 = Array.from({ length: 20 }, (_, i) => ({
      filename: `doc-${i + 1}.pdf`,
      mimeType: "application/pdf",
      fileSize: 100 * 1024 * 1024, // exactly 100 MB
    }));

    const ok = batchUploadUrlSchema.safeParse({ workspaceId, files: files20 });
    expect(ok.success).toBe(true);

    const tooBig = batchUploadUrlSchema.safeParse({
      workspaceId,
      files: [{ filename: "huge.pdf", mimeType: "application/pdf", fileSize: 100 * 1024 * 1024 + 1 }],
    });
    expect(tooBig.success).toBe(false);

    const files21 = [
      ...files20,
      { filename: "doc-21.pdf", mimeType: "application/pdf", fileSize: 1024 },
    ];
    const tooMany = batchUploadUrlSchema.safeParse({ workspaceId, files: files21 });
    expect(tooMany.success).toBe(false);
  });
});
