import io
from zipfile import ZipFile
from xml.etree import ElementTree as ET

from openpyxl import load_workbook
from pypdf import PdfReader
from backend import inspection, report_layout, report_semantic
from backend.config import Settings
from backend.excel_kywa import create_excel
from backend.report_model import compose
from backend.services import AIService
from backend.sheet_sync import fingerprint
from backend.tests.test_report_photos_v11 import records, store


def test_empty_extension_preserves_old_row_identity():
    for photo in ("", "https://drive.google.com/file/d/fixture/view"):
        original = [""] * 19 + [photo]
        assert fingerprint(original) == fingerprint(original + [""])
        assert fingerprint(original) != fingerprint(original + [inspection.TYPES[0]])


def test_ayf_three_report_formats():
    cfg = Settings(_env_file=None,organization_id="ayf")
    data = records(cfg,3)
    for row, kind in zip(data, inspection.TYPES):
        row["inspection_type"] = kind
    photos = report_semantic.Photos(data,store())
    model = compose(data,AIService(cfg),org=cfg.organization)
    inspection.annotate_report(model,data,"")
    summary=model["facts"]["inspection_summary"]
    assert all(name+" 1건" in summary for name in (*inspection.TYPES,inspection.UNCLASSIFIED))
    sheet=load_workbook(io.BytesIO(create_excel(data,store(),cfg.organization))).active
    assert sheet["B1"].value == "점검 구분"
    assert [sheet.cell(i,2).value for i in (2,3,4)] == list(inspection.TYPES)+["미분류"]
    assert len(sheet._images)==9 and sheet.page_setup.fitToWidth==1
    pdf=PdfReader(io.BytesIO(report_layout.pdf(report_layout.build(model,data,photos))))
    assert len(pdf.pages)==3 and summary in pdf.pages[0].extract_text()
    hwpx=ZipFile(io.BytesIO(report_semantic.hwpx(model,photos)))
    doc=ET.fromstring(hwpx.read("Contents/section0.xml"))
    body="".join(doc.itertext())
    assert summary in body
    for i,detail in enumerate(model["details"]):
        assert detail["inspection_marks"] in body
        assert detail["inspection_marks"] in pdf.pages[1+i//2].extract_text()
    assert len(doc.findall(".//{*}pic"))==10
