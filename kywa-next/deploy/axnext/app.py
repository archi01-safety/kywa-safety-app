"""AX-NEXT imports app:app and opens its own Unix socket."""
import os
import sys
import json
from pathlib import Path
from tempfile import gettempdir

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parent
sys.path.insert(0, str(root / "vendor"))
from backend.ax_config import configure_ax_environment

protected = root / "server-config" / "settings.json"
if protected.is_file():
    values = json.loads(protected.read_text(encoding="utf-8"))
    allowed = {"GOOGLE_SERVICE_ACCOUNT_JSON", "SPREADSHEET_ID", "DRIVE_FOLDER_ID", "GEMINI_API_KEY",
               "GEMINI_MODEL", "KOSHA_API_KEY", "LAW_API_OC", "SESSION_SECRET", "ADMIN_PIN_HASH",
               "ALLOW_LEGACY_WRITES"}
    if not isinstance(values, dict) or not values.keys() <= allowed or not all(isinstance(v, str) for v in values.values()):
        raise RuntimeError("AX 서버 설정 형식을 확인하세요.")
    for key, value in values.items():
        os.environ.setdefault(key, value)
if not configure_ax_environment(root):
    raise RuntimeError("AX 배포 설정을 확인하세요.")
if os.environ["APP_ENV"] != "production" or os.environ["AUTH_MODE"] != "pin":
    raise RuntimeError("AX 운영 환경과 로그인 설정을 확인하세요.")
os.environ["REQUIRE_FRONTEND"] = "true"
os.environ["APP_DATA_DIR"] = str(Path(gettempdir()) / "kywa-safety")
os.environ["APP_UPLOAD_DIR"] = str(Path(os.environ["APP_DATA_DIR"]) / "uploads")
os.environ["APP_LOG_DIR"] = ""

from backend.main import app
