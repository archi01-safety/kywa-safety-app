"""Partner-only search, version checks, large camera photos and report exports."""
import io
import zipfile
from pathlib import Path
from urllib.parse import unquote
from xml.etree import ElementTree

import pytest
from fastapi.testclient import TestClient
from openpyxl import load_workbook
from PIL import Image
from pypdf import PdfReader

from backend.config import Settings
from backend.main import create_app
from backend.repository import DemoRepository
from backend.tests.test_report_photos_v11 import records
from backend.tests.test_system import login
from backend.tests.test_workspace_selection import job


@pytest.mark.parametrize('org_id', ['ayf','fowi','khidi','knps','knf','kohi','cayf'])
def test_partner_export(tmp_path, org_id):
    cfg = Settings(_env_file=None, organization_id=org_id, app_env='demo',
                   app_base_url='http://testserver', demo_data_path=str(tmp_path/'demo.json'))
    org = cfg.organization
    repo = DemoRepository(cfg.demo_data_path)
    rows = records(cfg, 3)
    folder = Path(cfg.demo_data_path).parent / 'photos'
    folder.mkdir(exist_ok=True)
    with Image.new('RGB', (5712,4284), 'orange') as picture:
        exif = Image.Exif()
        exif[274] = 6
        picture.save(folder/'large.jpg', exif=exif)
    for i, row in enumerate(rows):
        row.update(id=f'case-{i}', photo_ids=['large'], photo_id='large')
        row['before']['location'] = f'Site{i}'
        row['after'].update(org.policy.risk(1+i, 2), photo_id='')
        if org_id == 'ayf':
            row['inspection_type'] = '안전보건모니터링' if i < 2 else '상시 안전점검'
    repo._write(dict(records=rows,events=[]))
    with TestClient(create_app(cfg,repo=repo)) as client:
        client.headers.update({'Origin':cfg.app_base_url,'X-CSRF-Token':client.get('/api/bootstrap').json()['csrf']})
        login(client)
        filters = {'inspection_type':'안전보건모니터링'} if org_id=='ayf' else {}
        listing = client.get('/api/assessments',params=filters).json()
        assert len(listing['items']) == (2 if filters else 3)
        for item in listing['items']:
            assert item['before']['grade'] == org.policy.risk(5,3)['grade']
        args = dict(filters, keyword='Site1', order='high', expected=[{'id':'case-1','revision':1}])
        if filters:
            args['selection_version'] = listing['selection_version']
        for fmt in ['xlsx','pdf','hwpx']:
            path = job(client,dict(args,format=fmt))
            response = client.get(path+'/download')
            assert response.status_code == 200
            assert org.short_name+'_' in unquote(response.headers['Content-Disposition'])
            data = io.BytesIO(response.content)
            if fmt=='xlsx':
                sheet = load_workbook(data).active
                assert len(sheet._images)==1
                text = ' '.join(str(x.value) for x in sheet[2])
            elif fmt=='pdf':
                pages = PdfReader(data).pages
                assert len(pages)==2 and pages[1].images
                text = pages[1].extract_text()
            else:
                doc = ElementTree.fromstring(zipfile.ZipFile(data).read('Contents/section0.xml'))
                assert len(doc.findall('.//{*}pic'))>=2
                text = ''.join(doc.itertext())
            assert 'Site1' in text and 'Site0' not in text and 'Site2' not in text
            if filters:
                assert '안전보건모니터링' in text.replace(' ', '')
        if filters:
            rows[1]['inspection_type']='상시 안전점검'
        else:
            rows[1]['revision']+=1
        repo._write(dict(records=rows,events=[]))
        assert client.get(path+'/download').status_code == 409
        assert client.post('/api/report-jobs',json=dict(args,format='pdf')).status_code==409
