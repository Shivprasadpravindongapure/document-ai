import tempfile
from pathlib import Path
import boto3
from botocore.config import Config
from app.config.settings import settings

_s3_client = boto3.client(
    "s3",
    endpoint_url=settings.r2_endpoint.strip().strip('"').strip("'"),
    aws_access_key_id=settings.r2_access_key_id.strip(),
    aws_secret_access_key=settings.r2_secret_access_key.strip(),
    region_name=settings.r2_region.strip(),
    config=Config(s3={"addressing_style": "path"}),
)


def download_to_temp_file(storage_key: str, suffix: str) -> Path:
    """Stream an object (up to 100 MB) directly to a temporary file on disk."""
    tmp = tempfile.NamedTemporaryFile(delete=False, suffix=suffix)
    tmp_path = Path(tmp.name)
    tmp.close()
    _s3_client.download_file(settings.r2_bucket_name, storage_key, str(tmp_path))
    return tmp_path
