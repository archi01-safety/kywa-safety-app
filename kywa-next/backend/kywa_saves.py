"""Single Render worker. Separate Drive I/O from the serialized, recoverable Sheets commit."""
import logging
import threading
import time
import uuid
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Callable

from fastapi import HTTPException
from googleapiclient.errors import HttpError

from .domain import digest, now
from .organization import record_policy
from .repository import SheetsRepository
from .save_batch import append_group, edit_group, read_store
from .sheet_sync import SyncError
from .storage_metrics import phase, submission_metrics

log = logging.getLogger("kywa")


@dataclass
class Work:
    packet: dict
    owner: str
    authorize: Callable
    future: Future = field(default_factory=Future)
    message: str = "제출번호와 저장 여부를 확인하고 있습니다"
    start: float = field(default_factory=time.monotonic)
    files: list = field(default_factory=list)
    facility: str = ""
    upload_ms: int = 0

    @property
    def key(self):
        return self.packet["data"]["request_id"]

    @property
    def signature(self):
        p=self.packet
        return digest([self.owner,p["actor"],p["kind"],p["record_id"],p["body_hash"]])


class SaveQueue:
    def __init__(self,repo,drive,org,writer_gate,storage_ready,totals=None):
        self.totals = totals
        self.repo, self.drive, self.org = repo,drive,org
        self.gate,self.storage_ready=writer_gate,storage_ready
        self.guard=threading.Condition()
        self.work={}
        self.queues={"check":[],"submit":[],"edits":[]}
        self.writer=ThreadPoolExecutor(max_workers=1,thread_name_prefix="save-sheet")
        self.photos=ThreadPoolExecutor(max_workers=2,thread_name_prefix="save-photo")

    def close(self):
        self.photos.shutdown(wait=True)
        self.writer.shutdown(wait=True)

    def progress(self,key,owner):
        with self.guard:
            job=self.work.get(key)
            return job.message if job and job.owner==owner else ""

    def run(self,job):
        with self.guard:
            prior=self.work.get(job.key)
            if prior:
                if prior.signature != job.signature:
                    raise HTTPException(409,"이미 처리 중인 요청번호입니다.")
                future=prior.future
            else:
                # A second editor of the same row must refresh first. Do not stage
                # their image in Drive while the first edit is still in flight.
                target=job.packet["record_id"]
                if target and any(w.packet["record_id"]==target and not w.future.done()
                                  for w in self.work.values()):
                    raise HTTPException(409,"다른 조치를 저장 중입니다. 임시본을 보관했습니다. 저장이 끝나면 해당 평가를 확인하세요.")
                if len(self.work)>=20 or sum(len(pic) for j in [job,*self.work.values()] for pic in j.packet["photos"])>64*1024**2:
                    raise HTTPException(429,"저장 요청이 많습니다. 잠시 후 같은 요청으로 계속하세요.")
                self.work[job.key]=job
                future=job.future
                self._enqueue("check",job)
        try:
            return future.result()
        finally:
            if not prior:
                with self.guard:
                    self.work.pop(job.key,None)
                    self.guard.notify_all()
                log.info("save_ms=%d drive_ms=%d success=%s",
                         round((time.monotonic()-job.start)*1000),job.upload_ms,future.exception() is None)

    def _enqueue(self,stage,job):
        # Caller holds guard. Never hold it while waiting for Drive, Sheets or a result.
        items=self.queues[stage]
        items.append(job)
        self.guard.notify_all()
        if len(items)==1:
            self.writer.submit(self._drain,stage)

    def _drain(self,stage):
        # One short arrival window for simultaneous clicks. Don't hold the repository lock.
        with self.guard:
            queue=self.queues[stage]
            if stage=="check":
                self.guard.wait_for(lambda:len(queue)>=10,timeout=.12)
            else:
                # Staggered photo transfers finish at different times. Pair them without
                # delaying a single user or waiting indefinitely on a slow second upload.
                def ready():
                    return len(queue)>=2 or not any(
                        not w.future.done() and w is not queue[0] and
                        (w.packet["kind"]=="submit")== (stage=="submit")
                        for w in self.work.values())
                self.guard.wait_for(ready,timeout=2.8)
            n=12 if stage=="check" else 4
            items=queue[:n]
            del queue[:n]
            if queue:
                self.writer.submit(self._drain,stage)
        self._process(stage,items)

    def _process(self,stage,items):
        started=time.monotonic()
        try:
            with submission_metrics(), self.gate, self.repo.lock:
                log.info("save_group stage=%s count=%d lock_wait_ms=%d",
                         stage,len(items),round((time.monotonic()-started)*1000))
                self.storage_ready()
                self._batch(stage,items)
        except Exception as error:
            # Split explicitly rejected atomic batches only. On uncertain transport
            # errors, the next attempt must read the durable receipts first.
            remaining=[job for job in items if not job.future.done()]
            if isinstance(error,HttpError) and error.resp.status==400 and len(remaining)>1 and stage!="check":
                mid=len(remaining)//2
                self._process(stage,remaining[:mid])
                self._process(stage,remaining[mid:])
            else:
                for job in remaining:
                    job.future.set_exception(error)

    def _upload(self,job):
        try:
            p=job.packet
            started=time.monotonic()
            with submission_metrics(),phase("photo"):
                for n,picture in enumerate(p["photos"],1):
                    job.message=f'처리 사진 {n}/{len(p["photos"])}장을 저장하고 있습니다'
                    key=job.key if n==1 else job.key+f"-{n}"
                    job.files.append(self.drive.put_photo(picture,key,job.facility,p["created_at"],
                                     after=p["kind"]=="actions",binding=job.signature))
            job.upload_ms=round((time.monotonic()-started)*1000)
            job.message="평가표에 기록할 순서를 기다리고 있습니다"
            with self.guard:
                self._enqueue("submit" if p["kind"]=="submit" else "edits",job)
        except Exception as error:
            job.future.set_exception(error)

    def _batch(self,stage,items):
        repo=self.repo
        store=read_store(repo) if isinstance(repo,SheetsRepository) else None
        if store:
            records,issues=store.sync()
            entries=store.g.entries()
        else:
            records,issues,entries=repo.records(),[],{}
        current={r["id"]:r for r in records}
        actions={e["id"]:e for e in repo.events()} if not store else {}
        conflicts={r["id"] for r in issues}
        reserved=set()
        prepared=[]
        for job in items:
            p=job.packet
            try:
                if stage!="check":
                    job.message="평가표와 저장 기록을 확인하고 있습니다"
                row=current.get(p["record_id"])
                job.authorize(row)
                if p["kind"]=="submit":
                    prev=entries.get(("request",job.key))
                    prior=(prev[1]["records"] if prev and prev[1].get("version")==2 else
                           [r for r in records if r.get("operation_id")==job.key])
                    if prior:
                        if any(r.get("submit_hash")!=p["body_hash"] or r.get("submit_owner")!=job.owner for r in prior):
                            raise HTTPException(409,"같은 제출번호로 다른 내용을 저장할 수 없습니다.")
                        if any(r["id"] not in current and r["id"] not in conflicts for r in prior):
                            raise SyncError("row_deleted","제출 후 관리자가 삭제한 평가입니다.")
                        job.future.set_result({"ids":[r["id"] for r in prior],"replayed":True})
                        continue
                    job.facility=p["facility"]
                else:
                    if p["record_id"] in conflicts:
                        raise HTTPException(409,"시트에서 수정된 평가의 입력값을 확인하세요.")
                    if not row:
                        raise HTTPException(409,"원래 평가를 찾지 못했습니다. 목록을 확인하세요.")
                    edit=entries.get(("edit",job.key))
                    event=actions.get(job.key)
                    if edit:
                        if edit[1]["state"]!="committed":
                            raise HTTPException(409,"기존 조치가 변경되었습니다. 평가를 다시 확인하세요.")
                        event=edit[1]["events"][0]
                    if event:
                        if (event["record_id"]!=row["id"] or event.get("body_hash")!=p["body_hash"]
                                or event.get("actor")!=p["actor"]):
                            raise HTTPException(409,"같은 요청번호로 다른 내용을 저장할 수 없습니다.")
                        job.future.set_result({"item":row,"replayed":True})
                        continue
                    if row["revision"]!=p["data"]["revision"] or row["status"]=="완료" or row["id"] in reserved:
                        raise HTTPException(409,"평가가 변경되었습니다. 임시본의 내용을 확인하고 최신 평가에서 다시 진행하세요.")
                    job.facility=row["facility"]
                    if p["kind"]=="actions":
                        record_policy(row,self.org).risk(p["data"]["p"],p["data"]["s"])
                    if stage!="check":
                        reserved.add(row["id"])
                if stage=="check":
                    job.message="사진 저장 순서를 기다리고 있습니다"
                    self.photos.submit(self._upload,job)
                else:
                    change=self._initial(job) if stage=="submit" else self._action(job,row)
                    prepared.append((job,change))
            except Exception as error:
                job.future.set_exception(error)
        if not prepared:
            return
        failures={}
        if stage=="submit":
            if store:
                append_group(store,[(j.key,rs) for j,rs in prepared])
            else:
                repo.apply([r for _,rs in prepared for r in rs],[])
        else:
            if store:
                failures=edit_group(store,[pair for _,pair in prepared])
            else:
                repo.apply([r for _,(r,e) in prepared],[e for _,(r,e) in prepared])
        if self.totals is not None:
            if failures:
                self.totals.invalidate()
            else:
                for _, change in prepared:
                    for row in (change if stage=="submit" else [change[0]]):
                        current[row["id"]] = row
                self.totals.committed(current.values())
        for job,change in prepared:
            if job.key in failures:
                job.future.set_exception(failures[job.key])
            elif stage=="submit":
                job.future.set_result({"ids":[r["id"] for r in change],"replayed":False})
            else:
                job.future.set_result({"item":change[0],"replayed":False})

    def _initial(self,job):
        p=job.packet
        ids=[f["id"] for f in job.files]
        links=[f["view_url"] for f in job.files]
        return [dict(id=str(uuid.uuid5(uuid.UUID(job.key),str(item["index"]))),
                     created_at=job.files[0]["created_at"] if ids else p["created_at"],
                     facility=p["facility"],department=p["department"],before=before,after=None,
                     photo_id=ids[0] if ids else "",photo_ids=ids,photo_view_urls=links,
                     photo_view_url=links[0] if links else "",organization_id=self.org.id,
                     **({"inspection_type":p["data"]["inspection_type"]} if self.org.id=="ayf" else {}),
                     submitter_name=p["data"]["submitter_name"],prompt_version=p["prompt"],
                     policy_snapshot=p["policy"],policy=p["policy"]["version"],status="접수",
                     revision=1,operation_id=job.key,submit_hash=p["body_hash"],submit_owner=job.owner)
                for item,before in zip(p["data"]["items"],p["items"],strict=True)]

    def _action(self,job,row):
        p=job.packet
        d=p["data"]
        updated={**row,"revision":row["revision"]+1}
        event=dict(id=job.key,record_id=row["id"],at=now(),actor=p["actor"],body_hash=p["body_hash"])
        if p["kind"]=="plan":
            plan=dict(text=d["text"],due_date=d["due_date"],created_at=p["created_at"],actor=p["actor"])
            updated.update(plan=plan,status="조치예정")
            event.update(plan=plan,text=d["text"],kind="조치계획")
        else:
            policy=record_policy(row,self.org)
            photo=job.files[0] if job.files else {}
            result=p["result"]
            after=dict(**policy.risk(d["p"],d["s"]),text=p["text"],actor=p["actor"],
                       created_at=photo.get("created_at",p["created_at"]),photo_id=photo.get("id",""),
                       photo_view_url=photo.get("view_url",""),policy=policy.version,
                       policy_snapshot=policy.model_dump(),prompt_version=p["prompt"],
                       rationale=result["rationale"],ai_result=result)
            if "_internal_risk" in result:
                after["_internal_risk"]=result["_internal_risk"]
            updated.update(after=after,status="완료" if d["complete"] else "조치 중")
            event.update(after=after,text=p["text"],kind="완료" if d["complete"] else "조치 저장")
        return updated,event
