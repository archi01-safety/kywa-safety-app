import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import pytest
from backend.analysis_jobs import AnalysisInput, AnalysisJobs
from backend.config import Settings
from backend.kywa_performance import AnalysisWindow
from backend.law_resolver import LawLinks
from backend.main import create_app
from backend.photo_privacy import deidentify_pair
from backend.public_totals import PublicTotals
from backend.services import ServiceError
from backend.tests.test_kywa_saves import client, commit, Drive, seal
from backend.tests.test_photo_workflow_v11 import image, submit_body


def until(predicate):
    for _ in range(500):
        if predicate():
            return
        time.sleep(.01)
    pytest.fail("timeout")


@pytest.mark.parametrize('n', [2, 3, 4])
def test_worker_limit_and_downshift(n):
    now=[0]
    policy=AnalysisWindow(n, lambda:False,lambda:now[0])
    queue=AnalysisJobs(n,window=policy)
    started=[]
    gate=threading.Event()
    finish=threading.Event()
    def work(progress):
        started.append(1)
        assert (gate if len(started)<=n else finish).wait(8)
        return {}
    ids=[queue.submit(str(i),AnalysisInput(request_id=uuid.uuid4()),'sig',work,lambda:True)['id']
         for i in range(10)]
    try:
        until(lambda:len(started)==n)
        assert queue.active==n
        policy.backoff()
        gate.set()
        until(lambda:queue.active==2 and len(started)==n+2)
        now[0]=46
        assert policy.target(10)==n
    finally:
        gate.set()
        finish.set()
    until(lambda:queue.active==0)
    assert len(started)==10
    assert all(queue.get(str(i),key)[0]['state']=='done' for i,key in enumerate(ids))
    assert AnalysisWindow(n,lambda:True).target(10)==2


@pytest.mark.parametrize('result', [
    {}, {'first':{'photo_number':1,'faces':[]}},
    {'first':{'photo_number':2,'faces':[]},'second':{'photo_number':1,'faces':[]}},
    {'first':{'photo_number':1,'faces':[]},'second':{'photo_number':2,'faces':[{}]}},
])
def test_invalid_pair_never_returns_original(result):
    ai=SimpleNamespace(settings=SimpleNamespace(demo=False),_generate=lambda *a,**kw:result)
    with pytest.raises(ServiceError,match='얼굴'):
        deidentify_pair(ai,[image('red'),image('blue')],threading.Lock())


def test_pair_to_verified_save_and_overview(tmp_path,monkeypatch):
    cfg=Settings(_env_file=None,app_base_url='http://testserver',demo_data_path=str(tmp_path/'d.json'))
    drive=Drive()
    app=create_app(cfg,drive=drive,test_saves=True,test_workers=3)
    c=client(app)
    calls=[]
    from backend import photo_privacy
    pair=photo_privacy.deidentify_pair
    def tracked(ai, photos, lock):
        calls.append(len(photos))
        return pair(ai,photos,lock)
    monkeypatch.setattr(photo_privacy,'deidentify_pair',tracked)
    try:
        boot=c.get('/api/bootstrap').json()
        assert boot['analysis_ceiling']==3
        before=c.get('/api/overview').json()['total']
        raw=[c.post('/api/photos/prepare',files={'photo':('test.jpg',image(color))}).json()['id']
             for color in ['blue','red']]
        body=dict(facility=boot['facilities'][0],department=boot['departments'][0],
                  request_id=str(uuid.uuid4()),photo_ids=raw,description='사진 시험')
        accepted=c.post('/api/analysis-jobs',json=body).json()
        def state():
            return c.get('/api/analysis-jobs/'+accepted['id']).json()
        until(lambda:state()['state'] in ('done','failed'))
        job=state()
        assert calls==[2] and job['state']=='done'
        assert all(pic['processed'] and pic['id'] not in raw for pic in job['pictures'])
        packet=seal(c,submit_body(job['result']))
        assert commit(c,packet).is_success
        assert len(drive.items)==2
        stat=c.get('/api/overview')
        assert stat.json()['total']==before+1 and 'X-Overview-Age' in stat.headers
        assert '시험 위치' not in stat.text
        assert commit(c,packet).json()['replayed']
        assert c.get('/api/overview').json()['total']==before+1
    finally:
        app.state.saves.close()


def test_dashboard_joins_and_cannot_undo_newer_commit():
    cfg=Settings(_env_file=None,app_base_url='http://testserver')
    now=[100]
    started=threading.Event()
    blocked=threading.Event()
    calls=[]
    def read():
        calls.append(1)
        started.set()
        assert blocked.wait(5)
        return [],[]
    public=PublicTotals(cfg.organization,read,clock=lambda:now[0])
    row=dict(facility='중앙',created_at='2026-11-03',before={'category':'시설 안전'},status='접수')
    public.committed([row])
    now[0]+=31
    with ThreadPoolExecutor(8) as pool:
        try:
            assert public.get(2026)[1]==31
            assert started.wait(3)
            readers=[pool.submit(public.get,2026,True) for _ in range(8)]
            time.sleep(.05)
            assert len(calls)==1
            public.committed([row,row])
        finally:
            blocked.set()
        assert all(f.result()[0]['total']==2 for f in readers)
    assert public.get(2025)[0]['total']==0
    assert public.get(2026)[0]['total']==2


def test_law_same_document_once_unrelated_parallel(monkeypatch):
    links=LawLinks(coalesce=True)
    waiting=threading.Barrier(2,timeout=4)
    calls=[]
    def fetch(endpoint,**kw):
        calls.append(endpoint)
        waiting.wait()
        return endpoint
    monkeypatch.setattr(links,'_xml',fetch)
    with ThreadPoolExecutor(4) as pool:
        assert list(pool.map(links._document,['a','a','b','b']))==['a','a','b','b']
    assert sorted(calls)==['a','b']
