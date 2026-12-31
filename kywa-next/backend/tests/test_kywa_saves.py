import time
import uuid
import threading
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient

from backend.config import Settings
from backend.main import create_app
from backend.tests.test_pin_auth import sign_in, TEST_PIN, make_pin_hash
from backend.tests.test_photo_workflow_v11 import MemoryDrive, upload, submit_body
from backend.tests.test_system import initial,login


class Drive(MemoryDrive):
    def __init__(self):
        super().__init__()
        self.lock=threading.Lock()
        self.active=self.peak=0
        self.fail=False

    def put_photo(self,data,key,facility,created_at,after=False,*,binding):
        with self.lock:
            self.active+=1
            self.peak=max(self.active,self.peak)
        try:
            time.sleep(.03)
            if self.fail and key.endswith("-2"):
                raise TimeoutError()
            return super().put_photo(data,key,facility,created_at,after)
        finally:
            with self.lock:
                self.active-=1


def start(cfg,drive):
    return create_app(cfg,drive=drive,test_saves=True)


def client(app,cookies=None):
    c=TestClient(app,raise_server_exceptions=False,cookies=cookies)
    boot=c.get("/api/bootstrap").json()
    c.headers.update({"Origin":"http://testserver","X-CSRF-Token":boot["csrf"]})
    return c


@pytest.fixture
def env(tmp_path):
    cfg=Settings(_env_file=None,app_base_url="http://testserver",demo_data_path=str(tmp_path/"data.json"))
    drive=Drive()
    app=start(cfg,drive)
    yield cfg,drive,app
    app.state.saves.close()


def seal(c,data,kind="submit",record_id=""):
    r=c.post("/api/saves/prepare",json=dict(kind=kind,record_id=record_id,data=data))
    assert r.status_code==200, r.status_code
    return data["request_id"],r.content


def commit(c,pair,op="commit"):
    key,blob=pair
    return c.post(f"/api/saves/{key}/{op}",files={"file":("save.bin",blob)})


def two(c):
    form=dict(facility="중앙",department="협력부(국립청소년시설)",description="시험 사진",
              photo_ids=[upload(c,"blue"),upload(c,"red")])
    return submit_body(c.post("/api/analyses",data=form).json())


def test_partial_upload_then_restart_no_reanalysis(env):
    cfg,drive,app=env
    c=client(app)
    data=two(c)
    packet=seal(c,data)
    assert "시험 걸림 위험".encode() not in packet[1]
    assert commit(c,packet,"review").json()["photos"]==2
    drive.fail=True
    assert commit(c,packet).status_code==504
    assert len(drive.items)==1
    drive.fail=False
    other=start(cfg,drive)
    try:
        again=client(other,c.cookies)
        first=commit(again,packet)
        assert first.status_code==200
        assert commit(again,packet).json()["replayed"]
        selected=[r for r in other.state.repo.records() if r.get("operation_id")==packet[0]]
        assert len(selected)==1 and len(drive.items)==2
        assert selected[0]["before"]["solution"]=="시험 통로 정리"
        assert selected[0]["photo_ids"]==["test-"+packet[0],"test-"+packet[0]+"-2"]
    finally:
        other.state.saves.close()


def test_ownership_expiry_integrity_and_csrf(env,monkeypatch):
    cfg,drive,app=env
    c=client(app)
    data=initial(c)
    key,blob=seal(c,data)
    assert commit(client(app),(key,blob)).status_code==403
    assert commit(c,(key,blob[:-1]+bytes([blob[-1]^1]))).status_code==403
    assert commit(c,(str(uuid.uuid4()),blob)).status_code==409
    c.headers["X-CSRF-Token"]="wrong"
    assert commit(c,(key,blob)).status_code==403
    c.headers["X-CSRF-Token"]=c.get("/api/bootstrap").json()["csrf"]
    data["submitter_name"]="홍길동"
    assert c.post("/api/saves/prepare",json=dict(kind="submit",data=data)).status_code==422
    later=time.time()+86405
    monkeypatch.setattr("backend.save_recovery.time",type("Clock",(),{"time":lambda:later}))
    assert commit(c,(key,blob)).status_code==410


def test_response_lost_after_persisted(env,monkeypatch):
    cfg,drive,app=env
    c=client(app)
    pair=seal(c,initial(c))
    repo=app.state.repo
    apply=repo.apply
    def lost(*args):
        apply(*args)
        raise TimeoutError()
    monkeypatch.setattr(repo,"apply",lost)
    assert commit(c,pair).status_code==504
    assert commit(c,pair).json()["replayed"]
    assert sum(r.get("operation_id")==pair[0] for r in repo.records())==1


def test_plan_then_action_and_conflict(env):
    cfg,drive,app=env
    c=client(app)
    rid=commit(c,seal(c,initial(c))).json()["ids"][0]
    login(c)
    body=dict(request_id=str(uuid.uuid4()),revision=1,text="통제 계획")
    p=seal(c,body,"plan",rid)
    assert commit(c,p).json()["item"]["status"]=="조치예정"
    assert commit(c,p).json()["replayed"]
    d=c.post(f"/api/assessments/{rid}/reassess",data={"text":"조치 확인","photo_id":upload(c,"green")}).json()
    a=dict(request_id=str(uuid.uuid4()),draft_id=d["draft_id"],revision=2,p=1,s=2)
    pair=seal(c,a,"actions",rid)
    conflict=seal(c,{**a,"request_id":str(uuid.uuid4())},"actions",rid)
    assert commit(c,pair).json()["item"]["status"]=="완료"
    assert commit(c,pair).json()["replayed"]
    assert commit(c,conflict).status_code==409
    assert len(app.state.repo.events(rid))==2 and len(drive.items)==1


def test_ten_and_duplicate(env,monkeypatch):
    cfg,drive,app=env
    clients=[client(app) for _ in range(10)]
    pairs=[seal(c,two(c)) for c in clients]
    groups=[]
    repo=app.state.repo
    apply=repo.apply
    def observe(rs,es):
        groups.append(len(rs))
        return apply(rs,es)
    monkeypatch.setattr(repo,"apply",observe)
    with ThreadPoolExecutor(11) as pool:
        calls=[pool.submit(commit,clients[i%10],pairs[i%10]) for i in range(11)]
        responses=[x.result() for x in calls]
    assert all(r.status_code==200 for r in responses)
    assert len({r.json()["ids"][0] for r in responses})==10
    assert sum(groups)==10 and max(groups)>1
    assert drive.peak==2 and len(drive.items)==20


@pytest.mark.parametrize("org,prefix",[("kywa","/apps/kywa-safety"),("ayf",""),("fowi",""),("kywa","")])
def test_isolation(tmp_path,org,prefix):
    cfg=Settings(_env_file=None,organization_id=org,app_base_path=prefix,demo_data_path=str(tmp_path/"demo.json"))
    app=create_app(cfg,test_saves=bool(prefix or org!="kywa"))
    assert not hasattr(app.state,"saves")


def test_one_shot_ticket_and_encrypted_fallback(env):
    _,_,app=env
    c=client(app)
    d=initial(c)
    r=c.post("/api/saves/prepare",json={"kind":"submit","data":d})
    ticket={"ticket":r.headers["x-save-ticket"]}
    path=f"/api/saves/{d['request_id']}/commit"
    assert client(app).post(path,data=ticket).status_code==410
    assert c.post(path,data=ticket).status_code==200
    assert c.post(path,data=ticket).status_code==410
    assert commit(c,(d["request_id"],r.content)).json()["replayed"]


def test_pin_reauth_restores_pending_plan(env):
    cfg,drive,_=env
    cfg=cfg.model_copy(update=dict(auth_mode="pin",admin_pin_hash=make_pin_hash(TEST_PIN)))
    first=start(cfg,drive)
    c=client(first)
    try:
        rid=commit(c,seal(c,initial(c))).json()["ids"][0]
        sign_in(c)
        plan=seal(c,dict(request_id=str(uuid.uuid4()),revision=1,text="미끄럼 주의"),"plan",rid)
    finally:
        first.state.saves.close()
    second=start(cfg,drive)
    try:
        c=client(second,c.cookies)
        assert commit(c,plan).status_code==401
        sign_in(c)
        assert commit(c,plan).json()["item"]["status"]=="조치예정"
    finally:
        second.state.saves.close()


def test_simultaneous_edits_upload_only_one_image(env):
    _,drive,app=env
    c=client(app)
    rid=commit(c,seal(c,initial(c))).json()["ids"][0]
    login(c)
    d=c.post(f"/api/assessments/{rid}/reassess",data={"text":"조치 확인","photo_id":upload(c,"green")}).json()
    plans=[seal(c,dict(request_id=str(uuid.uuid4()),draft_id=d["draft_id"],revision=1,p=1,s=2),"actions",rid)
           for _ in range(2)]
    with ThreadPoolExecutor(2) as pool:
        responses=list(pool.map(lambda pair:commit(client(app,c.cookies),pair),plans))
    assert sorted(r.status_code for r in responses)==[200,409]
    assert len(drive.items)==1 and len(app.state.repo.events(rid))==1
