import threading
import time
import uuid

import pytest
from fastapi.testclient import TestClient

from backend.config import Settings
from backend.main import create_app
from backend.services import AIService, Drafts, ServiceError
from backend.storage_metrics import SheetBudget
from scripts.concurrent_practice import run


def config(tmp_path):
    return Settings(_env_file=None,organization_id='ayf',app_env='demo',
                    app_base_url='http://testserver',demo_data_path=str(tmp_path/'demo.json'))


def client(app):
    c=TestClient(app)
    boot=c.get('/api/bootstrap').json()
    c.headers.update({'Origin':'http://testserver','X-CSRF-Token':boot['csrf']})
    return c,dict(request_id=str(uuid.uuid4()),facility=boot['facilities'][0],description='계단 손잡이')


def test_full_practice(tmp_path):
    run(create_app(config(tmp_path)))


def test_queue_isolation_and_cancellation(tmp_path,monkeypatch):
    cfg=config(tmp_path)
    ai=AIService(cfg)
    release=threading.Event()
    calls=[]
    original=ai.analyze

    def delayed(*args):
        calls.append(args[2])
        assert release.wait(10)
        return original(*args)

    monkeypatch.setattr(ai,'analyze',delayed)
    app=create_app(cfg,ai=ai)
    route='/api/analysis-jobs'
    pairs=[client(app) for _ in range(4)]
    try:
        a,b=pairs[0]
        assert a.post(route,json=b,headers={'X-CSRF-Token':'wrong'}).status_code==403
        ids=[c.post(route,json=data).json()['id'] for c,data in pairs]
        assert len(set(ids))==4
        assert a.post(route,json=b).json()['id']==ids[0]
        assert a.post(route,json={**b,'description':'다른 요청'}).status_code==409
        assert a.get(f'{route}/{ids[1]}').status_code==409
        target=f'{route}/{ids[2]}'
        assert a.post(target+'/cancel',json={}).status_code==409
        c,body=pairs[2]
        assert c.get(target).json()['ahead']==2
        assert c.post(target+'/cancel',json={}).json()['state']=='cancelled'
        assert c.post(route,json=body).json()['state']=='cancelled'
        assert a.post('/api/drafts/reset',json={}).is_success
        assert a.get(f'{route}/{ids[0]}').status_code==409
        assert c.post(route,json={**body,'record_id':'hidden','revision':1}).status_code==401
    finally:
        release.set()
    c,_=pairs[3]
    for _ in range(50):
        item=c.get(f'{route}/{ids[3]}').json()
        if item['state']=='done':
            break
        time.sleep(.05)
    assert item['state']=='done' and len(calls)==3
    assert 'owner' not in item and 'signature' not in item
    assert c.get('/api/analysis-jobs/missing').status_code==409


def test_protected_photo_budget():
    d=Drafts(max_entries=2,max_bytes=10)
    key=d.put('one',{'photo':b'first'})
    with pytest.raises(ServiceError):
        d.put('two',{'photo':b'second'})
    assert d.get('one',key)['photo']==b'first'
    d.clear_owner('one')
    assert d.put('two',{'photo':b'second'})


def test_sheet_budget_separates_reads_and_writes():
    budget=SheetBudget()
    now=[0]
    def reserve(read=True):
        budget.reserve(read,lambda:now[0],lambda secs:now.__setitem__(0,now[0]+secs))
    for _ in range(46):
        reserve()
    reserve(False)
    assert now[0]==0
    reserve()
    assert 60<=now[0]<61



def test_new_pin_session_only_appends_without_waiting_for_upload(monkeypatch):
    from types import SimpleNamespace
    from backend.sheet_sync import GoogleRows
    from backend.persistent_pin import SheetsPinSessions
    changes=[]
    class Gateway:
        def entries(self): return {}
        def save(self, values): changes.extend(values)
    monkeypatch.setattr(GoogleRows, "for_listing", lambda repo: Gateway())
    repo=SimpleNamespace(settings=SimpleNamespace(organization=SimpleNamespace(id='ayf')))
    store=SheetsPinSessions(repo, "test")
    store.create("test-session", 12345)
    assert changes==[('pin-session',store.key('test-session'),{'version':1,'expires_at':12345,'revoked':False})]


def test_sheet_client_avoids_recursive_examples_but_builds_requests(tmp_path,monkeypatch):
    from backend.repository import google_client
    from google.auth.credentials import AnonymousCredentials
    monkeypatch.setattr("backend.repository.google_credentials",lambda _:AnonymousCredentials())
    cfg=config(tmp_path)
    api=google_client(cfg,"sheets","v4").spreadsheets()
    assert len(api.get.__doc__ or "")<65536
    assert api.get(spreadsheetId="test-id",fields="sheets.properties").method=="GET"
    assert api.batchUpdate(spreadsheetId="test-id",body={"requests":[]}).method=="POST"


def test_wait_for_headroom_before_taking_repository_lock():
    budget=SheetBudget()
    now=[0.]
    for _ in range(37):
        budget.reserve(True,lambda:now[0],lambda t:None)
    budget.before_write(lambda:now[0],lambda t:now.__setitem__(0,now[0]+t))
    assert now[0]==60 and not budget.calls[True]
