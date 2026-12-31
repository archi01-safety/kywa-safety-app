"""Shared Render save path. Writes the same v2 receipts that Store.sync can recover after a restart."""
from .compact_storage import clean
from .domain import now, HISTORY_HEADERS
from .sheet_sync import (CONFIG, NOTE, GoogleRows, Store, SyncError, blank,
                         fingerprint, padded, visible)


class BatchRows(GoogleRows):
    def snapshot(self, **kwargs):
        self.last_snapshot = super().snapshot(**kwargs)
        return self.last_snapshot


def read_store(repo):
    rows = BatchRows.for_listing(repo, writing=True)
    if rows is None:
        raise SyncError("sheet_schema","평가표와 관리 정보를 확인하세요.")
    return Store(repo, rows)


def append_group(store, groups):
    """One durable receipt per request. Never infer row numbers from the old row count."""
    g = store.g
    template = g.entries()[CONFIG][1]["formats"]
    appended, receipts, tokens = [], [], {}
    for op, records in groups:
        appended.extend(store.append_rows(op, records, template))
        receipts.append(("request",op,dict(version=2,state="appending",at=now(),
                                          records=[clean(r) for r in records])))
        for r in records:
            tokens[NOTE+op+":"+r["id"]] = r
    g.save(receipts,extra=[{"appendCells":dict(sheetId=g.sheet_id,rows=appended,
                                              fields="userEnteredValue,userEnteredFormat,note")}])
    # Bind by temporary notes. The exact hidden row indexes also come from this read.
    check = read_store(store.repo)
    rows, ids, notes, _ = check._snapshot()
    indexes = {token:i for i,token in notes.items() if token in tokens}
    if (len(indexes)!=len(tokens) or sum(t in tokens for t in notes.values())!=len(tokens) or
            any(r["id"] in ids or blank(rows[indexes[t]]) for t,r in tokens.items())):
        raise SyncError("append_ambiguous","추가된 행이 이동하거나 변경되었습니다. 같은 요청으로 다시 확인하세요.")
    check.g.batch([check.g.bind(r["id"],indexes[token]) for token,r in tokens.items()])
    rows, ids, notes, _ = check._snapshot()
    commits, positions = [], []
    for token,r in tokens.items():
        loc = ids.get(r["id"])
        if not loc or notes.get(loc["row"])!=token or blank(rows[loc["row"]]):
            raise SyncError("append_ambiguous","행 연결을 다시 확인해야 합니다. 같은 요청으로 재시도하세요.")
        positions.append(loc["row"])
        baseline=visible(r)
        commits.append(("record",r["id"],dict(record=clean(r),source_values=baseline,
                                             hash=fingerprint(baseline),**loc)))
    commits.extend((kind,op,{**journal,"state":"committed"}) for kind,op,journal in receipts)
    # Completing the receipts, clearing notes and expanding the table are atomic.
    check.g.save(commits,extra=check.g.finish_requests(rows,positions))


def edit_group(store, changes):
    """At most one edit per assessment. Preserve row metadata targeting and conflict detection."""
    entries = store.g.entries()
    if store.g._history_header != HISTORY_HEADERS:
        raise SyncError("history_schema","조치이력 탭을 확인하세요.")
    pending=[]
    for updated,event in changes:
        key=updated["id"]
        entry=entries[("record",key)][1]
        before=padded(entry["source_values"])
        target=before.copy()
        encoded=visible(updated)
        edits={i:encoded[i] for i in range(13,18) if encoded[i]!=before[i]}
        for col,value in edits.items():
            target[col]=value
        pending.append(("edit",event["id"],dict(state="pending",id=key,before=before,
                       after=target,edits=edits,value={**entry,"record":clean(updated)},events=[event])))
    store.g.save(pending)
    check=read_store(store.repo)
    rows, ids, _, _=check._snapshot()
    patches=[]
    for _,op,j in pending:
        loc=ids.get(j["id"])
        if (loc and loc["row"]<len(rows) and j["edits"] and
                fingerprint(rows[loc["row"]])==fingerprint(j["before"])):
            patches.append(check.g.patch_request(loc["metadata_id"],j["edits"]))
    if patches:
        check.g.api.values().batchUpdateByDataFilter(spreadsheetId=check.g.sid,
            body={"valueInputOption":"RAW","data":patches}).execute()
        rows,ids,_,_=check._snapshot()
    commits,events,failed=[],[],{}
    for kind,op,j in pending:
        loc=ids.get(j["id"])
        if not loc or loc["row"]>=len(rows) or blank(rows[loc["row"]]):
            state="deleted"
            failed[op]=SyncError("row_deleted","평가가 삭제되었습니다. 작성 내용은 유지됩니다.")
        elif fingerprint(rows[loc["row"]])!=fingerprint(j["after"]):
            state="conflict"
            failed[op]=SyncError("row_conflict","시트에서 수정된 내용이 있습니다. 해당 평가를 확인하세요.")
        else:
            state="committed"
            commits.append(("record",j["id"],{**j["value"],**loc,"source_values":j["after"],
                                               "hash":fingerprint(j["after"])}))
            events.extend(j["events"])
        commits.append((kind,op,{**j,"state":state}))
    check.g.save(commits,events)
    return failed
