from pgvector.psycopg import register_vector
from psycopg_pool import ConnectionPool
from app.config.settings import settings


def _configure_conn(conn):
    register_vector(conn)


pool = ConnectionPool(
    conninfo=settings.database_url,
    min_size=1,
    max_size=10,
    configure=_configure_conn,
    check=ConnectionPool.check_connection,
    open=True,
)
