"""AX-native connections use the administrator-approved HTTPS hosts and system proxy."""
import base64
import re
import ssl
import time
import io
import threading
from collections import OrderedDict
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit

import httpx

from .services import ServiceError


class DrivePhotoUnavailable(ServiceError):
    def __init__(self):
        super().__init__("Drive에 보관된 사진입니다. AX에서는 원본을 다시 불러올 수 없습니다.",
                         code="ax_drive_photo", status=409)


class SubmittedPhotos:
    """Retain only deidentified bytes that were just uploaded by this server."""
    def __init__(self):
        self.items = OrderedDict()
        self.lock = threading.Lock()

    def expire(self):
        cutoff = time.monotonic() - 1800
        while self.items and next(iter(self.items.values()))[0] < cutoff:
            self.items.popitem(last=False)

    def remember(self, file_id, data):
        with self.lock:
            self.expire()
            self.items.pop(file_id, None)
            self.items[file_id] = (time.monotonic(), data)
            size = sum(len(raw) for _, raw in self.items.values())
            while size > 16 * 1024**2:
                _, (_, raw) = self.items.popitem(last=False)
                size -= len(raw)

    def get(self, file_id):
        with self.lock:
            self.expire()
            if file_id not in self.items:
                raise DrivePhotoUnavailable()
            return self.items[file_id][1]


@lru_cache(maxsize=1)
def drive_placeholder():
    from PIL import Image, ImageDraw, ImageFont
    font = ImageFont.truetype(str(Path(__file__).parent / "assets" / "NanumGothic.ttf"), 21)
    image = Image.new("RGB", (600, 240), "#f4f6f8")
    draw = ImageDraw.Draw(image)
    draw.multiline_text((300, 120), "Drive 보관 사진\nAX에서는 다시 불러올 수 없습니다",
                        anchor="mm", align="center", spacing=12, font=font, fill="#354050")
    output = io.BytesIO()
    image.save(output, "JPEG", quality=88)
    return output.getvalue()


class GoogleHTTP:
    def __init__(self, credentials):
        from google.auth.transport.requests import AuthorizedSession
        self.client = AuthorizedSession(credentials)

    def request(self, uri, method="GET", body=None, headers=None, **kwargs):
        import httplib2
        address = urlsplit(uri)
        if address.scheme != "https" or address.port not in (None, 443) or address.hostname not in {
            "sheets.googleapis.com", "www.googleapis.com", "drive.googleapis.com"
        }:
            raise ValueError("AX에서 허용된 Google 주소를 확인하세요.")
        res = self.client.request(method, uri, data=body, headers=headers, timeout=25,
                                  allow_redirects=False)
        return httplib2.Response({**res.headers, "status":str(res.status_code)}), res.content


def generate(settings, prompt, schema, photo, deterministic):
    from .services import ServiceError, ai_response_schema
    if not re.fullmatch(r"[A-Za-z0-9._-]+", settings.gemini_model):
        raise ServiceError("서버의 AI 모델 설정을 확인해 주세요.")
    parts = [{"text":prompt}]
    for picture in photo if isinstance(photo, (tuple, list)) else [photo]:
        if picture:
            parts.append({"inlineData":{"mimeType":"image/jpeg","data":base64.b64encode(picture).decode("ascii")}})
    config = {"responseMimeType":"application/json","responseJsonSchema":ai_response_schema(schema)}
    if deterministic:
        config["temperature"] = 0
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{settings.gemini_model}:generateContent"
    try:
        with httpx.Client(verify=ssl.create_default_context(), follow_redirects=False, timeout=60) as client:
            for attempt in range(3):
                res = client.post(url, headers={"x-goog-api-key":settings.gemini_api_key},
                                  json={"contents":[{"role":"user","parts":parts}],"generationConfig":config})
                if res.status_code in (429,500,502,503,504) and attempt < 2:
                    time.sleep(2 ** (attempt+1))
                    continue
                if res.status_code == 429:
                    raise ServiceError("AI 요청 한도에 도달했습니다. 잠시 후 재시도해 주세요.",
                                       code="ai_rate_limit", status=429, retryable=True)
                res.raise_for_status()
                items = res.json()["candidates"][0]["content"]["parts"]
                text = "".join(item.get("text","") for item in items if not item.get("thought"))
                return schema.model_validate_json(text)
    except ServiceError:
        raise
    except Exception:
        raise ServiceError("AI 분석 응답을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.",
                           code="ai_unavailable", status=502, retryable=True) from None
