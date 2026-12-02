# DocuMind AI — Dual-Workspace Document Intelligence & Agent Platform

**Developed by Shivprasad**

DocuMind AI is a multi-tenant, RAG-powered platform with **two independent user workspaces** plus an **Admin Monitor** sharing a single extraction, vector-indexing, and LLM orchestration engine:

1. **Document Workspace (Private Research & Audit):** Upload personal or team documents (up to **20 files per batch**, **100 MB per file**, **25 formats**), track live upload progress & speed, run hybrid semantic + full-text search, ask questions in **Research Agent Mode**, verify claims in **Audit / Fact-Check Mode** (`VALID` / `PARTIALLY SUPPORTED` / `CONTRADICTED` / `NOT FOUND`), and inspect page-level citations.
2. **AI Agent Workspace (Agent Studio, Train & Deploy):** Create multiple custom-branded AI assistants with isolated knowledge bases, train with **Q&A Pairs, Profile/Bio, Text/Rules** or document uploads, test live in the **Playground**, and deploy via **Public URL** (`/agent/:id`), **`<iframe>` Embed** (`/embed/:id`), **Compact Icon-Only Floating Widget** (`widget.js`), **REST API** (`x-agent-api-key`), or **WhatsApp Webhook**.
3. **Admin Monitor View:** Sign in with admin credentials (`ADMIN_EMAIL` / `ADMIN_PASSWORD`) to monitor active users, per-user Document & Agent workspaces, incoming document pipelines, and live platform event logs.

---

## Live Deployment

| Service | Host | URL |
| :--- | :--- | :--- |
| **Frontend (React + Vite)** | Vercel | https://doc-ai-shiv.vercel.app |
| **Backend API (Express + TS)** | Render | https://documind-backend-otn5.onrender.com |
| **AI Service & Worker (FastAPI)** | Hugging Face Spaces | https://prasaddddon-documind-ai-service.hf.space |
| **Database & Vector Store** | Supabase | PostgreSQL 16 + `pgvector` (HNSW + GIN) |
| **Object Storage** | Backblaze B2 | S3-Compatible Private Bucket (`100 MB`/file) |

---

## Preview

![DocuMind AI Document Workspace](./docs/assets/documind-workbench.jpg)

---

## Architecture & Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend** | React 19, Vite, TypeScript, Tailwind CSS, `react-markdown` + `remark-gfm` |
| **Public API & Auth** | Node.js, Express, TypeScript, Zod, JWT, `bcryptjs`, AWS S3 SDK |
| **AI Service & Worker** | Python 3.13, FastAPI, Uvicorn, Groq (`openai/gpt-oss-120b`), `fastembed` (`BAAI/bge-base-en-v1.5`, 768-dim ONNX) |
| **Database & Search** | PostgreSQL 16 + `pgvector` (HNSW cosine) + `tsvector` (GIN) + Reciprocal Rank Fusion (RRF) |
| **Object Storage** | MinIO (local S3) / Backblaze B2 / Cloudflare R2 / Supabase Storage |

```text
Browser (React) ──▶ Express API (:4000) ──▶ PostgreSQL + pgvector (:5432)
     │                    │                        ▲
     ▼ (presigned PUT)    ▼ (internal token)       │ (batch chunks + vectors)
MinIO / R2 (:9000) ◀── Python Worker ───────▶ FastAPI AI Service (:8000) ──▶ Groq LLM
```

---

## Supported Document Formats (25 Formats)

- **Documents & Markup:** `.pdf` (PyMuPDF + Tesseract OCR fallback), `.docx`, `.odt`, `.rtf`, `.txt`, `.md`, `.mdx`, `.tex`, `.bib`, `.rst`, `.adoc`
- **Presentations & Spreadsheets:** `.pptx`, `.xlsx`, `.csv`, `.tsv`
- **Web & E-books:** `.html`, `.htm`, `.xml`, `.epub`
- **Structured Data & Logs:** `.json`, `.jsonl`, `.yaml`, `.yml`, `.toml`, `.log`

---

## Repository Structure

```text
├── database/migrations/   # SQL schema migrations (001, 002, 003)
├── backend/               # Express + TypeScript API, RBAC, S3 presigned uploads, Agent Studio & public routes
├── ai-service/            # FastAPI RAG service, Groq Agent Mode, FastEmbed, streaming ingestion worker
├── frontend/              # React + Vite Landing Page, Auth, Workspace Hub, Document & Agent Workspaces
├── docker-compose.yml     # Local PostgreSQL (pgvector) + MinIO
├── .env.example           # Environment template (no secrets)
└── PROJECT_TRACKER.md     # Phase-by-phase implementation tracker
```

---

## Local Development Setup

### Prerequisites
- Docker Desktop
- Node.js 20+
- Python 3.11+
- A **Groq API Key** (`GROQ_API_KEY`)

### 1. Configure Environment
```bash
cp .env.example .env
# Add your GROQ_API_KEY in .env
```

### 2. Start Infrastructure (PostgreSQL + pgvector + MinIO)
```bash
docker compose up -d
```
Migrations in `database/migrations/` initialize automatically on first boot. To apply new migrations manually:
```powershell
Get-Content database/migrations/003_agent_kb_and_analytics.sql | docker compose exec -T postgres psql -U documind -d documind
```

### 3. Start Services (4 Terminals)

**Terminal 1 — Python AI Service (`:8000`):**
```powershell
cd ai-service
python -m venv .venv
.\.venv\Scripts\pip.exe install -r requirements.txt
.\.venv\Scripts\uvicorn.exe app.main:app --reload --port 8000
```

**Terminal 2 — Python Ingestion Worker:**
```powershell
cd ai-service
.\.venv\Scripts\python.exe -m worker.main
```

**Terminal 3 — Express Backend (`:4000`):**
```powershell
cd backend
npm install
npm run dev
```

**Terminal 4 — React Frontend (`:5173`):**
```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`.

---

## Running Tests

```powershell
# Backend build + unit tests
cd backend && npm run build && npm test

# Python AI service tests
cd ai-service && .\.venv\Scripts\pytest.exe

# Frontend typecheck + production build
cd frontend && npm run typecheck && npm run build

# Playwright E2E browser suite (requires local stack running)
cd frontend && npm run test:e2e

# RAG Evaluation Suite (requires Postgres + GROQ_API_KEY)
cd ai-service && python -m eval.run_eval
```

### Measured RAG Evaluation Baseline (`ai-service/eval/dataset.json`, 14 queries)
- **Recall@5 / Recall@8:** `0.818`
- **Mean Reciprocal Rank (MRR):** `0.758`
- **Citation Correctness:** `1.000` (100% on answerable queries)
- **No-Answer Accuracy:** `0.333` (keyword refusal heuristic)
- **Playwright E2E:** `1 passed` (`register → upload → wait → ask → inspect citation → create/link agent → public/embed → user B isolation`)

---

## Ingestion & Performance Architecture
- **Direct Fast-Path (`≤ 10 MB`):** Files up to 10 MB are verified in-memory and indexed directly via `/internal/index-file` in parallel with S3 persistence.
- **Progressive Large-PDF Streaming (`10–100 MB`):** Streams PDFs in 40-page batches, skips Tesseract OCR on digital PDFs (runs parallel 150 DPI OCR only on scanned PDFs), and bulk-inserts vectors via PostgreSQL `COPY`.
- **Non-Blocking Multi-File UI:** Real-time `XMLHttpRequest` progress bars with live transfer speed (`MB/s` / `KB/s`) and concurrent uploads.

---

## Security & Tenant Isolation
- Passwords hashed with `bcryptjs`; JWT access tokens required for all private routes.
- Every Document Workspace query enforces `workspace_members` RBAC.
- Document Workspace files are **never** exposed to public agents unless explicitly granted via `agent_knowledge_sources`.
- External REST API keys (`dm_live_...`) are stored as SHA-256 hashes.
- Uploaded files are validated via extension, size (`<= 100 MB`), and range-read magic bytes.
