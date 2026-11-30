from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_ENV = Path(__file__).resolve().parents[3] / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(ROOT_ENV) if ROOT_ENV.exists() else None,
        env_file_encoding="utf-8",
        extra="ignore",
    )

    database_url: str
    ai_service_token: str
    groq_api_key: str = ""
    groq_chat_model: str = "openai/gpt-oss-120b"
    embedding_model: str = "BAAI/bge-base-en-v1.5"
    embedding_dimension: int = 768
    reranker_enabled: bool = True
    cohere_api_key: str = ""

    r2_access_key_id: str
    r2_secret_access_key: str
    r2_bucket_name: str
    r2_endpoint: str

    worker_poll_interval_seconds: int = 2
    worker_max_attempts: int = 3


settings = Settings()
