import io
import json
import secrets
import time
import uuid

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from backend.config import Settings
from backend.main import create_app
from backend.pin_auth import make_pin_hash

BASE = "/apps/kywa-safety"


class Tab:
    def __init__(self, client, prefix):
        self.client = client
        self.base = prefix + "/_ax/"
        self.token = client.post(self.base + "session").json()["token"]
        self.csrf = self.send("read", "/bootstrap").json()["csrf"]

    def send(self, verb, path, *, data=None, photo=None, payload=None):
        fields = {"ax_token": self.token, "ax_csrf": getattr(self, "csrf", ""), **(data or {})}
        if payload is not None:
            fields["ax_json"] = json.dumps(payload)
        parts = [(key, (None, value)) for key, value in fields.items()]
        if photo is not None:
            parts.append(("photo", ("example.jpg", photo, "image/jpeg")))
        result = self.client.post(self.base + verb + "/api" + path, files=parts)
        for _ in range(300):
            assert "set-cookie" not in result.headers
            if result.status_code != 202:
                break
            job = result.json()["ax_job"]
            time.sleep(.01)
            result = self.client.post(self.base + "result/" + job, files={"ax_token":(None,self.token)})
        return result


@pytest.mark.parametrize("prefix", ["", BASE])
def test_ax_native_pin_and_private_photo_without_browser_cookies(tmp_path, prefix):
    pin = f"{secrets.randbelow(10000):04d}"
    settings = Settings(_env_file=None, app_env="demo", auth_mode="pin", admin_pin_hash=make_pin_hash(pin),
                        app_base_path=BASE, app_base_url="http://testserver",
                        demo_data_path=str(tmp_path / "demo.json"))
    with TestClient(create_app(settings, ax_browser=True), headers={"Origin": "null"}) as client:
        tab, visitor = Tab(client, prefix), Tab(client, prefix)
        assert not client.cookies
        assert tab.send("read", "/assessments").status_code == 401
        assert client.get(BASE + "/api/bootstrap").status_code == 404
        assert tab.send("write", "/drafts/reset", data={"ax_csrf": "wrong"}).status_code == 403
        assert tab.send("write", "/admin/storage-maintenance", payload={}).status_code == 404
        previous = tab.token
        login = tab.send("write", "/auth/pin", data={"pin":pin})
        assert login.status_code == 200
        tab.token = login.json()["ax_token"]
        assert tab.token != previous
        assert visitor.send("read", "/assessments", data={"ax_token":previous}).status_code == 401
        boot = tab.send("read", "/bootstrap").json()
        assert boot["user"]["role"] == "admin"
        tab.csrf = boot["csrf"]
        assert tab.send("write", "/auth/extend", payload={}).json()["active"]
        assert tab.send("read", "/assessments").status_code == 200
        assert visitor.send("read", "/assessments").status_code == 401
        buf = io.BytesIO()
        Image.new("RGB", (12, 18), "green").save(buf, "JPEG")
        added = tab.send("write", "/photos/prepare", photo=buf.getvalue())
        assert added.status_code == 200
        path = added.json()["url"].removeprefix(BASE + "/api")
        assert tab.send("read", path).headers["content-type"] == "image/jpeg"
        denied = visitor.send("read", path)
        assert denied.status_code == 409 and denied.json()["code"] == "draft_expired"
        processed = tab.send("write", "/photos/" + added.json()["id"] + "/deidentify", payload={}).json()
        draft = tab.send("write", "/analyses", data={"facility":"우주","department":boot["departments"][0],
                         "description":"합성 점검용 사진","photo_id":processed["id"]}).json()
        item = draft["items"][0]
        body = {"request_id":str(uuid.uuid4()), "submitter_name":"홍㉠㉢", "draft_id":draft["draft_id"],
                "items":[{k:item[k] for k in ("location","scenario","solution")} | {"index":0}]}
        assert tab.send("write","/assessments",payload=body).status_code == 200
        assert tab.send("write","/assessments",payload=body).json()["replayed"]
        listing = tab.send("read", "/assessments?facility=우주").json()["items"]
        assert listing
        from backend.report_selection import select_rows
        subset = select_rows(listing, item["location"], "high")
        assert subset
        selection = {"facility": "우주", "keyword": item["location"], "order": "high",
                     "expected": [{"id": row["id"], "revision": row["revision"]} for row in subset]}
        stale = dict(selection, expected=[], format="pdf")
        assert tab.send("write", "/report-jobs", payload=stale).status_code == 409
        for fmt in ("pdf","xlsx","hwpx"):
            job = tab.send("write","/report-jobs",payload=dict(selection, format=fmt)).json()
            route = "/report-jobs/" + job["id"]
            for _ in range(100):
                outcome = tab.send("read",route).json()
                if outcome["state"] in {"complete","failed"}:
                    break
                time.sleep(.02)
            assert outcome["state"] == "complete", outcome
            result = tab.send("read",route + "/download")
            assert result.status_code == 200
            assert outcome["filename"].endswith("." + fmt)
            if fmt == "hwpx":
                assert result.json()["model"]["facts"]["total"] == len(subset) and result.json()["photoKeys"]
            else:
                assert result.content.startswith(b"%PDF" if fmt == "pdf" else b"PK")
        logout = tab.send("write", "/auth/logout", payload={})
        assert logout.status_code == 200
        assert tab.send("read", "/assessments").status_code == 401
        tab.token = logout.json()["ax_token"]
        assert tab.send("read", "/bootstrap").json()["user"] is None
        assert not client.cookies


def test_large_photo_chunks_belong_to_one_tab_and_can_be_retried(tmp_path):
    from backend.axnext_tasks import CHUNK
    settings = Settings(_env_file=None, auth_mode="pin", admin_pin_hash=make_pin_hash("3142"),
                        demo_data_path=str(tmp_path / "demo.json"))
    with TestClient(create_app(settings, ax_browser=True), headers={"Origin":"null"}) as client:
        writer, other = Tab(client, ""), Tab(client, "")
        jpeg = io.BytesIO()
        Image.new("RGB",(21,14),"navy").save(jpeg,"JPEG")
        content = jpeg.getvalue().ljust(8*1024**2 + 32,b"\0")
        def upload(tab, step, fields, chunk=None):
            form = {"ax_token":(None,tab.token),"ax_csrf":(None,tab.csrf)}
            form.update({k:(None,str(v)) for k,v in fields.items()})
            if chunk is not None:
                form["chunk"] = ("part",chunk,"application/octet-stream")
            return client.post(tab.base + "upload/" + step,files=form)
        key = upload(writer,"begin",{"size":len(content)}).json()["upload"]
        assert upload(other,"part",{"upload":key,"offset":0},content[:CHUNK]).status_code == 409
        for offset in range(0,len(content),CHUNK):
            part = content[offset:offset+CHUNK]
            fields = {"upload":key,"offset":offset}
            assert upload(writer,"part",fields,part).json()["next"] == offset+len(part)
            assert upload(writer,"part",fields,part).json()["next"] == offset+len(part)
        photo = writer.send("write","/photos/prepare",data={"ax_upload":key})
        retry = writer.send("write","/photos/prepare",data={"ax_upload":key})
        assert photo.status_code == 200 and retry.json()["id"] == photo.json()["id"]


def test_ax_never_fetches_drive_photo_bytes(monkeypatch, tmp_path):
    from types import SimpleNamespace
    from backend import repository
    from backend.axnext_google import DrivePhotoUnavailable
    config = SimpleNamespace(demo_data_path=str(tmp_path / "demo.json"),ax_native=True,demo=False)
    store = repository.DriveStore(config)
    monkeypatch.setattr(repository,"google_client",lambda *args:pytest.fail("Unexpected remote download"))
    with pytest.raises(DrivePhotoUnavailable):
        store.get("existing")
    store.recent.remember("new",b"deidentified-example")
    assert store.get("new") == b"deidentified-example"
