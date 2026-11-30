# DocuMind AI Database

PostgreSQL 16+ with `pgvector` for relational data, full-text search (`tsvector` + GIN), vector similarity search (`vector(768)` + HNSW), and the `processing_jobs` queue.

## Local Setup

Migrations in `database/migrations/` are automatically mounted into `/docker-entrypoint-initdb.d` when starting `docker compose up -d` for the first time.

To apply manually against an existing database:

```bash
psql "$DATABASE_URL" -f database/migrations/001_initial_schema.sql
```
