import { ArrowRight, Bot, Code2, FileSearch, Lock, ShieldCheck } from "lucide-react";

interface LandingPageProps {
  onSignIn: () => void;
  onSignUp: () => void;
}

export function LandingPage({ onSignIn, onSignUp }: LandingPageProps) {
  return (
    <div className="min-h-screen bg-stone-50 text-stone-900">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-stone-900 text-white">
              <FileSearch className="h-4 w-4" />
            </div>
            <span className="text-sm font-semibold tracking-tight text-stone-900">DocuMind AI</span>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={onSignIn}
              className="rounded-md border border-stone-300 bg-white px-3.5 py-1.5 text-xs font-medium text-stone-800 transition hover:bg-stone-100"
            >
              Sign In
            </button>
            <button
              onClick={onSignUp}
              className="rounded-md bg-stone-900 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-stone-800"
            >
              Sign Up
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-16">
        <div className="max-w-3xl">
          <p className="text-xs font-semibold uppercase tracking-wider text-stone-500">
            Dual-Workspace Document Intelligence Platform
          </p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-stone-900 sm:text-4xl">
            Understand your documents deeply. Deploy custom knowledge agents anywhere.
          </h1>
          <p className="mt-4 text-sm leading-relaxed text-stone-600">
            DocuMind AI combines a private Document Research &amp; Audit Workbench with an isolated
            AI Agent Studio—backed by hybrid semantic and full-text search, OCR, page-level
            citations, and strict per-user tenant isolation.
          </p>

          <div className="mt-7 flex flex-wrap items-center gap-3">
            <button
              onClick={onSignUp}
              className="inline-flex items-center gap-2 rounded-lg bg-stone-900 px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-stone-800"
            >
              Get Started Free <ArrowRight className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={onSignIn}
              className="rounded-lg border border-stone-300 bg-white px-5 py-2.5 text-xs font-semibold text-stone-800 transition hover:bg-stone-100"
            >
              Sign In to Workspace
            </button>
          </div>
        </div>

        <div className="mt-14 grid gap-6 md:grid-cols-2">
          <div className="rounded-xl border border-stone-200 bg-white p-6 shadow-sm">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-stone-900 text-white">
              <FileSearch className="h-4 w-4" />
            </div>
            <h2 className="mt-4 text-base font-semibold text-stone-900">
              1. Document Workspace
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-stone-600">
              Upload up to 20 files simultaneously (100 MB max per file) across 25 formats including
              PDF (with OCR), DOCX, LaTeX, Markdown, PPTX, XLSX, and EPUB.
            </p>
            <ul className="mt-4 space-y-1.5 text-xs text-stone-600">
              <li className="flex items-center gap-2">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />
                Claim verification, contradiction detection &amp; audit reports
              </li>
              <li className="flex items-center gap-2">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />
                Hybrid pgvector + full-text search with exact page citations
              </li>
              <li className="flex items-center gap-2">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />
                Private by default—never exposed publicly
              </li>
            </ul>
          </div>

          <div className="rounded-xl border border-stone-200 bg-white p-6 shadow-sm">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-stone-800 text-white">
              <Bot className="h-4 w-4" />
            </div>
            <h2 className="mt-4 text-base font-semibold text-stone-900">
              2. AI Agent Workspace
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-stone-600">
              Create multiple custom-branded AI assistants for your portfolio, resume, product docs,
              or support portal—each with an isolated knowledge base and unique Agent ID.
            </p>
            <ul className="mt-4 space-y-1.5 text-xs text-stone-600">
              <li className="flex items-center gap-2">
                <Code2 className="h-3.5 w-3.5 text-stone-700" />
                Embed via &lt;script&gt; widget, &lt;iframe&gt;, REST API, or public URL
              </li>
              <li className="flex items-center gap-2">
                <Code2 className="h-3.5 w-3.5 text-stone-700" />
                Free WhatsApp / webhook integration &amp; usage analytics
              </li>
              <li className="flex items-center gap-2">
                <Lock className="h-3.5 w-3.5 text-stone-700" />
                Explicit opt-in linking from Document Workspace
              </li>
            </ul>
          </div>
        </div>
      </main>

      <footer className="border-t border-stone-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-2 px-6 py-6 text-xs text-stone-500 sm:flex-row sm:items-center">
          <div>
            <span className="font-semibold text-stone-800">DocuMind AI</span> — Built &amp;
            architected by <span className="font-semibold text-stone-900">Shivprasad</span>
          </div>
          <div>Multi-Tenant RAG • PostgreSQL + pgvector • Groq • FastEmbed</div>
        </div>
      </footer>
    </div>
  );
}
