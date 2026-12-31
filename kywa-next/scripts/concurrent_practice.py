"""Offline AYF load rehearsal; run from kywa-next with python -m scripts.concurrent_practice."""
from concurrent.futures import ThreadPoolExecutor
from collections import Counter
import io, tempfile, time, uuid
from pathlib import Path
from fastapi.testclient import TestClient
from PIL import Image
from backend.config import Settings
from backend.main import create_app

def photo(i):
    data=io.BytesIO()
    Image.new('RGB',(1600,1080),(20+i*5,90,50)).save(data,'JPEG')
    return ('training.jpg',data.getvalue(),'image/jpeg')

def run(app, count=10, legacy=False, photo_count=2):
    clients=[TestClient(app) for _ in range(count)]
    for c in clients:
        boot=c.get('/api/bootstrap').json()
        c.headers.update({'Origin':'http://testserver','X-CSRF-Token':boot['csrf']})
    def upload(i):
        r=clients[i%count].post('/api/photos/prepare',files={'photo':photo(i)})
        return r.json().get('id') if r.is_success else r.status_code
    with ThreadPoolExecutor(count) as pool:
        assert photo_count in (0,1,2)
        pics=[]
        for k in range(photo_count):
            pics.extend(pool.map(upload,range(k*count,(k+1)*count)))
        print('uploads',Counter('ok' if isinstance(p,str) else p for p in pics))
        def analyze(i):
            c=clients[i]
            form=dict(facility=boot['facilities'][0],description=f'복도 {i} 구역 미끄러운 바닥')
            ids=pics[i::count]
            if any(isinstance(p,int) for p in ids):return 'no upload'
            if legacy:
                keys=[]
                for p in ids:
                    r=c.post(f'/api/photos/{p}/deidentify',json={})
                    if not r.is_success:return r.status_code
                    keys.append(r.json()['id'])
                return c.post('/api/analyses',data={**form,'photo_ids':keys}).status_code
            value=job(c,dict(**form,photo_ids=ids))
            elapsed.append(time.monotonic()-start)
            return value
        elapsed=[]
        start=time.monotonic()
        results=list(pool.map(analyze,range(count)))
        print('initial',Counter('ok' if isinstance(v,dict) else v for v in results),round(time.monotonic()-start,2))
        if legacy:return
        from statistics import median
        print("photos per user",photo_count,"median/max",round(median(elapsed),3),round(max(elapsed),3))
        def submit(i):
            c=clients[i]
            draft=results[i]['result']
            item=draft['items'][0]
            assert str(i) in item['scenario']
            body=dict(draft_id=draft['draft_id'],request_id=str(uuid.uuid4()),inspection_type='상시 안전점검',
                      items=[dict(index=0,location='복도',scenario=item['scenario'],solution=item['solution'])])
            r=c.post('/api/assessments',json=body)
            assert r.status_code==200,r.text
            assert c.post('/api/assessments',json=body).json()['replayed']
            assert c.post('/api/auth/demo',data={'role':'admin'}).is_success
            return r.json()['ids'][0]
        records=list(pool.map(submit,range(count)))
        assert len(set(records))==count
        def after(i):
            c=clients[i]
            p=upload(i+count*2)
            key=records[i]
            data=job(c,dict(record_id=key,photo_ids=[p],description='바닥 물기 제거',revision=1))['result']
            req=dict(request_id=str(uuid.uuid4()),draft_id=data['draft_id'],revision=data['revision'],p=data['p'],s=data['s'],complete=False)
            res=c.post(f'/api/assessments/{key}/actions',json=req)
            assert res.is_success,res.text
            assert c.post(f'/api/assessments/{key}/actions',json=req).json()['replayed']
            assert any(row['id']==key and row['revision']==2 for row in c.get('/api/assessments').json()['items'])
        list(pool.map(after,range(count)))
        print('saved, reassessed, verified',count,round(time.monotonic()-start,2))

def job(c,fields):
    r=c.post('/api/analysis-jobs',json={**fields,'request_id':str(uuid.uuid4())})
    assert r.is_success,r.text
    state=r.json()
    end=time.monotonic()+120
    while state['state'] in ('waiting','running'):
        assert time.monotonic()<end
        time.sleep(.25)
        state=c.get('/api/analysis-jobs/'+state['id']).json()
    assert state['state']=='done',state.get('error')
    return state

if __name__=='__main__':
    import sys
    with tempfile.TemporaryDirectory() as temp:
        cfg=Settings(_env_file=None,organization_id='ayf',app_env='demo',app_base_url='http://testserver',demo_data_path=str(Path(temp)/'demo.json'))
        run(create_app(cfg),legacy='--legacy' in sys.argv,photo_count=int(sys.argv[sys.argv.index('--photos')+1]) if '--photos' in sys.argv else 2)
