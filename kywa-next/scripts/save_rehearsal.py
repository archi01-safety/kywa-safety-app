"""Loopback-only KYWA browser rehearsal. Use demo files, never external storage."""
import os
import uvicorn
from backend.config import Settings
from backend.main import create_app

if __name__ == "__main__":
    cfg = Settings(_env_file=None, app_env="demo", organization_id=os.environ.get("ORGANIZATION_ID", "kywa"),
                   app_base_url="http://localhost:8010", app_base_path="")
    uvicorn.run(create_app(cfg, test_saves=True, test_workers=3), host="127.0.0.1", port=8010)
