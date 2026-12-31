"use client";

import {useEffect, useRef, useState} from "react";
import {ArrowUpRight, Images, LayoutGrid, List, Search, X} from "lucide-react";
import {Surface} from "./focus-tools";
import {LoadingPhoto} from "./loading-photo";
import type {Assessment} from "./page";

export type View = "cards" | "rows";
export const orders = { latest:"최신순", high:"점수 높은순", low:"점수 낮은순" };
export type Selection = {keyword:string; order:keyof typeof orders};
export const defaults: Selection = {keyword:"",order:"latest"};

function cmp(a:string,b:string){return a<b?-1:a>b?1:0}
const fold=(s:string)=>s.normalize("NFC").toLowerCase();
export function displayRecords(items:Assessment[],selection:Selection|null){
  const needle=fold(selection?.keyword.trim()||"");
  const order=selection?.order;
  return items.filter(r=>!needle||[r.before.location,r.before.scenario].some(t=>fold(t||"").includes(needle)))
    .sort((a,b)=>{
      const delta=(a.after||a.before).score-(b.after||b.before).score;
      if(delta && (order==="high"||order==="low"))return order==="high"?-delta:delta;
      return (order?-1:1)*cmp(a.created_at,b.created_at)||cmp(a.id,b.id);
    });
}

export function ViewSwitch({view,change}:{view:View;change:(v:View)=>void}){
  return <div className="view-switch" role="group" aria-label="목록 보기 방식">
    <button type="button" aria-pressed={view==="cards"} onClick={()=>change("cards")}><LayoutGrid size={16}/>카드형</button>
    <button type="button" aria-pressed={view==="rows"} onClick={()=>change("rows")}><List size={17}/>목록형</button>
  </div>
}

export function SearchTools({selection,change,report,count,disabled}:{
  selection:Selection;change:(v:Selection)=>void;report?:()=>void;count:number;disabled:boolean
}){
  return <div className="search-tools">
    <div className="work-search"><Search size={17} aria-hidden/>
      <input aria-label="위험요인 검색" type="search" maxLength={100} placeholder="장소·위험상황 검색"
        value={selection.keyword} onChange={e=>change({...selection,keyword:e.target.value})}/>
    </div>
    <select aria-label="평가 정렬" value={selection.order} onChange={e=>change({...selection,order:e.target.value as Selection["order"]})}>
      {Object.entries(orders).map(([k,v])=><option key={k} value={k}>{v}</option>)}
    </select>
    {report&&<button type="button" className="text-button" disabled={disabled||!count} onClick={report}>검색 결과로 보고서 작성<ArrowUpRight size={16}/></button>}
  </div>
}

export function ReportSelection({selection,clear}:{selection:Selection;clear:()=>void}){
  return <div className="report-selection">
    <strong>검색 결과</strong><span>{selection.keyword.trim()||"전체 검색"} · {orders[selection.order]}</span>
    <button className="text-button" onClick={clear}><X size={15}/>검색 조건 해제</button>
  </div>
}

export function photosOf(r:Assessment){
  return [
    ...(r.photo_urls?.length?r.photo_urls:[r.photo_url]).filter(Boolean).map((url,i)=>({url,alt:"개선 전 "+(i+1)})),
    ...(r.after?.photo_url?[{url:r.after.photo_url,alt:"개선 후"}]:[])
  ];
}
export function ComparePhotos({record,close}:{record:Assessment;close:()=>void}){
  const photos=photosOf(record);
  const [index,setIndex]=useState(0);
  const before=photos.filter(p=>p.alt!=="개선 후");
  const after=photos.find(p=>p.alt==="개선 후");
  const pair=after&&before.length?[before[index],after]:photos;
  return <Surface title={record.before.location+" · 현장사진"} kind="zoom" close={close}>
    <div className="photo-compare">
      {before.length>1&&after&&<div className="view-switch">{before.map((p,i)=>
        <button key={i} aria-pressed={i===index} onClick={()=>setIndex(i)}>{p.alt}</button>)}</div>}
      <div className="photo-pair">{pair.map(p=><figure key={p.alt}><figcaption>{p.alt}</figcaption>
        <LoadingPhoto url={p.url} alt={p.alt+" 현장 사진"} zoom/></figure>)}</div>
    </div>
  </Surface>
}

export function PhotoCount({record,open,disabled}:{record:Assessment;open:()=>void;disabled:boolean}){
  const count=photosOf(record).length;
  return count?<button className="photo-count" type="button" disabled={disabled}
    aria-label={record.before.location+" 사진 "+count+"장 보기"} title="사진 확대 및 비교" onClick={open}>
    <Images size={15}/>{count}</button>:null;
}

export function useListPosition(view:View,drawer:boolean,items:Assessment[],visible:boolean,filterKey:string){
  const box=useRef<HTMLDivElement>(null);
  const anchor=useRef({id:"",index:0});
  const positions=useRef({cards:0,rows:0,drawer:0});
  const mode=drawer?"drawer":view;
  const pending=useRef(false);
  const [recent,setRecent]=useState("");
  const remember=(id:string)=>{
    anchor.current={id,index:Math.max(0,items.findIndex(r=>r.id===id))};
  };
  const restore=()=>{pending.current=true};
  useEffect(()=>{
    positions.current={cards:0,rows:0,drawer:0};
    if(box.current)box.current.scrollTop=0;
  },[filterKey]);
  useEffect(()=>{
    if(!visible||!box.current)return;
    const node=box.current;
    const frame=requestAnimationFrame(()=>{
      node.scrollTop=positions.current[mode];
      if(!drawer && !pending.current)return;
      const {id,index}=anchor.current;
      const target=items.find(r=>r.id===id)??items[Math.min(index,items.length-1)];
      if(!target)return;
      const row=node.querySelector<HTMLButtonElement>('[data-record="'+CSS.escape(target.id)+'"]');
      if(!row)return;
      row.focus({preventScroll:true});
      row.scrollIntoView({block:"nearest",inline:"nearest"});
      if(!drawer){pending.current=false;setRecent(target.id);}
    });
    return ()=>cancelAnimationFrame(frame);
  },[mode,visible,items.length,filterKey]);
  useEffect(()=>{if(recent){const t=setTimeout(()=>setRecent(""),2200);return()=>clearTimeout(t)}},[recent]);
  return {box,remember,restore,recent,scroll:(top:number)=>{positions.current[mode]=top}};
}
