"""Short-lived, authenticated KYWA save envelopes. Only encrypted bytes leave this boundary."""
import json
import secrets
import threading
from collections import OrderedDict
import time
from typing import Literal
from fastapi import HTTPException
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from .inspection import TYPES
from .domain import ActionRequest, PlanRequest, StrictModel, SubmitRequest, digest, now

TTL = 24 * 3600
MAX_SIZE = 10 * 1024 * 1024


class PrepareSave(StrictModel):
    kind: Literal["submit", "actions", "plan"]
    record_id: str = ""
    data: SubmitRequest | ActionRequest | PlanRequest


def check_draft(draft):
    if draft.get("superseded") or draft.get("invalidated"):
        raise HTTPException(409, "사진 또는 현장 조건이 변경되었습니다. 최신 분석 결과를 사용하세요.")


def prepare(req, draft, org, actor):
    kind, data = req.kind, req.data
    if not isinstance(data, {"submit": SubmitRequest, "actions": ActionRequest, "plan": PlanRequest}[kind]):
        raise HTTPException(422, "저장할 항목을 확인하세요.")
    check_draft(draft)
    if (kind == "submit") != (req.record_id == ""):
        raise HTTPException(422, "저장 대상을 확인하세요.")
    packet = dict(kind=kind, record_id=req.record_id, data=data.model_dump(), actor=actor,
                  created_at=now(), expires=int(time.time())+TTL, prompt=org.prompt_version)
    if kind == "submit":
        org.name_value(data.submitter_name)
        if org.id == "ayf" and data.inspection_type not in TYPES:
            raise HTTPException(422, "점검 구분을 선택해 주세요.")
        if org.id != "ayf" and data.inspection_type:
            raise HTTPException(422, "이 기관에서 사용하지 않는 점검 구분입니다.")
        if draft.get("type") != "initial":
            raise HTTPException(422, "제출할 평가를 확인하세요.")
        indexes = [x.index for x in data.items]
        if len(set(indexes)) != len(indexes) or max(indexes) >= len(draft["items"]):
            raise HTTPException(422, "선택 항목을 확인하세요.")
        # Use only the processed images that were used by the analysis. No original bytes,
        # rotation bases, raw name, observations cache, or unrelated session data.
        packet.update(facility=draft["facility"], department=draft["department"],
                      policy=draft["policy_snapshot"], description=draft.get("description",""),
                      items=[{**draft["items"][x.index], **x.model_dump(exclude={"index"})} for x in data.items])
        packet["photos"] = draft.get("photos") or ([draft["photo"]] if draft.get("photo") else [])
        packet["body_hash"] = digest(data.model_dump(exclude=set() if data.inspection_type else {"inspection_type"}))
    else:
        packet["body_hash"] = digest(data.model_dump())
        packet["photos"] = []
        if kind == "actions":
            if (draft.get("type") != "after" or draft.get("record_id") != req.record_id
                    or draft.get("revision") != data.revision):
                raise HTTPException(409, "재평가 대상과 버전을 확인하세요.")
            packet.update(result=draft["result"], text=draft["text"])
            if draft.get("photo"):
                packet["photos"] = [draft["photo"]]
    return packet


class Recovery:
    def __init__(self, settings):
        key = HKDF(algorithm=hashes.SHA256(), length=32, salt=None,
                   info=b'KYWA/browser-save/v1').derive(settings.session_secret.encode())
        self.cipher = AESGCM(key)
        self.lock = threading.Lock()
        self.prepared = OrderedDict()
        self.namespace = digest([settings.organization_id, settings.spreadsheet_id,
                                 settings.drive_folder_id, settings.app_base_url])

    def scope(self, owner):
        return digest([self.namespace, owner])

    def ticket(self,packet,scope):
        """Reuse the already-processed photos in RAM on the first attempt only.
        A cold worker will instead verify the encrypted browser copy."""
        with self.lock:
            token = secrets.token_hex(16)
            while self.prepared and (len(self.prepared)>=20 or
                    next(iter(self.prepared.values()))[0]<=time.monotonic()):
                self.prepared.popitem(last=False)
            self.prepared[(scope,token)]=(time.monotonic()+60,packet)
            return token

    def take(self,scope,token):
        with self.lock:
            entry=self.prepared.pop((scope,token),None)
        if not entry or entry[0]<=time.monotonic():
            raise HTTPException(410,"보관된 자료로 다시 연결합니다.")
        return entry[1]

    def seal(self, packet, scope):
        images = packet["photos"]
        head = json.dumps({**packet, "photos": [len(p) for p in images]},
                          ensure_ascii=False, separators=(",", ":")).encode()
        if len(head) + sum(map(len,images)) + 32 > MAX_SIZE:
            raise HTTPException(413, "임시 보관 용량을 초과했습니다. 사진 용량을 줄여 주세요.")
        nonce = secrets.token_bytes(12)
        return nonce + self.cipher.encrypt(nonce, b"".join([len(head).to_bytes(4,"big"),head,*images]), scope.encode())

    def open(self, blob, scope):
        if not 32 < len(blob) <= MAX_SIZE:
            raise HTTPException(422, "임시 보관 파일의 크기를 확인하세요.")
        try:
            raw = self.cipher.decrypt(blob[:12], blob[12:], scope.encode())
        except InvalidTag:
            raise HTTPException(403, "이 브라우저 세션에서 만든 임시자료만 복원할 수 있습니다.") from None
        pos = 4 + int.from_bytes(raw[:4],"big")
        packet = json.loads(raw[4:pos])
        if packet["expires"] <= time.time():
            raise HTTPException(410, "임시 보관 기간이 지났습니다. 제출 여부부터 확인하세요.")
        photos = []
        for size in packet["photos"]:
            photos.append(raw[pos:pos+size])
            pos += size
        packet["photos"] = photos
        return packet


def preview(packet):
    lines = []
    if packet["kind"] == "submit":
        lines.append(" · ".join(x for x in (packet["facility"], packet["department"],
                                             packet["data"].get("inspection_type")) if x))
        for item in packet["items"]:
            lines.extend([item["location"], item["scenario"], item["solution"],
                          f'{item["score"]}점 · {item["grade"]}'])
    elif packet["kind"] == "actions":
        lines.extend([packet["text"], f'빈도 {packet["data"]["p"]} · 강도 {packet["data"]["s"]}', "조치완료" if packet["data"]["complete"] else "조치 중"])
    else:
        lines.extend([packet["data"]["text"],packet["data"]["due_date"]])
    return dict(lines=lines, photos=len(packet["photos"]), created=packet["created_at"])
