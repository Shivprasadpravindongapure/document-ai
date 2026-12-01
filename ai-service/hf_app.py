"""Hugging Face Spaces entrypoint: launches Gradio + attaches FastAPI routes + worker."""

from __future__ import annotations

import os
import threading
import time

import gradio as gr

try:
    import spaces

    @spaces.GPU
    def _zero_gpu_noop() -> str:
        return "ok"
except Exception:
    pass

from app.main import app as fastapi_app
from worker.main import run_worker


def _start_worker() -> None:
    """Start the document ingestion polling worker in a background daemon thread."""
    thread = threading.Thread(target=run_worker, name="documind-worker", daemon=True)
    thread.start()


with gr.Blocks(title="DocuMind AI Service") as status_ui:
    gr.Markdown(
        "# DocuMind AI Service\n"
        "FastAPI RAG & Ingestion Worker is running.\n\n"
        "- Health endpoint: `/health`"
    )


if __name__ == "__main__":
    _start_worker()
    port = int(os.environ.get("GRADIO_SERVER_PORT", "7860"))
    status_ui.launch(
        server_name="0.0.0.0",
        server_port=port,
        prevent_thread_lock=True,
    )
    # Expose FastAPI routes (/health, /internal/*) on Gradio's FastAPI app
    for route in reversed(fastapi_app.routes):
        if getattr(route, "path", None) not in ("/openapi.json", "/docs", "/docs/oauth2-redirect", "/redoc"):
            status_ui.app.router.routes.insert(0, route)
    while True:
        time.sleep(60)
