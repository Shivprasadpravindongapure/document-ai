# DocuMind AI Platform Architecture

DocuMind AI is a dual-workspace document intelligence platform designed by Shivprasad.
The Document Workspace supports batch uploads of up to 20 files simultaneously, with a maximum size of 100 MB per document across 25 supported file formats.

## Retrieval Engine
Evidence retrieval combines pgvector HNSW cosine similarity with PostgreSQL tsvector full-text search.
Candidate lists are merged using Reciprocal Rank Fusion (RRF) with smoothing constant k=60.
Embeddings are generated locally using FastEmbed ONNX (BAAI/bge-base-en-v1.5) at 768 dimensions.
