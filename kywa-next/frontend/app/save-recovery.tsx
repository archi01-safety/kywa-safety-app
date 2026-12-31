"use client";
import {useCallback, useEffect, useState} from "react";
import {requestApi, RequestError} from "./request-api";
import {Surface} from "./focus-tools";
import {waitForCheck} from "./progress-timing";
import {LoadingScene} from "./loading-scene";

type Kind="submit"|"actions"|"plan";
type Entry={id:string; scope:string; kind:Kind; until:number; blob:Blob};
type Summary={created:string; lines:string[]; photos:number};
const labels={submit:"위험성평가",actions:"개선조치",plan:"조치계획"};
const ttl=24*60*60*1000;
const dbName="kywa-sealed-saves-v1";

// Resolve only when IndexedDB has actually committed. An aborted transaction must
// never allow a write to start without its recovery material.
async function store<T>(work:(table:IDBObjectStore)=>IDBRequest<T>):Promise<T>{
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    const open=indexedDB.open(dbName,1);
    open.onupgradeneeded=()=>open.result.createObjectStore("saves",{keyPath:"id"});
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>resolve(open.result);
  });
  try{
    return await new Promise<T>((resolve,reject)=>{
      const tx=db.transaction("saves","readwrite");
      const query=work(tx.objectStore("saves"));
      tx.oncomplete=()=>resolve(query.result);
      tx.onabort=()=>reject(tx.error);
    });
  }finally{db.close();}
}
const drop=(id:string)=>store(s=>s.delete(id));
async function pending(scope:string):Promise<Entry[]>{
  const all:Entry[]=await store(t=>t.getAll());
  await Promise.all(all.filter(x=>x.until<=Date.now()).map(x=>drop(x.id)));
  return all.filter(x=>x.scope===scope&&x.until>Date.now());
}
function form(entry:Entry){
  const body=new FormData();
  body.set("file",entry.blob,"save.bin");
  return body;
}

export function useSaveRecovery(scope:string,csrf:string,adaptive=false){
  const [entries,setEntries]=useState<Entry[]>([]);
  const [progress,setProgress]=useState("");
  const [warning,setWarning]=useState("");
  const [review,setReview]=useState<{entry:Entry;info:Summary}|null>(null);
  const [deleting,setDeleting]=useState<Entry|null>(null);
  const refresh=useCallback(async()=>{
    if(!scope){setEntries([]);return;}
    try{setEntries(await pending(scope));}
    catch{setWarning("브라우저에서 임시 보관함을 열 수 없습니다. 이 사이트의 저장 공간을 확인하세요.");}
  },[scope]);
  useEffect(()=>{
    if(!scope)return;
    void refresh();
    const check=()=>{if(!document.hidden)void refresh();};
    const timer=setInterval(check,60000);
    document.addEventListener("visibilitychange",check);
    return ()=>{clearInterval(timer);document.removeEventListener("visibilitychange",check);};
  },[scope,refresh]);
  const clear=useCallback(async()=>{
    if(scope)await Promise.all((await pending(scope)).map(e=>drop(e.id)));
    setEntries([]);setReview(null);setDeleting(null);setWarning("");
  },[scope]);

  const commit=useCallback(async(entry:Entry,ticket?:string|null)=>{
    const base="/saves/"+entry.id;
    setWarning("");setReview(null);
    let timer:ReturnType<typeof setTimeout>|undefined;
    try{
      for(let attempt=0;;attempt++){
        setProgress("임시 보관 완료 · 저장 여부를 확인하고 있습니다");
        const abort=new AbortController();
        const poll=async()=>{
          try{
            const res=await requestApi(base+"/progress",undefined,csrf,abort.signal);
            const {message}=await res.json();
            if(!abort.signal.aborted&&message)setProgress(message);
          }catch{/* progress never determines the result */}
          if(!abort.signal.aborted){
            if(adaptive){
              await waitForCheck(document.hidden?12000:3300,abort.signal);
              if(!abort.signal.aborted)void poll();
            }else timer=setTimeout(poll,1500);
          }
        };
        timer=setTimeout(poll,adaptive?1350:700);
        let result:Response;
        try{
          if(ticket && attempt===0){
            const brief=new FormData();
            brief.set("ticket",ticket);
            try{result=await requestApi(base+"/commit",brief,csrf);}
            catch(error){
              if(!(error instanceof RequestError) || error.status!==410)throw error;
              result=await requestApi(base+"/commit",form(entry),csrf);
            }
          }else result=await requestApi(base+"/commit",form(entry),csrf);
          const saved=await result.clone().json();
          if(entry.kind==="submit"?!saved.ids?.length:!saved.item?.id)throw new Error("저장 결과를 확인하세요.");
        }catch(error){
          abort.abort();clearTimeout(timer);
          if(error instanceof RequestError && (error.retryable||error.status===429) && attempt<2){
            setProgress("저장이 지연되어 같은 요청으로 다시 확인합니다. 임시자료는 보관 중입니다.");
            await new Promise(resolve=>setTimeout(resolve,error.status===429?30000:2500*(attempt+1)));
            continue;
          }
          throw error;
        }finally{abort.abort();clearTimeout(timer);}
        try{await drop(entry.id);}catch{setWarning("저장은 완료됐습니다. 기기의 임시 보관함을 확인하세요.");}
        return result;
      }
    }finally{setProgress("");await refresh();}
  },[csrf,refresh,adaptive]);

  const save=useCallback(async(path:string,data:object&{request_id:string})=>{
    const parts=path.split("/");
    const kind=(parts[3]||"submit") as Kind;
    setProgress("제출 내용을 이 기기에 암호화해 보관하고 있습니다");
    try{
      const existing=await pending(scope);
      const same=existing.find(x=>x.id===data.request_id);
      if(same)return await commit(same);
      if(existing.length)throw new Error("먼저 임시 보관된 작업의 저장 결과를 확인해 주세요.");
      const response=await requestApi("/saves/prepare",{kind,record_id:parts[2]||"",data},csrf);
      const blob=await response.blob();
      if(blob.size<32||blob.type!=="application/octet-stream")throw new Error("임시 보관 자료를 확인할 수 없습니다. 입력은 유지됩니다.");
      const entry:Entry={id:data.request_id,scope,kind,until:Date.now()+ttl,blob};
      await store(t=>t.add(entry));
      return await commit(entry,response.headers.get("X-Save-Ticket"));
    }catch(e){
      if(e instanceof DOMException)throw new Error("기기 저장 공간이 부족하거나 차단되어 전송하지 않았습니다. 입력을 유지한 채 다시 시도하세요.");
      throw e;
    }finally{setProgress("");await refresh();}
  },[scope,csrf,commit,refresh]);

  function panel(locked:boolean,loggedIn:boolean,resume:(entry:Entry)=>void,discard:(id:string)=>void){
    if(!scope)return null;
    if(progress)return <div role="status" className="panel recovery-bar save-progress"><LoadingScene compact scene="submit"/><strong>{progress}</strong></div>;
    return <>
      {warning&&<p className="draft-conflict" role="alert">{warning}</p>}
      {entries.filter(e=>e.scope===scope).map(entry=>{
        const needsLogin=entry.kind!=="submit"&&!loggedIn;
        return <section className="panel recovery-bar" key={entry.id} aria-label="저장 확인이 필요한 작업">
          <div><strong>{labels[entry.kind]} 저장 확인이 필요합니다</strong>
          <p className="muted">{needsLogin?"담당자로 다시 로그인해 주세요.":"이 기기에서 최대 24시간 보관합니다. 이미 처리된 건은 다시 저장하지 않습니다."}</p></div>
          <button className="button secondary" disabled={locked||needsLogin} onClick={async()=>{
            try{setReview({entry,info:await (await requestApi("/saves/"+entry.id+"/review",form(entry),csrf)).json()});setWarning("");}
            catch(e){setWarning(e instanceof Error?e.message:"다시 로그인한 뒤 확인하세요.");}
          }}>내용 확인</button>
          <button className="button primary" disabled={locked||needsLogin} onClick={()=>resume(entry)}>이어서 저장하기</button>
          <button className="text-button" disabled={locked} onClick={()=>setDeleting(entry)}>임시본 삭제</button>
        </section>;
      })}
      {review&&<Surface kind="confirm" title="임시 보관한 내용" close={()=>setReview(null)}>
        <p>{review.info.created.replace("T"," ").slice(0,16)} · 처리 사진 {review.info.photos}장</p>
        <div className="recovery-copy">{review.info.lines.map((x,i)=><p key={i}>{x}</p>)}</div>
        <button className="button primary" onClick={()=>resume(review.entry)}>이어서 저장하기</button>
      </Surface>}
      {deleting&&<Surface kind="confirm" title="이 기기의 임시본을 삭제할까요?" close={()=>setDeleting(null)}>
        <p>임시본으로 복원할 수 없게 됩니다. 이미 접수된 전송이나 저장된 평가에는 영향을 주지 않습니다.</p>
        <div className="button-row"><button className="button secondary" onClick={()=>setDeleting(null)}>취소</button>
        <button className="button primary" onClick={async()=>{
          try{await drop(deleting.id);discard(deleting.id);setWarning("");await refresh();}
          catch{setWarning("임시본 삭제를 다시 시도해 주세요.");}setDeleting(null);
        }}>임시본 삭제 확인</button></div>
      </Surface>}
    </>;
  }
  return {save,commit,clear,panel,pending:entries.length>0,progress};
}
export type SaveEntry=Entry;
