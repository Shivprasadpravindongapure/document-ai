import { ArrowRight, Bot, FileSearch, ShieldCheck, Webhook } from "lucide-react";

interface HomeHubProps {
  userName: string;
  onSelectMode: (mode: "document" | "agent") => void;
}

export function HomeHub({ userName, onSelectMode }: HomeHubProps) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center bg-stone-50 px-6 py-12">
      <div className="w-full max-w-4xl">
        <p className="text-xs font-semibold uppercase tracking-wider text-stone-500">
          DocuMind Workspace Hub
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-stone-900">
          Welcome back, {userName}
        </h1>
        <p className="mt-1 text-sm text-stone-600">
          Choose your workspace mode. Both workspaces support up to 100 MB per file, 20-document
          batches, and 25 file formats with isolated storage.
        </p>

        <div className="mt-8 grid gap-5 md:grid-cols-2">
          <button
            onClick={() => onSelectMode("document")}
            className="group flex flex-col justify-between rounded-xl border border-stone-200 bg-white p-6 text-left shadow-sm transition hover:border-stone-900"
          >
            <div>
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-stone-900 text-white">
                <FileSearch className="h-5 w-5" />
              </div>
              <h2 className="mt-4 text-base font-semibold text-stone-900">
                Document Research & Audit
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-stone-600">
                Upload PDFs, Word, LaTeX, Markdown, spreadsheets, and technical docs. Run deep
                agentic search, fact-check claims (Valid / Contradicted / Unsupported), and inspect
                page-level citations.
              </p>
              <div className="mt-4 flex flex-wrap gap-2 text-[11px] text-stone-500">
                <span className="inline-flex items-center gap-1 rounded bg-stone-100 px-2 py-0.5">
                  <ShieldCheck className="h-3 w-3 text-emerald-700" /> Audit & Fact-Check
                </span>
                <span className="rounded bg-stone-100 px-2 py-0.5">Page Citations</span>
                <span className="rounded bg-stone-100 px-2 py-0.5">25 Formats</span>
              </div>
            </div>

            <div className="mt-6 inline-flex items-center gap-1.5 text-xs font-semibold text-stone-900">
              Open Document Workbench{" "}
              <ArrowRight className="h-3.5 w-3.5 transition group-hover:translate-x-0.5" />
            </div>
          </button>

          <button
            onClick={() => onSelectMode("agent")}
            className="group flex flex-col justify-between rounded-xl border border-stone-200 bg-white p-6 text-left shadow-sm transition hover:border-stone-900"
          >
            <div>
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-stone-800 text-white">
                <Bot className="h-5 w-5" />
              </div>
              <h2 className="mt-4 text-base font-semibold text-stone-900">
                Agent Studio & Website Embed
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-stone-600">
                Build custom named chatbots for your portfolio, support site, or project. Customize
                colors and alignment, upload knowledge docs, copy an{" "}
                <code className="font-mono">index.html</code> embed tag, or connect WhatsApp free.
              </p>
              <div className="mt-4 flex flex-wrap gap-2 text-[11px] text-stone-500">
                <span className="rounded bg-stone-100 px-2 py-0.5">&lt;script&gt; Embed</span>
                <span className="rounded bg-stone-100 px-2 py-0.5">Shareable Link</span>
                <span className="inline-flex items-center gap-1 rounded bg-stone-100 px-2 py-0.5">
                  <Webhook className="h-3 w-3 text-stone-700" /> WhatsApp Webhook
                </span>
              </div>
            </div>

            <div className="mt-6 inline-flex items-center gap-1.5 text-xs font-semibold text-stone-900">
              Open Agent Studio{" "}
              <ArrowRight className="h-3.5 w-3.5 transition group-hover:translate-x-0.5" />
            </div>
          </button>
        </div>
      </div>
    </div>
  );
}
