"use client";

import { useEffect, useState } from "react";
import { BarChart3, CheckCircle2, Building2 } from "lucide-react";
import {aborted} from "./request-api";
type Count = { name: string; count: number; color?: string };
type Summary = {
  year: number;
  years: number[];
  total: number;
  completed: number;
  facility_count: number;
  categories: Count[];
  facilities: Count[];
  departments?: Count[];
};
type Api = (path: string, body?: object | FormData,signal?:AbortSignal) => Promise<Response>;

export type OverviewSnapshot = {data: Summary; at: number; revision: number};

export function PublicOverview({ api, revision, snapshots,onLoading,adaptive=false }: { api: Api; revision: number; snapshots: Map<number, OverviewSnapshot>;onLoading?:(loading:boolean)=>void; adaptive?:boolean }) {
  const [year, setYear] = useState(new Date().getFullYear());
  const [, redraw] = useState(0);
  const saved = snapshots.get(year);
  const data = saved?.data;
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [updating,setUpdating] = useState(false);
  useEffect(() => {
    const resume = () => {
      const last = snapshots.get(year);
      if (document.visibilityState === "visible" && (!last || Date.now() - last.at >= 30_000)) {
        setRetry(value => value + 1);
      }
    };
    document.addEventListener("visibilitychange", resume);
    return () => document.removeEventListener("visibilitychange", resume);
  }, [year, snapshots]);
  useEffect(() => {
    let live = true;const controller=new AbortController(); setError("");setUpdating(false);
    const cached = snapshots.get(year);
    if (cached && cached.revision === revision && Date.now() - cached.at < 30_000) return;
    const refresh = Boolean(cached);
    const loadingTimer=setTimeout(()=>{if(!adaptive||!refresh)onLoading?.(true);},300);
    let timer:ReturnType<typeof setTimeout>|undefined;
    const load=async (attempt:number)=>{
      try{
        const response=await api(`/overview?year=${year}${refresh&&!adaptive?"&fresh=1&t="+Date.now():""}`,undefined,controller.signal);
        const current=await response.json();
        if(!live)return;
        const age=adaptive?Number(response.headers.get("X-Overview-Age")||0):0;
        snapshots.set(year,{data:current,at:Date.now()-age*1000,revision});
        redraw(i=>i+1);
        if(age>=30&&attempt<3){
          setUpdating(true);
          timer=setTimeout(()=>void load(attempt+1),1500*(attempt+1));
        }else{
          setUpdating(false);
          if(age>=30)setError("갱신 지연");
        }
      }catch(e){
        if(live&&!aborted(e)){setUpdating(false);setError(e instanceof Error?e.message:"갱신 실패");}
      }finally{clearTimeout(loadingTimer);if(live&&attempt===0)onLoading?.(false);}
    };
    void load(0);
    return () => { live = false;clearTimeout(timer);clearTimeout(loadingTimer);controller.abort();onLoading?.(false); };
  }, [api, year, revision, retry, snapshots, adaptive]);
  return <section className="public-overview" aria-labelledby="overview-title">
    <div className="section-top"><div><div className="eyebrow">SAFETY OVERVIEW</div><h2 id="overview-title">함께 만드는 안전 현황</h2><p className="muted">{data?.departments ? "담당 부서별 평가" : "시설별 참여"}와 위험요인 분포를 확인하세요. 평가항목 기준 집계입니다.</p></div><label className="year-filter">조회 연도<select value={year} onChange={e => setYear(Number(e.target.value))}>{(data?.years || [year]).map(y => <option key={y} value={y}>{y}년</option>)}</select></label></div>
    {saved && <small>마지막 조회 {new Date(saved.at).toLocaleTimeString("ko-KR")}</small>}
    {updating && <small role="status"> · 최신 집계 확인 중</small>}
    {error && data && <p role="status">갱신할 수 없어 마지막 조회 결과를 표시합니다. <button onClick={() => setRetry(v => v+1)}>다시 조회</button></p>}
    {error && !data ? <div className="panel overview-error" role="status"><p>현황을 불러오지 못했습니다.</p><button className="button secondary" onClick={() => setRetry(v => v + 1)}>다시 조회</button></div> : !data ? <p className="muted" role="status">현황을 불러오고 있습니다.</p> : <>
      <div className="overview-stats">{[{ title: "위험성평가 항목", count: data.total, unit: "건", icon: <BarChart3 size={22} /> }, { title: "참여 시설", count: data.facility_count, unit: "곳", icon: <Building2 size={22} /> }, { title: "개선조치 완료", count: data.completed, unit: "건", icon: <CheckCircle2 size={22} /> }].map(v => <div className="panel overview-stat" key={v.title}><span>{v.icon}{v.title}</span><strong>{v.count.toLocaleString()}<small>{v.unit}</small></strong></div>)}</div>
      <div className="overview-charts"><CountChart title="시설별 평가 현황" items={data.departments ?? data.facilities} total={data.total} /><CountChart title="위험요인 분류" items={data.categories} total={data.total} /></div>
    </>}
  </section>;
}

function CountChart({ title, items, total }: { title: string; items: Count[]; total: number }) {
  const max = Math.max(1, ...items.map(i => i.count));
  return <section className="panel count-chart"><h3>{title}</h3>{total ? <ul>{items.map(item => <li key={item.name}><div><span>{item.name}</span><strong>{item.count.toLocaleString()}건 <small>({Math.round(item.count / total * 100)}%)</small></strong></div><div className="count-track" aria-hidden="true"><i style={{ width: `${item.count / max * 100}%`, backgroundColor: item.color }} /></div></li>)}</ul> : <p className="muted">선택한 연도의 평가가 없습니다.</p>}</section>;
}
