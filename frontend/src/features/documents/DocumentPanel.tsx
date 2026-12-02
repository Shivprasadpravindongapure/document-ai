import { useEffect, useRef, useState, type DragEvent } from "react";
import { FileText, RefreshCw, Trash2, Upload } from "lucide-react";
import { api, type UploadFileProgress } from "../../services/api";
import type { DocumentItem } from "../../types/api";

const ACCEPTED_EXTENSIONS =
  ".pdf,.docx,.odt,.rtf,.pptx,.xlsx,.csv,.tsv,.txt,.md,.mdx,.tex,.bib,.rst,.adoc,.html,.htm,.xml,.epub,.json,.jsonl,.yaml,.yml,.toml,.log";
const MAX_BATCH = 20;
const MAX_SIZE_BYTES = 100 * 1024 * 1024;

interface DocumentPanelProps {
  workspaceId: string;
  canEdit?: boolean;
  selectedDocIds?: string[];
  onToggleSelect?: (docId: string) => void;
  onClearSelection?: () => void;
}

export function DocumentPanel({
  workspaceId,
  canEdit = true,
  selectedDocIds = [],
  onToggleSelect,
  onClearSelection,
}: DocumentPanelProps) {
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [activeUploads, setActiveUploads] = useState<Record<string, UploadFileProgress>>({});
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function refresh() {
    try {
      const res = await api.listDocuments(workspaceId);
      setDocuments(res.documents);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load documents");
    }
  }

  useEffect(() => {
    refresh();
  }, [workspaceId]);

  useEffect(() => {
    const active = documents.some((d) => d.status === "queued" || d.status === "processing");
    if (!active) return;
    const timer = setInterval(refresh, 1000);
    return () => clearInterval(timer);
  }, [documents, workspaceId]);

  async function processFiles(files: File[]) {
    if (files.length === 0) return;
    setError(null);

    if (files.length > MAX_BATCH) {
      setError(`Batch limit exceeded: select up to ${MAX_BATCH} files at once.`);
      return;
    }

    const oversized = files.find((f) => f.size > MAX_SIZE_BYTES);
    if (oversized) {
      setError(`"${oversized.name}" exceeds the 100 MB per-file limit.`);
      return;
    }

    if (fileInputRef.current) fileInputRef.current.value = "";
    try {
      await api.uploadBatch(workspaceId, files, (prog) => {
        setActiveUploads((prev) => {
          const next = { ...prev };
          if (prog.status === "done") {
            delete next[prog.documentId];
            refresh();
          } else {
            next[prog.documentId] = prog;
          }
          return next;
        });
      });
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    }
  }

  function handleDrop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setDragActive(false);
    processFiles(Array.from(e.dataTransfer.files));
  }

  async function handleRetry(id: string) {
    try {
      await api.retryDocument(id);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Retry failed");
    }
  }

  async function handleDelete(id: string) {
    try {
      await api.deleteDocument(id);
      setDocuments((prev) => prev.filter((d) => d.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed");
    }
  }

  return (
    <div className="flex h-full flex-col border-r border-stone-200 bg-white">
      <div className="border-b border-stone-200 p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-stone-500">
            Sources
          </h2>
          <div className="flex items-center gap-2">
            {onClearSelection && selectedDocIds.length > 0 && (
              <button
                type="button"
                onClick={onClearSelection}
                className="text-[11px] font-medium text-stone-600 underline hover:text-stone-900"
              >
                Clear ({selectedDocIds.length})
              </button>
            )}
            <span className="text-xs font-medium text-stone-600">{documents.length} files</span>
          </div>
        </div>

        {canEdit && (
          <label
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
            className={`mt-3 flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed p-4 text-center transition ${
              dragActive
                ? "border-stone-900 bg-stone-100"
                : "border-stone-300 bg-stone-50 hover:border-stone-400"
            }`}
          >
            <Upload className="h-4 w-4 text-stone-600" />
            <span className="mt-1.5 text-xs font-medium text-stone-800">
              {Object.keys(activeUploads).length > 0
                ? `Uploading ${Object.keys(activeUploads).length} file(s) — drop more anytime`
                : "Drop files or click to upload"}
            </span>
            <span className="mt-0.5 text-[11px] text-stone-500">
              Up to 20 files at once • 100 MB max/file • 25 formats
            </span>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={ACCEPTED_EXTENSIONS}
              onChange={(e) => processFiles(Array.from(e.target.files ?? []))}
              className="hidden"
            />
          </label>
        )}

        {Object.values(activeUploads).length > 0 && (
          <div className="mt-2.5 space-y-2">
            {Object.values(activeUploads).map((u) => {
              const speedLabel =
                u.speedBps >= 1024 * 1024
                  ? `${(u.speedBps / (1024 * 1024)).toFixed(1)} MB/s`
                  : u.speedBps > 0
                    ? `${Math.round(u.speedBps / 1024)} KB/s`
                    : "";
              return (
                <div
                  key={u.documentId}
                  className="rounded-md border border-stone-200 bg-stone-50 px-2.5 py-2 text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-stone-800">{u.filename}</span>
                    <span className="shrink-0 text-stone-600">
                      {u.status === "verifying"
                        ? "Verifying..."
                        : u.status === "error"
                          ? "Failed"
                          : `${u.percent}%${speedLabel ? ` • ${speedLabel}` : ""}`}
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-stone-200">
                    <div
                      className={`h-full transition-all duration-150 ${
                        u.status === "error" ? "bg-red-500" : "bg-stone-900"
                      }`}
                      style={{ width: `${u.percent}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {error && (
          <div className="mt-2.5 rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs text-red-700">
            {error}
          </div>
        )}
      </div>

      <div className="flex-1 divide-y divide-stone-100 overflow-y-auto">
        {documents.length === 0 ? (
          <div className="px-4 py-12 text-center text-xs text-stone-400">
            No documents in this workspace yet.
          </div>
        ) : (
          documents.map((doc) => (
            <div key={doc.id} className="px-4 py-3 transition hover:bg-stone-50">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-start gap-2.5">
                  {onToggleSelect && doc.status === "indexed" ? (
                    <input
                      type="checkbox"
                      checked={selectedDocIds.includes(doc.id)}
                      onChange={() => onToggleSelect(doc.id)}
                      className="mt-1 h-3.5 w-3.5 rounded border-stone-300 text-stone-900 focus:ring-stone-900"
                      title="Include this document in scoped search"
                    />
                  ) : (
                    <FileText className="mt-0.5 h-4 w-4 shrink-0 text-stone-400" />
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-stone-900" title={doc.filename}>
                      {doc.filename}
                    </p>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-stone-500">
                      <span className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[10px] uppercase text-stone-700">
                        {doc.file_extension.replace(".", "")}
                      </span>
                      <span>{(doc.file_size / (1024 * 1024)).toFixed(2)} MB</span>
                      {doc.page_count ? <span>• {doc.page_count} pp.</span> : null}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1">
                  {doc.status === "failed" && (
                    <button
                      onClick={() => handleRetry(doc.id)}
                      title="Retry ingestion"
                      className="rounded p-1 text-stone-500 hover:bg-stone-200 hover:text-stone-900"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    onClick={() => handleDelete(doc.id)}
                    title="Delete document"
                    className="rounded p-1 text-stone-400 hover:bg-stone-200 hover:text-red-700"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="mt-2 flex items-center justify-between text-[11px]">
                <span
                  className={`inline-flex items-center gap-1 font-medium ${
                    doc.status === "indexed"
                      ? "text-emerald-700"
                      : doc.status === "failed"
                        ? "text-red-700"
                        : "text-amber-700"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      doc.status === "indexed"
                        ? "bg-emerald-600"
                        : doc.status === "failed"
                          ? "bg-red-600"
                          : "bg-amber-500"
                    }`}
                  />
                  {doc.status === "indexed"
                    ? "Ready"
                    : doc.status === "failed"
                      ? "Failed"
                      : `${doc.status} (${doc.progress_percent}%)`}
                </span>
              </div>

              {(doc.status === "queued" || doc.status === "processing") && (
                <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-stone-200">
                  <div
                    className="h-full bg-stone-800 transition-all duration-300"
                    style={{ width: `${doc.progress_percent}%` }}
                  />
                </div>
              )}

              {doc.error_message && (
                <p className="mt-1 text-[11px] text-red-600">{doc.error_message}</p>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
