"""Exercise the real demo report pipeline without remote data or external AI."""
import io
import re
import time
import zipfile
from copy import deepcopy
from pathlib import Path
from xml.etree import ElementTree

from openpyxl import load_workbook
from PIL import Image
from pypdf import PdfReader

from backend.tests.test_system import context, login
from backend.report_selection import select_rows


def seed(repo, cfg):
    examples = repo.records()
    records = []
    for i in range(135):
        row = deepcopy(examples[i % 4])
        row.update(id=f'test-{i:03}', created_at=f"2026-11-01T10:{i//60:02}:{i%60:02}+09:00",
                   facility='중앙' if i < 12 else '본원')
        row['before']['location'] = f"Site{i:03}" + (' 난간' if i < 4 else '')
        row['before']['scenario'] = '난간 흔들림' if 4 <= i < 8 else '미끄러짐 위험'
        records.append(row)
    photos = Path(cfg.demo_data_path).parent / 'photos'
    photos.mkdir(exist_ok=True)
    for key,color in zip(['one','two','three'],['blue','orange','green']):
        Image.new('RGB',(70,100) if key=='two' else (120,80),color).save(photos/(key+'.jpg'))
    records[3].update(photo_id='one',photo_ids=['one','two'])
    records[3]['after']['photo_id']='three'
    repo._write(dict(records=records, events=[]))
    return records


def job(client, args):
    res = client.post('/api/report-jobs',json=args)
    assert res.status_code==200,res.text
    path='/api/report-jobs/'+res.json()['id']
    for _ in range(500):
        state=client.get(path).json()
        assert state['state']!='failed',state
        if state['state']=='complete':
            return path
        time.sleep(.03)
    raise AssertionError("job timed out")


def test_workbench_files_and_changes(context):
    c,app,repo,cfg=context
    rows=seed(repo,cfg)
    login(c)
    assert len(c.get('/api/assessments').json()['items'])==135
    assert c.post('/api/report-jobs',json={'format':'xlsx'}).status_code==422
    for filtered in (False,True):
        args={'facility':'중앙'}
        indexes=list(range(12))
        if filtered:
            args.update(keyword='난간',order='high')
            indexes=[6,2,4,0,5,1,7,3]
        picked=[rows[i] for i in indexes]
        args['expected']=[dict(id=r['id'],revision=1) for r in picked]
        for fmt in ['xlsx','pdf','hwpx']:
            path=job(c,dict(args,format=fmt))
            response=c.get(path+'/download')
            assert response.status_code==200
            data=io.BytesIO(response.content)
            if fmt=='xlsx':
                book=load_workbook(data)
                sheet=book.active
                assert sheet.max_row==len(indexes)+1 and len(sheet._images)==3
                table=list(sheet.values)
                text=' '.join(str(row) for row in table)
                for row,expected in zip(table[1:],picked):
                    assert expected['before']['score'] in row
                    assert expected['status'].replace('완료','조치완료') in row or expected['status'] in row
            elif fmt=='pdf':
                pages=PdfReader(data).pages
                assert len(pages)==1+len(indexes)//2
                assert sum(len(page.images) for page in pages[1:])>=3
                text=''.join(page.extract_text(extraction_mode="layout") for page in pages[1:])
            else:
                with zipfile.ZipFile(data) as package:
                    assert package.testzip() is None
                    assert len([x for x in package.namelist() if x.startswith('BinData/')])>=3
                    text=''.join(ElementTree.fromstring(package.read('Contents/section0.xml')).itertext())
            if fmt != 'xlsx':
                sections=re.split(r'Site[0-9]{3}',text)[1:]
                assert len(sections)==len(picked)
                for section,expected in zip(sections,picked):
                    plain=''.join(section.split())
                    assert expected['status'] in plain,(fmt,plain[:125])
                    assert str(expected['before']['score'])+'점' in plain,(fmt,plain[:125])
                    if expected['after']:
                        assert '2점' in plain
            found=list(dict.fromkeys(int(n) for n in re.findall(r'Site(\d{3})',text)))
            assert found==indexes,(fmt,found)
    rows[0]['revision']+=1
    repo.apply(rows[:1],[])
    assert c.get(path+'/download').status_code==409
    assert c.post('/api/report-jobs',json=dict(args,format='xlsx')).status_code==409


def test_score_order_and_search(context):
    c,app,repo,cfg=context
    records=seed(repo,cfg)
    assert len(select_rows(records,'  난간 ','latest'))==8
    assert select_rows(records,'site00','low')[0]['id']=='test-007'
    assert select_rows(records,'site00','high')[0]['id']=='test-006'
    assert not select_rows(records,'미발견','latest')
    assert c.post('/api/report-jobs',json={'format':'pdf','keyword':'난간'}).status_code in (401,403)
    login(c)
    assert c.post('/api/report-jobs',json={'format':'pdf','order':'invalid'}).status_code==422
