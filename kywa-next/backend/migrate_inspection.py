"""Extend the AYF assessment table; never fill historical inspection types."""
import copy
import json
from datetime import datetime, timezone
from pathlib import Path

from .inspection import LABEL, TYPES
from .repository import SheetsRepository
from .sheet_schema import SheetSchemaError
from .sheet_sync import GoogleRows


def migrate(settings, apply=False, backup_dir="local-data/ayf-inspection-backups"):
    if settings.organization.id != "ayf":
        raise SheetSchemaError("AYF 평가표에서만 실행할 수 있습니다.")
    gateway = GoogleRows(SheetsRepository(settings))
    rows, identities, notes, _ = gateway.snapshot()
    entries = gateway.entries()
    if gateway.layout.inspection_type:
        return {"already_applied": True}
    if len(gateway.layout.header) != 18 or gateway.layout.header[-1] != "개선 전 사진 2":
        raise SheetSchemaError("기존 AYF 18열 머리글을 확인하세요.")
    if notes or any(kind in ("edit", "request") and v.get("state") in ("pending","appending")
                    for (kind,_),(_,v) in entries.items()):
        raise SheetSchemaError("진행 중인 저장 요청을 먼저 완료하세요.")
    api, sid, sheet_id = gateway.api, gateway.sid, gateway.sheet_id
    def snapshot():
        return api.get(spreadsheetId=sid,includeGridData=True).execute()
    data = snapshot()
    sheet = next(s for s in data["sheets"] if s["properties"]["sheetId"] == sheet_id)
    for block in sheet.get("data", []):
        for row in block.get("rowData", []):
            if any(c.get("userEnteredValue") or c.get("note") for c in row.get("values", [])[18:]):
                raise SheetSchemaError("S열 이후에 값이 있습니다. 기존 셀을 확인하세요.")
    if not apply:
        return {"old_width":18, "new_width":19}
    folder = Path(backup_dir)
    folder.mkdir(parents=True, exist_ok=True)
    backup = folder / (datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ") + ".json")
    backup.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    if snapshot() != data:
        raise SheetSchemaError("백업 중 시트가 변경되었습니다. 다시 확인하세요.")
    col = {"sheetId":sheet_id, "startColumnIndex":18, "endColumnIndex":19}
    condition = {"type":"ONE_OF_LIST","values":[{"userEnteredValue":v} for v in TYPES]}
    req = []
    if sheet["properties"]["gridProperties"]["columnCount"] < 19:
        req.append({"appendDimension":{"sheetId":sheet_id,"dimension":"COLUMNS","length":1}})
    req += [{"copyPaste":{"source":{**col,"startColumnIndex":1,"endColumnIndex":2},
                          "destination":col, "pasteType":"PASTE_FORMAT"}},
            {"updateCells":{"start":{"sheetId":sheet_id,"rowIndex":0,"columnIndex":18},
                            "rows":[{"values":[{"userEnteredValue":{"stringValue":LABEL}}]}],
                            "fields":"userEnteredValue"}}]
    tables = sheet.get("tables", [])
    for table in tables:
        rng = table["range"]
        if rng.get("startColumnIndex",0) != 0 or rng["endColumnIndex"] != 18:
            raise SheetSchemaError("평가 표 범위가 A:R과 다릅니다.")
        cols = copy.deepcopy(table["columnProperties"])
        cols.append({"columnIndex":18,"columnName":LABEL,"columnType":"DROPDOWN",
                     "dataValidationRule":{"condition":condition}})
        req.append({"updateTable":{"table":{"tableId":table["tableId"],"range":{**rng,"endColumnIndex":19},
                                             "columnProperties":cols},"fields":"range,columnProperties"}})
    if not tables:
        if sheet.get("basicFilter"):
            filt=sheet["basicFilter"]
            req.append({"setBasicFilter":{"filter":{**filt,"range":{**filt["range"],"endColumnIndex":19}}}})
        req.append({"setDataValidation":{"range":{**col,"startRowIndex":1},
                    "rule":{"condition":condition,"showCustomUi":True,"strict":True}}})
    req.append({"repeatCell":{"range":{**col,"startRowIndex":1},"cell":{"userEnteredFormat":{"horizontalAlignment":"CENTER"}},
                              "fields":"userEnteredFormat.horizontalAlignment"}})
    api.batchUpdate(spreadsheetId=sid,body={"requests":req}).execute()
    after=GoogleRows(gateway.repo)
    updated, ids, _, _=after.snapshot()
    if not after.layout.inspection_type or ids!=identities or [r[:20] for r in updated[1:]]!=rows[1:] or after.entries()!=entries:
        raise SheetSchemaError("이관 전후 행·사진·관리 정보 대조가 필요합니다.")
    return {"applied":True,"backup":str(backup)}


if __name__ == "__main__":
    import argparse
    from .config import Settings
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply",action="store_true")
    args=parser.parse_args()
    settings = Settings()
    settings.validate_runtime()
    print(migrate(settings,apply=args.apply))
