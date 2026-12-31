"""AX sandbox clients use tab-bound envelopes, never the admin session as persistent storage."""
import io
import secrets
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor

from fastapi.testclient import TestClient
from PIL import Image

from backend.config import Settings
from backend.main import create_app
from backend.pin_auth import make_pin_hash
from backend.repository import DemoRepository
from backend.tests.test_axnext_browser import Tab, BASE


def browser(client, key):
    tab = Tab(client, BASE)
    boot = tab.send("read", "/bootstrap", data={"ax_vault": key}).json()
    assert not boot.get("user") and boot["save_scope"]
    return tab, boot


def file_call(tab, path, blob):
    parts = {"ax_token": (None, tab.token), "ax_csrf": (None, tab.csrf), "file": ("save.bin", blob)}
    reply = tab.client.post(tab.base + "write/api/saves/" + path, files=parts)
    for _ in range(500):
        if reply.status_code != 202:
            break
        time.sleep(.01)
        reply = tab.client.post(tab.base+"result/"+reply.json()["ax_job"], files={"ax_token":(None, tab.token)})
    return reply


def example(tab, boot, n):
    photos = []
    for color in ("green", "blue"):
        out = io.BytesIO()
        Image.new("RGB", (32+n, 38), color).save(out, "JPEG")
        image = tab.send("write", "/photos/prepare", photo=out.getvalue()).json()
        result = tab.send("write", "/photos/"+image["id"]+"/deidentify", payload={}).json()
        photos.append(result["id"])
    fields = {"ax_token":tab.token, "ax_csrf":tab.csrf, "facility":"우주", "department":boot["departments"][0],
              "description":"합성 점검용 사진 "+str(n)}
    parts = [(k,(None,v)) for k,v in fields.items()] + [("photo_ids",(None,p)) for p in photos]
    result = tab.client.post(tab.base+"write/api/analyses", files=parts)
    for _ in range(500):
        if result.status_code != 202:
            break
        time.sleep(.01)
        result = tab.client.post(tab.base+"result/"+result.json()["ax_job"], files={"ax_token":(None,tab.token)})
    draft = result.json()
    item = draft["items"][0]
    rid = str(uuid.uuid4())
    data = {"request_id": rid, "draft_id": draft["draft_id"], "submitter_name": "홍㉠㉢",
            "items":[{k:item[k] for k in ("location","scenario","solution")} | {"index":0}]}
    result = tab.send("write", "/saves/prepare", payload={"kind":"submit", "data":data})
    assert result.status_code == 200 and result.headers.get("x-save-ticket")
    assert item["scenario"].encode() not in result.content
    return rid, result


def test_ax_ten_saves_restart_and_isolation(tmp_path):
    cfg = Settings(_env_file=None, app_env="demo", auth_mode="pin", admin_pin_hash=make_pin_hash("0295"),
                   app_base_path=BASE, app_base_url="http://testserver", session_secret=secrets.token_hex(32),
                   demo_data_path=str(tmp_path/"demo.json"))
    keys = [secrets.token_hex(32) for _ in range(10)]
    repo = DemoRepository(cfg.demo_data_path)
    baseline = len(repo.records())

    def run():
        return TestClient(create_app(cfg, repo=repo, ax_browser=True), headers={"Origin":"null"})

    with run() as client:
        tabs = [browser(client,k) for k in keys]
        jobs = [example(tab,boot,n) for n,(tab,boot) in enumerate(tabs)]
        assert len(repo.records()) == baseline
        gap = threading.Barrier(10, timeout=10)
        def commit(n):
            rid, saved = jobs[n]
            tab = tabs[n][0]
            gap.wait()
            if n % 2:
                return tab.send("write", f"/saves/{rid}/commit", data={"ticket":saved.headers["x-save-ticket"]})
            return file_call(tab, rid+"/commit", saved.content)
        with ThreadPoolExecutor(max_workers=10) as workers:
            results = list(workers.map(commit, range(10)))
        assert [r.status_code for r in results] == [200]*10
        assert len(repo.records()) == baseline + 10
        assert len({r.json()["ids"][0] for r in results}) == 10
        # Prepared while running, never sent before simulated restart.
        extra = example(*tabs[0], 11)

    with run() as client:
        resumed, boot = browser(client,keys[0])
        assert boot["save_scope"] == tabs[0][1]["save_scope"]
        foreign, _ = browser(client,keys[1])
        rid, saved = jobs[0]
        assert file_call(foreign, rid+"/review", saved.content).status_code in (400,403,409,410,422)
        assert file_call(resumed, rid+"/review", saved.content).json()["photos"] == 2
        assert file_call(resumed, rid+"/commit", saved.content).json()["ids"] == results[0].json()["ids"]
        assert len(repo.records()) == baseline + 10
        assert file_call(resumed,extra[0]+"/commit",extra[1].content).status_code == 200
        assert len(repo.records()) == baseline + 11
        assert not client.cookies


def test_ax_recovered_admin_write_requires_reauthentication(tmp_path):
    cfg = Settings(_env_file=None, app_env="demo", auth_mode="pin", admin_pin_hash=make_pin_hash("0326"),
                   app_base_path=BASE, app_base_url="http://testserver", session_secret=secrets.token_hex(32),
                   demo_data_path=str(tmp_path/"demo.json"))
    key = secrets.token_hex(32)
    repo = DemoRepository(cfg.demo_data_path)

    def login(tab):
        data = tab.send("write", "/auth/pin", data={"pin":"0326"}).json()
        tab.token = data["ax_token"]
        boot = tab.send("read", "/bootstrap", data={"ax_vault":key}).json()
        tab.csrf = boot["csrf"]
        return boot

    with TestClient(create_app(cfg,repo=repo,ax_browser=True),headers={"Origin":"null"}) as client:
        first, before = browser(client,key)
        boot = login(first)
        assert boot["save_scope"] == before["save_scope"]
        record = next(row for row in repo.records() if row["status"] == "접수")
        rid = str(uuid.uuid4())
        plan = first.send("write","/saves/prepare",payload={
            "kind":"plan","record_id":record["id"],"data":{"request_id":rid,"text":"고정 조치 예정","revision":record["revision"]}})
        assert plan.status_code == 200
        next_tab, _ = browser(client,key)
        assert file_call(next_tab,rid+"/commit",plan.content).status_code == 401
        login(next_tab)
        updated = file_call(next_tab,rid+"/commit",plan.content).json()["item"]
        assert updated["status"] == "조치예정"
        assert file_call(next_tab,rid+"/commit",plan.content).json()["replayed"]
        after = next_tab.send("write","/assessments/"+updated["id"]+"/reassess",data={"text":"고정 및 확인 완료"}).json()
        action_id = str(uuid.uuid4())
        packet = next_tab.send("write","/saves/prepare",payload={
            "kind":"actions","record_id":updated["id"],"data":{"request_id":action_id,
            "draft_id":after["draft_id"],"revision":after["revision"],"p":after["p"],"s":after["s"],"complete":False}})
        assert packet.status_code == 200
        third, _ = browser(client,key)
        assert file_call(third,action_id+"/review",packet.content).status_code == 401
        login(third)
        assert file_call(third,action_id+"/commit",packet.content).json()["item"]["status"] == "조치 중"
        assert file_call(third,action_id+"/commit",packet.content).json()["replayed"]
        assert len([e for e in repo.events() if e["id"] in (rid,action_id)]) == 2
