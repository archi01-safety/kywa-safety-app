"use client";
import {nextCheck,waitForCheck} from "./progress-timing";
import {useSaveRecovery,type SaveEntry} from "./save-recovery";
import { prepareUpload } from "./prepare-upload";
import { LoadingScene, sceneFor } from "./loading-scene";
import {Surface,Feedback,Toast,CriteriaButton,EditorTabs,panes,type Pane} from "./focus-tools";
import {ComparePhotos, defaults, displayRecords, PhotoCount, photosOf, ReportSelection, SearchTools, useListPosition, ViewSwitch, type Selection, type View} from "./assessment-browser";
import {ListFilter,ChevronLeft} from "lucide-react";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDownToLine, ArrowRight, ArrowUpRight, Check, CheckCircle2, ChevronRight, ClipboardCheck, FileBarChart2, FileText, ImagePlus, LayoutDashboard, LockKeyhole, LogIn, LogOut, Mail, Phone, Plus, RotateCcw, Search, ShieldCheck, Sparkles, TriangleAlert, X } from "lucide-react";

import {PhotoPicker,type PreparedPhoto} from "./photo-picker";
import {LoadingPhoto} from "./loading-photo";
import {FactQuestions,type FactQuestion,type FactAnswer} from "./fact-questions";
import {LawReferences,type LawReference} from "./law-references";
import {requestApi,RequestError,aborted} from "./request-api";
import {ResumeGate} from "./resume-gate";
import { TechnicalSupport, DeveloperDialog } from "./technical-support";
import { SessionClock, type AuthSession } from "./session-clock";
import { SheetIssues, type SheetIssue } from "./sheet-issues";
import { ProgressDialog } from "./progress-dialog";
import { AssessmentResults } from "./assessment-results";
import { PublicOverview, type OverviewSnapshot } from "./public-overview";
import { Guides } from "./guides";
import { brand as defaultBrand, variables } from "./brand";
import { calculated, Criteria, type Policy, type Organization } from "./policy";
import { SubmitterNameInput } from "./submitter-name-input";
import { submissionName } from "./submitter-name";
import { ThemeToggle } from "./theme-toggle";
import { downloadName } from "./download-name";
import { appPath, authChannel } from "./base-path";

type User = { name: string; email: string; role: string; facilities: string[] };
type Bootstrap = { analysis_ceiling?:number; save_scope?:string; analysis_jobs?:boolean; auth_session?: AuthSession | null; organization: Organization; mode: string; auth_mode: "google" | "pin"; local_workspace: boolean; csrf: string; user: User | null; facilities: string[]; departments: string[]; policy: string; report_max_rows: number };
type Risk = { tone?: number; urgent?: boolean; p: number; s: number; score: number; grade: string };
type Before = Risk & { category: string; location: string; scenario: string; solution: string; law: string; law_references?: LawReference[] };
type After = Risk & { text: string; actor: string; created_at: string; photo_url?: string };
export type Assessment = { inspection_type?: string; submitter_name?: string; reassessment_policy: Policy | null; id: string; facility: string; department: string; created_at: string; before: Before; after: After | null; photo_url: string; photo_urls?: string[]; plan?: {text:string;due_date:string}; policy: string; status: string; revision: number; current_risk: Risk | null };
type Photo = { id: string; url: string; confirmed: boolean; processed?: boolean } | null;
type Draft = { draft_id: string; guide_keywords: string[]; items: (Before & { selected: boolean })[] };
type Reassessment = Risk & { draft_id: string; revision: number; rationale: string };
type ActionDraft = { answers?:Record<string,string>; pane?:Pane; text: string; photo: Photo; result: Reassessment | null; revision: number; needsReview?: boolean;planText?:string;dueDate?:string;pending?:{draft_id:string;questions:FactQuestion[]}|null };
const inspectionTypes = ["상시 안전점검", "안전보건모니터링"] as const;
type Filters = { inspection_type?: string; facility: string; department: string; status: string; start: string; end: string };
type History = { id: string; at: string; actor: string; kind: string; text: string; after?: After };
const emptyFilters: Filters = { facility: "", department: "", status: "", start: "", end: "" };

function dateText(value: string) { const d = new Date(value); return Number.isNaN(+d) ? value : d.toLocaleDateString("ko-KR", { year: "numeric", month: "2-digit", day: "2-digit" }); }
function Badge({ value, tone = -1 }: { value: string; tone?: number }) { return <span className={`badge tone-${tone} ${value === "완료" ? "done" : value === "조치 중" ? "progress" : value==="조치예정"?"planned":""}`}>{value === "완료" && <Check size={12} />}{value==="완료"?"조치완료":value==="조치 중"?"조치중":value}</span>; }
function Score({ value }: { value: Risk }) { return <span className="score"><strong>{value.score}</strong><span>점</span><Badge value={value.grade} tone={value.tone} /></span>; }
function RowScore({ label, value }: { label: string; value: Risk }) {
  return <span className="row-score-step" title={label+" "+value.score+"점 · "+value.grade}>
    <span>{label}</span>
    <Badge value={value.score+"점"} tone={value.tone} />
    <span className="sr-only">{value.grade}</span>
  </span>;
}
function Empty({ children }: { children: React.ReactNode }) { return <div className="empty"><ClipboardCheck size={32} /><p>{children}</p></div>; }

export default function Home() {
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const org = boot?.organization;
  const enhanced = (org?.experience_version || 0) >= 2 || org?.id === "kywa";
  const kywa = useRef(false); kywa.current = enhanced;
  const [authExpired, setAuthExpired] = useState(false);
  const hadLogin = useRef(false);
  const actionDrafts = useRef(new Map<string, ActionDraft>());
  const focus=enhanced;
  const isAyf=org?.id==="ayf";
  const [inspectionType,setInspectionType]=useState<string>(inspectionTypes[0]);
  const owner=useRef("");
  const [drawer,setDrawer]=useState(false);
  const [guard,setGuard]=useState<"home"|"logout"|null>(null);
  const [job,setJob]=useState("");
  const [stage,setStage]=useState<ReturnType<typeof sceneFor>|undefined>();
  const [missing,setMissing]=useState("");
  const [view,setView]=useState<View>("cards");
  const [selection,setSelection]=useState<Selection>(defaults);
  const [reportSelection,setReportSelection]=useState<Selection|null>(null);
  const [gallery,setGallery]=useState("");
  const [quick,setQuick]=useState("");
  const findButton=useRef<HTMLButtonElement>(null);
  const [refreshing,setRefreshing]=useState(false);
  useEffect(()=>{if(focus)try{if(localStorage.getItem(org?.id+".list.view")==="rows")setView("rows")}catch{}},[focus,org?.id]);
  const changeView=(v:View)=>{setView(v);try{localStorage.setItem(org?.id+".list.view",v)}catch{}};
  const resetSearch=()=>{setSelection(defaults);setReportSelection(null);setGallery("");setQuick("")};
  const [dirtyIds,setDirtyIds]=useState<string[]>([]);
  const changed=(id:string,d?:ActionDraft)=>{
    if(d)actionDrafts.current.set(id,d);else actionDrafts.current.delete(id);
    setDirtyIds(ids=>ids.includes(id)===!!d?ids:d?[...ids,id]:ids.filter(k=>k!==id));
  };
  const forget=()=>{actionDrafts.current.clear();setDirtyIds([]);setSelectedId("");setDrawer(false);setMissing("");resetSearch();};

  const premium = org?.id === 'kywa' && org.branding.design === 'premium';
  const brand = !org ? defaultBrand : {...defaultBrand, ...org.branding, name: org.name, shortName: org.short_name, telephone: org.branding.phone.replace(/[^0-9+]/g, '')};
  useEffect(() => {
    document.documentElement.dataset.design = premium ? "premium" : "standard";
    Object.entries(variables(org?.branding.colors || defaultBrand.colors, org?.branding.secondary_colors)).forEach(([key, value]) => document.documentElement.style.setProperty(key, String(value)));
  }, [org, premium]);
  const grades = org?.policy.grades.map(g => g.name) || [];
  useEffect(() => { if (org) document.title = `${org.short_name} 안전관리 | AI 위험성평가`; }, [org?.short_name]);
  const [submitterName, setSubmitterName] = useState("");
  const [nameComposing, setNameComposing] = useState(false);
  const maskedName = submissionName(submitterName, org?.submitter_name.mode || "disabled");
  const nameBlocked = nameComposing || !!maskedName.error;
  const [tab, setTab] = useState("inspect");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, writeNotice] = useState("");
  const noticeRef = useRef("");
  const setNotice = (value: string) => { noticeRef.current = value; writeNotice(value); };
  const epoch = useRef(0);
  const persistentWrite = useRef(false);
  const retry = useRef<(() => void) | undefined>(undefined);
  const [loadedRecords, setRecords] = useState<Assessment[]>([]);
  const [loadedIssues, setSheetIssues] = useState<SheetIssue[]>([]);
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [selectedId, setSelectedId] = useState("");
  const [facility, setFacility] = useState("중앙");
  const [department, setDepartment] = useState("협력부(국립청소년시설)");
  const [description, setDescription] = useState("");
  const [photos,setPhotos]=useState<PreparedPhoto[]>([]);
  const photo=photos[0]||null;
  const setPhoto=(value:Photo)=>setPhotos(value?[value]:[]);
  const [pendingFacts,setPendingFacts]=useState<{draft_id:string;questions:FactQuestion[]}|null>(null);
  const [queryBusy,setQueryBusy]=useState("");
  const [listError,setListError]=useState("");
  const querySequence=useRef(0);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [revision, setRevision] = useState(0);
  const [homeVersion, setHomeVersion] = useState(0);
  const requests = useRef(new Map<string, string>());
  const csrf = useRef("");
  const adaptive=!!boot?.analysis_ceiling;
  const recovery=useSaveRecovery(boot?.save_scope||"",boot?.csrf||"",adaptive);
  const recoveryApi=useRef<typeof recovery.save|null>(null);
  recoveryApi.current=boot?.save_scope?recovery.save:null;
  const overviewCache = useRef(new Map<number, OverviewSnapshot>());
  const listCache = useRef(new Map<string, {items: Assessment[]; issues: SheetIssue[]; selection_version?: string; at: number; revision: number}>());
  const scope = JSON.stringify([boot?.csrf, boot?.user?.email, boot?.user?.role, boot?.user?.facilities]);
  const listKey = JSON.stringify([scope, filters]);
  useEffect(() => {
    listCache.current.clear();
    setLoadedKey("");
    setRecords([]);
    setSheetIssues([]);
  }, [scope]);
  const [loadedKey, setLoadedKey] = useState("");
  const baseRecords = boot?.user ? (loadedKey === listKey ? loadedRecords : listCache.current.get(listKey)?.items ?? []) : [];
  const records=focus?displayRecords(baseRecords,tab==="reports"?reportSelection:selection):baseRecords;
  const recordsPending=!!boot?.user&&tab!=="inspect"&&loadedKey!==listKey&&!listCache.current.has(listKey)&&!listError;
  const sheetIssues = boot?.user ? (loadedKey === listKey ? loadedIssues : listCache.current.get(listKey)?.issues ?? []) : [];
  const running = useRef(false);
  const refreshOnReturn = useRef<(() => void) | null>(null);
  const workspace = useRef<HTMLDivElement>(null);
  const detailPanel = useRef<HTMLElement>(null);

  const api = useCallback(async (path:string,body?:object|FormData,signal?:AbortSignal)=>{
    const generation=epoch.current;
    if(recoveryApi.current && body && !(body instanceof FormData) && "request_id" in body
        && (path==="/assessments" || /^\/assessments\/[^/]+\/(actions|plan)$/.test(path))){
      persistentWrite.current=true;
      try{return await recoveryApi.current(path,body as {request_id:string});}
      catch(e){
        if(e instanceof RequestError&&e.status===401){setAuthExpired(true);setBoot(current=>current?{...current,user:null}:current);listCache.current.clear();setRecords([]);}
        throw e;
      }finally{persistentWrite.current=false;}
    }
    const saving=!!body&&(/^\/assessments$/.test(path)||/\/assessments\/[^/]+\/(actions|state|policy|plan)$/.test(path));
    if(saving)persistentWrite.current=true;
    try{
      const response=await requestApi(path,body,csrf.current,signal);
      if(saving)persistentWrite.current=false;
      if(generation!==epoch.current)throw new DOMException("초기화된 작업입니다.","AbortError");
      return response;
    }catch(error){
      if(saving&&error instanceof RequestError&&error.status>0&&error.status<500)persistentWrite.current=false;
      if(generation!==epoch.current)throw new DOMException("초기화된 작업입니다.","AbortError");
      if(error instanceof RequestError&&error.status===401){setBoot(current=>current?{...current,user:null}:current);if(!path.startsWith("/auth/pin"))setAuthExpired(true);listCache.current.clear();setRecords([]);}
      throw error;
    }
  }, []);
  const bootstrap = useCallback(async () => { const data = await (await api("/bootstrap")).json(); if(data.user){
      const identity=JSON.stringify([data.organization.id,data.user.email,data.user.role,data.user.facilities]);
      if(owner.current&&owner.current!==identity){forget();requests.current.clear();setFilters(emptyFilters);retry.current=undefined;setError("");}
      owner.current=identity;
    }
    csrf.current = data.csrf; setBoot(data); if (data.user) { hadLogin.current=true; setAuthExpired(false); } else if (hadLogin.current) setAuthExpired(true); setFacility(current => data.facilities.includes(current) ? current : data.facilities[0]); setDepartment(current => data.departments.includes(current) ? current : (data.departments[0] || "")); return data as Bootstrap; }, [api]);
  const run = async (label: string, work: () => Promise<void>) => {
    if (running.current) return;
    const generation = epoch.current;
    retry.current = () => { void run(label, work); };
    running.current = true; setJob(label); setStage(sceneFor(label));setBusy(label); setError(""); setNotice("");
    try { await work(); if (generation === epoch.current && !noticeRef.current) setNotice(/재평가/.test(label) ? "재평가를 완료했습니다. 결과를 검토한 뒤 조치내용을 저장하세요." : /로그아웃/.test(label) ? "로그아웃했습니다." : /로그인|비밀번호/.test(label) ? "로그인했습니다. 담당 업무를 이어서 진행해 주세요." : "작업을 완료했습니다."); } catch (e) { if (generation !== epoch.current || aborted(e)) return; if(e instanceof RequestError && [401,403,409,422].includes(e.status)) retry.current=undefined;
      if(e instanceof RequestError && e.status===409 && tab!=="inspect"){
        listCache.current.clear();if(tab==="reports")setLoadedKey("");setRevision(v=>v+1);
      }
      setError((focus&&persistentWrite.current?"저장 결과를 확인하지 못했습니다. 같은 요청으로 다시 시도해 주세요.\n":"")+(e instanceof Error ? e.message : "연결을 확인하고 다시 시도해 주세요.")); }
    finally { if (generation === epoch.current) { running.current = false; setBusy(""); } }
  };
  const closeProgress = useCallback(() => { setError(""); writeNotice(""); noticeRef.current = ""; }, []);
  const dismissToast=useCallback(()=>{writeNotice("");noticeRef.current="";},[]);
  const clearFailure=()=>{if(!persistentWrite.current){retry.current=undefined;setError("");}};
  const logout=()=>run("로그아웃 중",async()=>{
    rememberJob();await api("/auth/logout",{});await recovery.clear().catch(()=>{}); forget();owner.current="";hadLogin.current=false;
    setAuthExpired(false);setRecords([]);requests.current.clear();setFilters(emptyFilters);
    if(focus){setDraft(null);setDescription("");setInspectionType(inspectionTypes[0]);setPhotos([]);setSubmitterName("");setPendingFacts(null);setHomeVersion(v=>v+1);setRevision(v=>v+1);}
    await bootstrap();
  });
  const leave=(mode:"home"|"logout")=>{
    if(focus&&persistentWrite.current){setError("저장 결과 확인이 필요합니다. 같은 요청으로 다시 시도해 주세요.");return;}
    if(focus&&(recovery.pending||dirtyIds.length||description||submitterName||photos.length||draft)){
      setGuard(mode);return;
    }
    if(mode==="home")void resetHome();else void logout();
  };
  const resetHome = async () => {
    if (persistentWrite.current) { setError("저장 결과를 아직 확인하지 못했습니다. 같은 요청으로 다시 시도하여 결과를 확인해 주세요."); return; }
    if (/제출|전송|저장|상태를 변경/.test(busy)) return;
    if(recovery.pending)await recovery.clear().catch(()=>setError("임시 보관함을 확인하세요."));
    rememberJob(); pollDelay.current?.abort();setAnalysisActive(false);setWaiting("");pendingCancel.current="";
    epoch.current++; running.current = false; retry.current = undefined;
    setBusy(""); setQueryBusy(""); setPendingFacts(null); closeProgress(); setSubmitterName(""); setNameComposing(false);
    setDescription("");setInspectionType(inspectionTypes[0]); setPhoto(null); setDraft(null); setSelectedId(""); setFilters(emptyFilters);
    setHomeVersion(v => v + 1);
    listCache.current.clear(); overviewCache.current.clear(); setLoadedKey(""); setRecords([]); setSheetIssues([]);
    requests.current.clear(); forget(); setFacility(boot?.facilities[0] || "중앙"); setDepartment(boot?.departments[0] || "");
    setTab("inspect"); setRevision(v => v + 1); history.replaceState(null, "", appPath("/#inspect"));
    window.scrollTo({top: 0, behavior: "instant"});
    try { await api("/drafts/reset", {}); } catch (e) { setError(e instanceof Error ? e.message : "임시자료 초기화를 다시 시도해 주세요."); }
  };
  const protect = async (value: NonNullable<Photo>, resume = "처리한 사진과 현장 내용을 분석하고 있습니다", position="사진") => {
    if (!enhanced || value.processed) return value;
    setStage("blur");setBusy(position+" 속 얼굴을 찾아 블러 처리하고 있습니다");
    const result = await (await api(`/photos/${value.id}/deidentify`, {})).json();
    setStage(sceneFor(resume));setBusy(resume);
    return { ...result, confirmed: true } as NonNullable<Photo>;
  };
  const requestId = (scope: string, body: object) => { const key = scope + JSON.stringify(body); if (!requests.current.has(key)) requests.current.set(key, crypto.randomUUID()); return requests.current.get(key)!; };
  useEffect(() => {
    bootstrap().catch(e => setError(e.message));
    const restoreHash = () => { const next=location.hash.slice(1); if (!running.current && !persistentWrite.current && ["inspect", "actions", "reports"].includes(next)) { setTab(next);setDrawer(false);setError("");retry.current=undefined; } };
    restoreHash(); window.addEventListener("hashchange",restoreHash);
    if (new URLSearchParams(location.search).has("login_error")) setError("로그인하지 못했습니다. 승인된 Google 계정인지 확인해 주세요.");
    return () => window.removeEventListener("hashchange",restoreHash);
  }, [bootstrap]);
  useEffect(() => {
    if (!boot?.user) return;
    const gate = new ResumeGate();
    const refresh = () => {
      if (document.visibilityState !== "visible" || !gate.resume(Date.now(), running.current)) return;
      void bootstrap().catch(() => {});
      if (enhanced) setRevision(v => v + 1);
    };
    const leave = () => gate.leave(Date.now());
    const visibility = () => { if (document.visibilityState === "hidden") leave(); else refresh(); };
    refreshOnReturn.current = refresh;
    window.addEventListener("blur", leave);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      refreshOnReturn.current = null;
      window.removeEventListener("blur", leave);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [boot?.user?.email, bootstrap, enhanced]);
  useEffect(() => { if (!busy) refreshOnReturn.current?.(); }, [busy]);
  useEffect(() => { if (!enhanced) return; const channel = new BroadcastChannel(authChannel); channel.onmessage = () => { void bootstrap(); }; return () => channel.close(); }, [enhanced, bootstrap]);
  useEffect(() => {
    const controller=new AbortController(),sequence=++querySequence.current;
    setRefreshing(false);
    let loadingTimer:ReturnType<typeof setTimeout>|undefined;
    if(!boot?.user){setListError("");listCache.current.clear();setRecords([]);setSheetIssues([]);setLoadedKey("");setQueryBusy("");return;}
    if(tab==="inspect"){setQueryBusy("");return;}
    const previous=listCache.current.get(listKey);
    setQueryBusy("");setListError("");
    if(previous&&previous.revision===revision&&Date.now()-previous.at<(isAyf?3000:30000)){setQueryBusy("");return;}
    setListError("");
    setRefreshing(true);
    const timer=setTimeout(()=>{
      loadingTimer=setTimeout(()=>{if(sequence===querySequence.current)setQueryBusy("평가 목록을 불러오는 중입니다");},150);
      api(`/assessments?${new URLSearchParams(filters)}`,undefined,controller.signal).then(r=>r.json()).then(data=>{
        if(controller.signal.aborted||sequence!==querySequence.current)return;
        const entry={selection_version:data.selection_version,items:data.items,issues:data.issues||[],at:Date.now(),revision};
        if(listCache.current.size>=16)listCache.current.delete(listCache.current.keys().next().value!);
        listCache.current.set(listKey,entry);setLoadedKey(listKey);setRecords(entry.items);setSheetIssues(entry.issues);
      }).catch(e=>{
        if(controller.signal.aborted||aborted(e)||sequence!==querySequence.current)return;
        if(e instanceof RequestError&&e.status===401)return;
        setListError(e.message);
        if(!focus&&!running.current){retry.current=()=>{setError("");setRevision(v=>v+1);};setError(e.message);}
      }).finally(()=>{if(loadingTimer)clearTimeout(loadingTimer);if(sequence===querySequence.current){setQueryBusy("");setRefreshing(false)}});
    },150);
    return()=>{clearTimeout(timer);if(loadingTimer)clearTimeout(loadingTimer);controller.abort();};
  }, [api,listKey,boot?.user?.email,filters,revision,tab,isAyf]);
  const navigate = (next: string, transfer:Selection|null=null) => { if (next === tab || (focus&&!recovery.progress&&((busy&&!analysisActive)||persistentWrite.current))) return; setReportSelection(transfer);setGallery("");setDrawer(false);setMissing("");retry.current=undefined; setTab(next); setError(""); history.replaceState(null, "", appPath(`/#${next}`)); };
  const selectAssessment = (id: string) => {
    if(focus){position.remember(id);if(actionDrafts.current.has(id))setNotice("작성 중이던 내용을 복원했습니다.")}
    setSelectedId(id);
    if(focus){setDrawer(false);setMissing("");clearFailure();
      requestAnimationFrame(()=>{workspace.current?.scrollIntoView({block:"start"});workspace.current?.focus({preventScroll:true});});
      return;
    }
    if (window.matchMedia("(min-width:1001px) and (min-height:650px)").matches) {
      workspace.current?.scrollIntoView({block:"start",behavior:window.matchMedia("(prefers-reduced-motion:reduce)").matches?"instant":"smooth"});
    } else {
      detailPanel.current?.scrollIntoView({block:"start",behavior:window.matchMedia("(prefers-reduced-motion:reduce)").matches?"instant":"smooth"});
    }
  };
  const confirmPolicy = (item: SheetIssue) => run("현재 "+org?.short_name+" 기준을 적용하고 있습니다", async () => {
    const body={revision:item.revision}; await api(`/assessments/${item.id}/policy`, {...body, request_id:requestId(`policy:${item.id}`,body)});
    setRevision(v=>v+1); setNotice("현재 "+org?.short_name+" 기준으로 점수와 등급을 반영했습니다.");
  });
  const login = (role: string) => run("로그인 중", async () => { const f = new FormData(); f.set("role", role); await api("/auth/demo", f); await bootstrap(); setRevision(v => v + 1); });
  const loginPin = (pin: string) => run("비밀번호를 확인하고 있습니다", async () => { const f = new FormData(); f.set("pin", pin); await api("/auth/pin", f); await bootstrap(); setRevision(v => v + 1); });
  const upload = async (file: File, update: (p: Photo) => void) => {
    await run("사진을 안전하게 처리하고 있습니다", async () => {
      if (file.size > (enhanced ? 20 : 10) * 1024 * 1024) throw new Error(`사진은 ${enhanced ? 20 : 10}MB 이하로 업로드해 주세요.`);
      const f = new FormData(); f.set("photo", enhanced?await prepareUpload(file):file); const result = await (await api("/photos/prepare", f)).json(); update({ ...result, confirmed: false, processed: false }); setNotice("개선 후 사진을 준비했습니다.");
    });
  };
  const uploadPhotos=(files:File[],replaceIndex?:number)=>{
    const next=[...photos];
    let index=0;
    return run("사진을 준비하고 있습니다",async()=>{
    for(;index<files.length;index++){
      setStage("upload");setBusy(`사진 ${(replaceIndex??(photos.length+index))+1}을 준비하고 있습니다`);
      const form=new FormData();form.set("photo",enhanced?await prepareUpload(files[index]):files[index]);
      const value=await api("/photos/prepare",form).then(res=>res.json()).catch(e=>{
        throw new Error("사진 "+((replaceIndex??(photos.length+index))+1)+" · "+e.message);
      });
      const prepared={...value,confirmed:false,processed:false};
      if(replaceIndex!==undefined)next[replaceIndex]=prepared;else next.push(prepared);
      setPhotos([...next]);setDraft(null);setPendingFacts(null);
    }
    setNotice("사진을 준비했습니다. 분석을 시작해 주세요.");
  });
  };
  const receiveAnalysis=(result:any,preserveEdits=false)=>{
    setPendingFacts(result.questions?.length?{draft_id:result.draft_id,questions:result.questions}:null);
    setDraft(previous=>result.items?.length?{...result,items:result.items.map((item:Before,index:number)=>{
      const edited=preserveEdits?previous?.items[index]:null;
      return {...item,selected:edited?.selected??true,...(edited?{location:edited.location,scenario:edited.scenario,solution:edited.solution}:{})};
    })}:null);
    setNotice("분석을 완료했습니다. 결과를 검토한 뒤 제출하세요.");
  };
  const confirmFacts=(answers:FactAnswer[])=>run("선택한 현장 조건을 반영하고 있습니다",async()=>{if(pendingFacts){const data=await(await api(`/analyses/${pendingFacts.draft_id}/confirm`,{answers})).json();requests.current.clear();receiveAnalysis(data,true);}});
  const rotate=async(value:NonNullable<Photo>,turn:-1|1,update:(p:Photo)=>void)=>{
    await run((tab==="inspect"?"사진 "+(photos.findIndex(p=>p.id===value.id)+1):"개선 후 사진")+"을 회전하고 있습니다",async()=>{
      const body={quarter_turns:turn};const data=await(await api(`/photos/${value.id}/rotate`,{...body,request_id:requestId(`rotate:${value.id}`,body)})).json();
      update({...data,confirmed:false,processed:false});
      setNotice("사진을 회전했습니다. 현재 사진으로 분석해 주세요.");
    });
  };
  const [analysisActive,setAnalysisActive]=useState(false);
  const [waiting,setWaiting]=useState("");
  const [editorVersion,setEditorVersion]=useState(0);
  const pendingCancel=useRef("");
  const pollDelay=useRef<AbortController|null>(null);
  const resumeKey="risk-job:"+org?.id;
  const rememberJob=(id?:string,after=false)=>{
    try {
      if(id)sessionStorage.setItem(resumeKey,JSON.stringify({id,after,inspectionType}));
      else sessionStorage.removeItem(resumeKey);
    } catch { /* Work also continues with storage disabled. */ }
  };
  const followJob=async (id:string,after:boolean,initial?:any,restore=false)=>{
    const generation=epoch.current;
    let state=initial, failures=0, polls=0;
    setAnalysisActive(true);
    try {
      while(generation===epoch.current){
        try{
          if(!state){
            const cancel=pendingCancel.current===id;
            state=await (await api("/analysis-jobs/"+id+(cancel?"/cancel":""),cancel?{}:undefined)).json();
            failures=0;
          }
        } catch(e) {
          if(e instanceof RequestError && e.retryable && ++failures<=3){
            setBusy("연결이 지연되어 접수한 작업을 다시 확인하고 있습니다.");
            await new Promise(done=>setTimeout(done,failures*1200));
            continue;
          }
          if(e instanceof RequestError && [403,409].includes(e.status))rememberJob();
          throw e;
        }
        if(generation!==epoch.current)break;
        if(state.state==="cancelled"){
          rememberJob();setNotice("분석 대기를 취소했습니다.");retry.current=undefined;return;
        }
        if(state.state==="failed"){
          rememberJob();
          throw new RequestError(state.error,state.status,"analysis_failed",id.slice(0,12));
        }
        if(state.state==="done"){
          const pictures=state.pictures.map((p:PreparedPhoto)=>({...p,confirmed:true}));
          const inputs=state.inputs;
          const result=state.result;
          if(after){
            const key=inputs.record_id;
            changed(key,{...actionDrafts.current.get(key),text:inputs.description,photo:pictures[0]||null,
              result,answers:{},pending:result.questions?.length?result:null,revision:inputs.revision,pane:"개선조치"});
            setEditorVersion(v=>v+1);
            if(restore)setSelectedId(key);
          }else{
            if(restore){
              setFacility(inputs.facility);setDepartment(inputs.department);setDescription(inputs.description);
            }
            setPhotos(pictures);
            receiveAnalysis(result);
          }
          rememberJob();
          return;
        }
        const queued=state.state==="waiting" && state.ahead>0;
        const blur=state.stage.startsWith("blur:");
        setWaiting(queued?id:"");
        setStage(queued?"extend":blur?"blur":after?"reassess":"analyze");
        setBusy(queued?(pendingCancel.current===id?"대기 취소를 확인하고 있습니다":"앞에 "+state.ahead+"건이 있습니다. 차례가 되면 자동으로 시작합니다."):
          state.stage==="blur:pair"?"사진 두 장의 얼굴을 확인하고 있습니다":
          blur?"사진 "+state.stage.slice(5)+"의 얼굴을 확인하고 있습니다":
          state.stage==="checking"?"저장된 평가를 확인하고 있습니다":
          after?"개선조치의 위험도를 재평가하고 있습니다":"AI가 현장 위험요인을 분석하고 있습니다");
        const wait=adaptive?nextCheck(state,document.hidden):0;
        state=null;
        if(adaptive){
          const delay=pollDelay.current=new AbortController();
          if(pendingCancel.current!==id)await waitForCheck(wait,delay.signal);
          if(pollDelay.current===delay)pollDelay.current=null;
        }else await new Promise(done=>setTimeout(done,Math.min(1800,400+polls++*150)+Math.random()*160));
      }
    }finally{
      if(generation===epoch.current){setAnalysisActive(false);setWaiting("");pendingCancel.current="";}
    }
  };
  const startJob=(fields:object,after=false)=>{
    const body={...fields,request_id:crypto.randomUUID()};
    let accepted="";
    return run(after?"개선조치의 위험도를 재평가하고 있습니다":"AI가 현장 위험요인을 분석하고 있습니다",async()=>{
      const follow=async(initial?:unknown)=>{
        try { await followJob(accepted,after,initial); }
        catch(e){
          if(e instanceof RequestError && e.code==="analysis_failed"){
            accepted="";
            body.request_id=crypto.randomUUID();
          }
          throw e;
        }
      };
      if(accepted)return follow();
      let response;
      try{response=await api("/analysis-jobs",body);}
      catch(e){
        if(!(e instanceof RequestError && e.retryable))throw e;
        response=await api("/analysis-jobs",body);
      }
      const initial=await response.json();
      accepted=initial.id;
      rememberJob(initial.id,after);
      await follow(initial);
    });
  };
  const resumed=useRef(false);
  useEffect(()=>{
    if(!boot?.analysis_jobs || resumed.current || running.current)return;
    let last;
    try{last=JSON.parse(sessionStorage.getItem(resumeKey)||"null")}catch{return;}
    if(!last || !/^[a-f0-9]{32}$/.test(last.id) || (last.after&&!boot.user))return;
    resumed.current=true;
    if(last.after)setTab("actions");
    else {
      setTab("inspect");
      if(isAyf&&inspectionTypes.includes(last.inspectionType))setInspectionType(last.inspectionType);
    }
    void run(last.after?"재평가를 다시 확인하고 있습니다":"분석을 다시 확인하고 있습니다",
      ()=>followJob(last.id,last.after,undefined,true));
  },[boot?.analysis_jobs,boot?.user?.email]);

  const analyze = () => boot?.analysis_jobs && !nameBlocked ?
    startJob({facility,department:org?.department_enabled===false?"":department,description,photo_ids:photos.map(p=>p.id)}) :
    run("AI가 현장 위험요인을 분석하고 있습니다", async () => {
    if (nameBlocked) throw new Error(nameComposing ? "한글 입력을 완료해 주세요." : maskedName.error);
    const f = new FormData(); f.set("facility", facility); if (org?.department_enabled !== false) f.set("department", department); f.set("description", description); const prepared:PreparedPhoto[]=[];
    for(let i=0;i<photos.length;i++){setBusy(`사진 ${i+1}/${photos.length}의 얼굴을 확인하고 있습니다`);const picture=await protect(photos[i],undefined,`사진 ${i+1}/${photos.length}`);prepared.push(picture);f.append("photo_ids",picture.id);}
    setPhotos(prepared);
    setStage("analyze");setBusy("AI가 현장 위험요인을 분석하고 있습니다");
    receiveAnalysis(await (await api("/analyses", f)).json());
  });
  const submitBody = (current:NonNullable<typeof draft>) => ({ ...(isAyf ? {inspection_type:inspectionType}:{}), ...(org?.submitter_name.mode !== "disabled" ? {submitter_name: maskedName.value} : {}), draft_id: current.draft_id, items: current.items.flatMap((item, index) => item.selected ? [{ index, location: item.location, scenario: item.scenario, solution: item.solution }] : []) });
  const submit = () => run("선택한 평가를 제출하고 있습니다", async () => {
    if (!draft) return;
    if (boot?.mode === "setup") throw new Error("저장소 연결 전까지 제출할 수 없습니다.");
    if (nameBlocked) throw new Error(nameComposing ? "한글 입력을 완료해 주세요." : maskedName.error);
    const body = submitBody(draft);
    const result = await (await api("/assessments", { ...body, request_id: requestId("submit", body) })).json();
    setDraft(null); setPendingFacts(null);listCache.current.clear();setLoadedKey("");setSubmitterName(""); setNameComposing(false); requests.current.clear(); setDescription("");setInspectionType(inspectionTypes[0]); setPhoto(null); setRevision(v => v + 1); setNotice(`${result.ids.length}건을 제출했습니다. 담당자가 개선조치를 이어서 진행할 수 있습니다.`);
  });
  const download = (format: string) => run(`${format.toUpperCase()} 보고서를 만들고 있습니다`, async () => {
    const start=epoch.current;
    let res: Response;
    if (enhanced) {
      const job = await api("/report-jobs", {...filters,format,
        selection_version:isAyf?listCache.current.get(listKey)?.selection_version:undefined,
        ...(focus?{...reportSelection,expected:records.map(({id,revision})=>({id,revision}))}:{})
      }).then(r=>r.json()).catch(e=>{
        if(isAyf && e instanceof RequestError && e.status===409)setRevision(v=>v+1);
        throw e;
      });
      while (true) {
        if(epoch.current!==start)return;
        const state = await (await api(`/report-jobs/${job.id}`)).json();
        setStage(sceneFor(state.stage||"보고서를 만들고 있습니다"));setBusy(state.stage || "보고서를 만들고 있습니다");
        if (state.state === "failed") throw new Error(state.stage);
        if (state.state === "complete") break;
        await new Promise(resolve => setTimeout(resolve, 800));
      }
      setStage("download");setBusy("파일을 내려받고 있습니다");
      res = await api(`/report-jobs/${job.id}/download`);
    } else res = await api("/reports", { ...filters, format });
    const filename = enhanced ? downloadName(res.headers.get("Content-Disposition")) : `${org?.short_name || "Safety"}_위험성평가_${new Date().toLocaleDateString("sv-SE")}.${format}`;
    const blob=await res.blob();if(epoch.current!==start)return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); setNotice("보고서가 준비되어 다운로드를 시작했습니다.");
  });
  const selected = records.find(r => r.id === selectedId);
  const completeCount = records.filter(r => r.status === "완료").length;
  const urgentCount = records.filter(r => r.status !== "완료" && (r.after || r.before).urgent).length;
  const pendingCount = records.length - completeCount;

  const position=useListPosition(view,drawer,records,!!boot?.user&&tab==="actions"&&(!selected||drawer),JSON.stringify([listKey,selection]));
  const backToList=()=>{
    position.restore();setSelectedId("");setDrawer(false);setMissing("");clearFailure();
  };
  useEffect(()=>{
    if(focus&&boot?.user&&tab==="actions"&&selectedId&&!selected&&!recordsPending&&!listError&&!refreshing){
      position.restore();setSelectedId("");setDrawer(false);
      setMissing("현재 목록에서 이 평가를 찾을 수 없습니다. 조회 조건이나 변경 내역을 확인해 주세요.");
    }
  },[focus,boot?.user,tab,selectedId,selected,recordsPending,listError,refreshing]);
  const photoRecord=records.find(r=>r.id===gallery);
  const reportUnavailable=focus&&(recordsPending||!!listError);
  const exportBlocked=!!busy||!!listError||!records.length||sheetIssues.length>0||
    (focus&&(refreshing||records.length>(boot?.report_max_rows??100)));
  const drawerItems=drawer?displayRecords(records,{...selection,keyword:quick}):records;
  useEffect(()=>{if(!boot?.user){setDrawer(false);setGuard(null);}},[!!boot?.user]);
  const active=records.findIndex(r=>r.id===selectedId);
  const held=focus && persistentWrite.current && !busy;
  const lock=!!busy||held;
  const saved=(item:Assessment, remaining:ActionDraft|undefined, label:string)=>{
    changed(item.id,remaining);
    listCache.current.clear();
    const excluded=filters.status && filters.status!==item.status;
    setRecords(prev=>excluded?prev.filter(r=>r.id!==item.id):prev.map(r=>r.id===item.id?item:r));
    if(excluded){position.restore();setSelectedId("");setMissing("저장 후 처리상태가 바뀌어 현재 조회 조건에서 제외되었습니다.");}
    setRevision(v=>v+1);setNotice(label);
  };
  const resumeSave=(entry:SaveEntry)=>run("보관한 작업의 저장 결과를 확인하고 있습니다",async()=>{
    persistentWrite.current=true;
    try{
      const result=await (await recovery.commit(entry)).json();
      if(entry.kind==="submit"){
        if(draft&&requests.current.get("submit"+JSON.stringify(submitBody(draft)))===entry.id){
          setDraft(null); setPendingFacts(null);setSubmitterName("");setDescription("");setPhotos([]);
        }
        setNotice(result.ids.length+"건의 제출을 확인했습니다.");
      }else{
        const item:Assessment=result.item;
        const current=actionDrafts.current.get(item.id);
        if(current){
          // A pending save may belong to an older edit. Keep the other tab's work
          // and anything the user has changed since the interruption.
          const plan={revision:current.revision,text:current.planText,due_date:current.dueDate};
          const matchesPlan=entry.kind==="plan"&&requests.current.get("plan:"+item.id+JSON.stringify(plan))===entry.id;
          const matchesAction=entry.kind==="actions"&&current.result&&[false,true].some(complete=>{
            const body={draft_id:current.result?.draft_id,revision:current.revision,p:current.result?.p,s:current.result?.s,complete};
            return requests.current.get(item.id+JSON.stringify(body))===entry.id;
          });
          if(matchesPlan||matchesAction){
            const keepPlan=!matchesPlan&&current.planText!==undefined;
            const keepAction=!matchesAction&&!!(current.text||current.photo||current.result);
            changed(item.id,keepPlan||keepAction?{
              revision:item.revision,result:null,photo:keepAction?current.photo:null,text:keepAction?current.text:"",
              planText:keepPlan?current.planText:undefined,dueDate:keepPlan?current.dueDate:undefined,
              needsReview:item.revision!==current.revision+1,pane:keepPlan?"조치계획":"개선조치"
            }:undefined);
          }
        }
        setNotice("저장을 확인했습니다.");
      }
      listCache.current.clear();if(!adaptive)overviewCache.current.clear();setLoadedKey("");setRevision(v=>v+1);
    }catch(e){
      if(e instanceof RequestError&&e.status===401){setAuthExpired(true);setBoot(current=>current?{...current,user:null}:current);listCache.current.clear();setRecords([]);}
      throw e;
    }finally{persistentWrite.current=false;}
  });
  const info=focus&&!recovery.progress&&(busy||error)?<><Feedback scene={stage} busy={busy} error={error} retry={retry.current} dismiss={held?undefined:clearFailure}/>
    {waiting&&<button type="button" className="text-button" onClick={()=>{pendingCancel.current=waiting;pollDelay.current?.abort();setWaiting("");setBusy("대기 취소를 확인하고 있습니다");}}>대기 취소</button>}</>:null;
  const globalInfo=recovery.pending||job.startsWith("보관한 작업")||!boot||!boot.user&&tab!=="inspect"||/로그|비밀번호|기준을 적용/.test(job)||!job;
  const sending=/평가를 제출/.test(job);
  const listInfo=focus&&queryBusy&&!listError?<Feedback immediate compact={!recordsPending} busy={recordsPending?"평가 목록을 불러오는 중입니다":"평가 목록 갱신 중"} error="" dismiss={clearFailure}/>:null;
  const listFailure=<>            {listError && <p className="draft-conflict" role="alert">{listError}<button className="text-button" onClick={()=>setRevision(v=>v+1)}>목록 다시 불러오기</button></p>}</>;
  const controls=boot?.user&&tab!=="inspect"?<>{/* Use the same filters for the list and report. */}
            <fieldset disabled={lock} className="panel filter-panel"><div className="filter-heading"><Search size={17} /><strong>조회 조건</strong><button className="text-button" onClick={() => { setFilters(emptyFilters); if(!focus)setSelectedId("");else if(tab==="reports")setReportSelection(null);else setSelection(defaults);clearFailure(); }}><RotateCcw size={13} />초기화</button></div><div className="filters"><label>시설<select value={filters.facility} onChange={e => setFilters({ ...filters, facility: e.target.value })}><option value="">전체 시설</option>{boot.facilities.filter(f => boot.user!.role === "admin" || boot.user!.facilities.includes(f)).map(f => <option key={f}>{f}</option>)}</select></label>{org?.department_enabled !== false && <label>부서<select value={filters.department} onChange={e => setFilters({ ...filters, department: e.target.value })}><option value="">전체 부서</option>{boot.departments.map(d => <option key={d}>{d}</option>)}</select></label>}{isAyf && <label>점검 구분<select value={filters.inspection_type || ""} onChange={e => setFilters({...filters, inspection_type:e.target.value})}><option value="">전체</option>{[...inspectionTypes, "미분류"].map(t => <option key={t}>{t}</option>)}</select></label>}<label>처리상태<select value={filters.status} onChange={e => setFilters({ ...filters, status: e.target.value })}><option value="">전체 상태</option>{["접수", "조치예정", "조치 중", "완료"].map(s => <option key={s} value={s}>{s==="완료"?"조치완료":s==="조치 중"?"조치중":s}</option>)}</select></label><label>시작일<input aria-label="조회 시작일" type="date" value={filters.start} onChange={e => setFilters({ ...filters, start: e.target.value })} /></label><label>종료일<input aria-label="조회 종료일" type="date" value={filters.end} onChange={e => setFilters({ ...filters, end: e.target.value })} /></label></div>
              {focus&&tab==="actions"&&<SearchTools selection={selection} change={setSelection} count={records.length}
                disabled={refreshing||!!listError} report={boot.user.role==="admin"?()=>navigate("reports",selection):undefined}/>}
              {focus&&tab==="reports"&&reportSelection&&<ReportSelection selection={reportSelection} clear={()=>{clearFailure();setReportSelection(null)}}/>}
            </fieldset>
            {enhanced && <SheetIssues institution={brand.shortName} items={sheetIssues} admin={boot.user.role === "admin"} busy={!!busy} onConfirm={confirmPolicy} onRefresh={() => setRevision(v => v+1)} />}
    {listFailure}
  </>:null;
  const rows=focus&&(view==="rows"||drawer);
  const recordList=tab!=="actions"||!boot?.user?null:(
    <section className={focus?"panel record-list focus-list":"panel record-list"} aria-label="위험요인 목록">
      <div className="panel-heading">
        <h2>위험요인 목록 <span className="count">{reportUnavailable?"—":drawerItems.length}</span></h2>
        {focus&&!drawer&&<ViewSwitch view={view} change={changeView}/>}
        <button aria-label="목록 새로고침" title="목록 새로고침" className="icon-button" disabled={lock} onClick={()=>setRevision(v=>v+1)}><RotateCcw size={16}/></button>
      </div>
      {listInfo}
      {drawer&&<input className="drawer-query" type="text" aria-label="현재 목록에서 찾기" placeholder="현재 목록에서 장소·위험상황 찾기" value={quick} onChange={e=>setQuick(e.target.value)}/>}
      <div className={"record-list-body"+(rows?" as-rows":"")} role="region" aria-label="위험요인 목록 스크롤 영역" tabIndex={0}
        onScroll={e=>position.scroll(e.currentTarget.scrollTop)} ref={position.box}>
        {drawerItems.map(r=>{
          const showDepartment=boot.facilities.length===1 && !!r.department;
          const row=<button key={r.id} data-record={r.id} className={`record-item ${selectedId===r.id?"selected":""}`} aria-pressed={selectedId===r.id}
            disabled={focus&&lock} onClick={()=>selectAssessment(r.id)}>
            {rows?<div className="row-content">
              <strong title={r.before.location}>{r.before.location}</strong>
              <span className="row-status"><Badge value={r.status}/>{dirtyIds.includes(r.id)&&<small className="writing">작성 중</small>}</span>
              <span className="row-site">{r.facility}{showDepartment
                ? <span className="row-context">{r.department}</span> : <small>{r.department}</small>}
                {isAyf&&<span className="row-context">{r.inspection_type||"미분류"}</span>}</span>
              <span className="row-summary">{r.before.scenario}</span>
              <span className="row-score">
                <RowScore label="최초" value={r.before}/>
                {r.after && <><ArrowRight size={14} aria-hidden="true"/><RowScore label="개선 후" value={r.after}/></>}
              </span>
              <span className="record-date">{dateText(r.created_at)}</span>
            </div>:<><div><span className="facility-tag">{r.facility}</span>{isAyf&&<span>{r.inspection_type||"미분류"}</span>}{showDepartment&&<span>{r.department}</span>}<Badge value={r.status}/>
              {dirtyIds.includes(r.id)&&<small className="writing">작성 중</small>}
              <span className="record-date">{dateText(r.created_at)}</span>
            </div>
            <h3>{r.before.location}</h3><p>{r.before.scenario}</p>
            {org?.submitter_name.mode!=="disabled"&&(!focus||!!r.submitter_name)&&<p className="record-submitter">{org?.submitter_name.label}: {r.submitter_name||""}</p>}
            <div className="record-meta"><span>{r.before.category}</span><Score value={r.after||r.before}/></div></>}
          </button>;
          return focus?<div key={r.id} className={"entry-cell"+(position.recent===r.id?" recent":"")}>{row}
            <PhotoCount record={r} disabled={lock} open={()=>setGallery(r.id)}/>
          </div>:row;
        })}
        {drawer&&photoRecord&&<ComparePhotos record={photoRecord} close={()=>setGallery("")}/>}
        {!drawerItems.length&&!(focus&&(recordsPending||listError))&&<Empty>{recordsPending?"평가 목록을 불러오는 중입니다":"조회 조건에 맞는 평가가 없습니다."}</Empty>}
      </div>
    </section>
  );
  return <div onChangeCapture={focus&&error?clearFailure:undefined} className={`app-shell ${focus?"kywa-focus":""} ${brand.technical_support ? "partner-app" : ""} ${premium ? "premium-app" : ""}`}>
    <header className="institution-header"><a className="brand" href={appPath("/#inspect")} onClick={e => { e.preventDefault(); if (enhanced) leave("home"); else navigate("inspect"); }}>{brand.technical_support ? <div className="partner-brand"><strong>{brand.name}</strong><span aria-label="함께">×</span><small>한국청소년활동진흥원</small></div> : brand.logo ? <img src={appPath(brand.logo)} alt={`${brand.name} ${brand.shortName}`} /> : <strong>{brand.name}</strong>}<span>{premium ? "AI 위험성평가 시스템" : "SAFETY MANAGEMENT"}</span></a><div className="topbar-right">{enhanced && <SessionClock locked={focus&&lock} status={boot?.auth_session} expired={authExpired} onExpire={() => { setAuthExpired(true); setBoot(b => b ? {...b, user:null} : b); }} onLogin={() => setTab(current => current === "inspect" ? "actions" : current)} onExtend={() => run("로그인 시간을 연장하고 있습니다", async () => { const status=await (await api("/auth/extend", {})).json(); setBoot(b => b ? {...b,auth_session:status} : b); const channel=new BroadcastChannel(authChannel); channel.postMessage("extended"); channel.close(); setNotice("로그인 시간이 1시간으로 연장되었습니다."); })} />}<ThemeToggle />{boot?.user && <button className="icon-button mobile-account" aria-label="현재 계정 로그아웃" title={boot.user.name} disabled={lock} onClick={() => leave("logout")}><LogOut size={16} /></button>}<span className={`environment ${boot?.mode === "production" ? "live" : ""}`}><i />{!boot ? "연결 중" : boot.mode === "demo" ? "체험 환경" : boot.mode === "development" ? "개발 환경" : boot.mode === "setup" ? "저장소 준비 중" : "운영 환경"}</span></div></header>
    <aside className="sidebar">

      <div className="workspace-label">안전한 일터, 함께 만드는 변화</div>
      <nav aria-label="주 메뉴">
        <button className={tab === "inspect" ? "active" : ""} disabled={focus&&lock&&!analysisActive&&!recovery.progress} onClick={() => navigate("inspect")}><Sparkles size={19} />AI 위험성평가<ChevronRight size={15} /></button>
        <button className={tab === "actions" ? "active" : ""} disabled={focus&&lock&&!analysisActive&&!recovery.progress} onClick={() => navigate("actions")}><ClipboardCheck size={19} />개선조치 · 재평가<ChevronRight size={15} /></button>
        <button className={tab === "reports" ? "active" : ""} disabled={focus&&lock&&!analysisActive&&!recovery.progress} onClick={() => navigate("reports")}><FileBarChart2 size={19} />결과보고서<ChevronRight size={15} /></button>
      </nav>
      <div className="sidebar-guide"><ShieldCheck size={27} /><strong>작은 발견이<br />더 큰 안전으로.</strong><p>위험요인 발견부터 개선까지<br />현장의 안전을 함께 관리합니다.</p><span>{brand.name}</span></div>
      {brand.technical_support && <TechnicalSupport />}
      <div className="account-area">{boot?.user ? <><div className="avatar">{boot.user.name[0]}</div><div><strong>{boot.user.name}</strong><small>{boot.user.role === "admin" ? "관리자" : "시설 담당자"}</small></div><button className="icon-button" aria-label="로그아웃" disabled={lock} onClick={() => leave("logout")}><LogOut size={17} /></button></> : <><div className="avatar"><LogIn size={19} /></div><div><strong>현장 참여자</strong><small>누구나 평가를 제출할 수 있어요</small></div></>}</div>
    </aside>
    <div className="main-wrap">
      <div className="breadcrumb-bar"><div><span className="breadcrumb">안전경영</span><ChevronRight size={13} /><strong>{tab === "inspect" ? "AI 위험성평가" : tab === "actions" ? "개선조치 · 재평가" : "결과보고서"}</strong></div></div>
      <main>
        {boot?.mode === "setup" && <div className="demo-banner"><span><strong>저장소 연결 준비 중</strong> AI 분석은 사용할 수 있습니다. Google 시트 연결 전까지 결과 제출과 저장은 차단됩니다.</span><span>준비</span></div>}
        {boot?.mode === "demo" && <div className="demo-banner">{boot.local_workspace ? <><span><strong>로컬 운영 사본 시험</strong> 기존 평가 사본을 사용합니다. 새 AI 분석은 가상 응답이며 변경사항은 이 PC에만 저장됩니다.</span><span>LOCAL</span></> : <><span><strong>미리 보는 새로운 {brand.shortName} Safety</strong> 가상 분석·임시 저장 환경입니다. 실제 업무자료나 개인정보는 입력하지 마세요.</span><span>DEMO</span></>}</div>}
        {focus&&<>
          {recovery.panel(lock,!!boot?.user,resumeSave,()=>{retry.current=undefined;setError("");})}
          <Toast text={notice} dismiss={dismissToast}/>
          {globalInfo&&info}
          {authExpired&&!boot?.user&&!error&&<p className="draft-conflict" role="alert">로그인이 만료되었습니다. 같은 계정으로 다시 로그인하면 작성 중인 내용을 확인할 수 있습니다.</p>}
          {guard&&<Surface kind="confirm" title={guard==="home"?"입력을 초기화할까요?":"로그아웃할까요?"} close={()=>setGuard(null)}>
            <p>{recovery.pending?"이 브라우저에 보관한 복구 자료와 작성 중인 내용이 지워집니다.":"이 탭에서 아직 저장하지 않은 내용과 임시 사진이 지워집니다."}</p>
            <div className="button-row"><button className="button secondary" onClick={()=>setGuard(null)}>계속 작성</button>
            <button className="button primary" onClick={()=>{setGuard(null);if(guard==="home")void resetHome();else void logout();}}>{guard==="home"?"입력 초기화하고 처음으로":"로그아웃"}</button></div>
          </Surface>}
        </>}
        {enhanced && !focus && (error || notice || busy || queryBusy) && <ProgressDialog busy={busy || (!error && !notice ? queryBusy : "")} error={error} notice={notice} onClose={closeProgress} onRetry={retry.current} onHome={/제출|전송|저장|상태를 변경/.test(busy) ? undefined : () => { void resetHome(); }} />}
        {!enhanced && (error || notice || busy) && <div className={`message ${error ? "error" : busy ? "loading" : "success"}`} role={error ? "alert" : "status"}>{busy ? <LoadingScene scene={sceneFor(busy)} compact /> : error ? <TriangleAlert size={19} /> : <CheckCircle2 size={19} />}<span>{error || busy || notice}</span>{!busy && <button aria-label="알림 닫기" className="icon-button" onClick={() => { setError(""); setNotice(""); }}><X size={17} /></button>}</div>}
        {!boot ? <div className="empty"><LoadingScene scene="initial" /><p>안전관리 공간을 준비하고 있습니다.</p><button className="button secondary" onClick={() => bootstrap().catch(e => setError(e.message))}>다시 연결</button></div> : <>
          <div className="page-heading" hidden={focus&&tab==="actions"&&!!boot.user}><div><div className="eyebrow">{brand.shortName} · SMART SAFETY</div><h1>{tab === "inspect" ? "안전은 발견에서 시작됩니다." : tab === "actions" ? "발견한 위험을, 확실한 개선으로." : "우리의 안전, 한눈에 확인하세요."}</h1><p>{tab === "inspect" ? "현장의 사진과 설명을 남겨주세요. AI가 위험요인과 개선 방향을 함께 살펴봅니다." : tab === "actions" ? "접수된 위험요인을 확인하고, 개선조치와 재평가를 기록하세요." : "시설별 위험성평가 현황을 살펴보고 결과보고서를 내려받으세요."}</p></div></div>
          {tab === "inspect" ? <>
            <div className="steps"><div className={!draft ? "current" : "finished"}><span>{draft ? <Check size={15} /> : "01"}</span><strong>현장 정보 입력</strong></div><i /><div className={draft ? "current" : ""}><span>02</span><strong>AI 분석 · 검토</strong></div><i /><div><span>03</span><strong>평가 제출</strong></div></div>
            <div className="inspection-grid">
              <section className="panel input-panel"><div className="panel-heading"><span className="section-number">01</span><h2>현장 정보</h2><span className="muted small">사진 또는 설명 입력</span></div>
                <fieldset disabled={lock}><div className={isAyf ? "field-row ayf-site-fields" : "field-row"}><label>시설<select value={facility} onChange={e => { setFacility(e.target.value); setDraft(null);setPendingFacts(null); }}>{boot.facilities.map(f => <option key={f}>{f}</option>)}</select></label>{org?.department_enabled !== false && <label>담당 부서<select value={department} onChange={e => { setDepartment(e.target.value); setDraft(null);setPendingFacts(null); }}>{boot.departments.map(d => <option key={d}>{d}</option>)}</select></label>}
                  {isAyf && <fieldset className="ayf-inspection"><legend>점검 구분 <span>필수</span></legend>
                    <div>{inspectionTypes.map(type => <label key={type}><input type="radio" name="inspection-type" value={type} required checked={inspectionType === type} onChange={() => setInspectionType(type)} />{type}</label>)}</div>
                  </fieldset>}
                </div>
                  <SubmitterNameInput enhanced={enhanced} key={revision} config={boot.organization.submitter_name} value={submitterName} composing={nameComposing} onChange={setSubmitterName} onComposition={setNameComposing} />
                  <label>현장 사진 <span className="optional">선택</span></label><PhotoPicker value={photos} limit={2} disabled={lock} onUpload={uploadPhotos} onRotate={(index,turn)=>rotate(photos[index],turn,p=>{if(!p)return;setPhotos(current=>current.map((v,i)=>i===index?p:v));setDraft(null);setPendingFacts(null);requests.current.clear();})} onChange={next=>{clearFailure();if(next.map(p=>p.id).join()!==photos.map(p=>p.id).join()){setDraft(null);setPendingFacts(null);}setPhotos(next);}} />
                  <label className="description-label" htmlFor="description">어떤 위험이 있나요?<span className="optional">사진만으로 분석할 수도 있어요</span></label><textarea id="description" rows={5} value={description} maxLength={6000} placeholder={enhanced ? "<예  시>\n1. 본관 2층 테라스 난간 흔들림\n2. 정문 보도블록 파손으로 넘어질 위험\n(자세히 작성할수록 정확한 결과가 나옵니다.)" : "예: 본관 2층 테라스의 난간 고정부가 흔들립니다. 청소년이 기대면 추락할 위험이 있습니다."} onChange={e => { setDescription(e.target.value);setDraft(null);setPendingFacts(null); }} /><div className="char-count">{description.length.toLocaleString()} / 6,000</div>
                  <button className={`button primary full analyze-button ${enhanced && !draft && !nameBlocked && (description.trim() || photo) ? "next-action" : ""}`} disabled={!!busy || nameBlocked || (!description.trim() && !photo) || !enhanced && !!photo && !photo.confirmed} onClick={analyze}><>{draft ? <RotateCcw size={18} /> : <Sparkles size={18} />}{draft ? "다시 분석하기" : enhanced ? `${brand.shortName} AI 위험요인 분석 시작` : "AI 위험성 분석하기"}</><ArrowRight size={18} /></button>
                </fieldset>{!globalInfo&&!sending&&info}<p className="privacy-note"><ShieldCheck size={14} />사진의 얼굴·이름 등 개인정보를 확인한 뒤 분석해 주세요.</p>
              </section>

            </div>
            {draft && <section className="results-section"><div className="section-top"><div><div className="eyebrow">REVIEW & SUBMIT</div><h2>AI 분석 결과 <span>{draft.items.length}건</span></h2><p className="muted">제출할 항목을 선택하고 내용을 수정할 수 있습니다. 관련근거는 원문을 확인하세요.</p></div><Badge value="검토 필요" /></div><fieldset disabled={lock}>{focus?<CriteriaButton policy={boot.organization.policy}/>:<Criteria policy={boot.organization.policy} />}<AssessmentResults policy={boot.organization.policy} items={draft.items} onChange={items => setDraft({ ...draft, items })} /><div className={`submit-bar ${enhanced ? "next-action" : ""}`}><div><strong>{draft.items.filter(i => i.selected).length}개 항목 선택</strong><span>{enhanced ? "데이터 전송 시 안전센터 DB에 저장되며, 담당자의 검토가 진행됩니다." : "검토를 마치면 담당자에게 전달됩니다."}</span></div><button className="button primary" aria-busy={sending&&!!busy} disabled={lock || boot.mode === "setup" || enhanced && photos.some(p=>!p.confirmed) || nameBlocked || !draft.items.some(i => i.selected) || draft.items.some(i => i.selected && (!i.location.trim() || !i.scenario.trim() || !i.solution.trim()))} onClick={submit}>{enhanced ? `${brand.shortName} AI 안전센터로 데이터 전송` : "선택한 평가 제출"}<ArrowRight size={17} /></button></div></fieldset>{!globalInfo&&sending&&info}</section>}
            {pendingFacts && <FactQuestions key={pendingFacts.draft_id} questions={pendingFacts.questions} disabled={!!busy} onConfirm={confirmFacts} />}
            <Guides key={`guides-${homeVersion}`} api={api} keywords={draft?.guide_keywords || []} analysisId={draft?.draft_id || ""} />
            <PublicOverview adaptive={adaptive} key={`overview-${homeVersion}`} api={api} revision={revision} snapshots={overviewCache.current} onLoading={loading=>setQueryBusy(current=>loading?"안전 현황 그래프를 불러오는 중입니다":current==="안전 현황 그래프를 불러오는 중입니다"?"":current)} />
          </> : !boot.user ? <LoginPanel boot={boot} busy={!!busy} onPin={loginPin} onDemo={login} /> : tab === "reports" && boot.user.role !== "admin" ? <section className="panel"><Empty>결과보고서는 관리자 계정으로 이용할 수 있습니다.</Empty></section> : <>
            {focus&&tab==="actions"?<div className="focus-work" tabIndex={-1} ref={workspace}>
              {missing&&<p role="status" className="draft-conflict">{missing}</p>}
              {selected&&<div className="work-tools">
                <button type="button" className="button secondary" disabled={lock} onClick={backToList}><ChevronLeft size={17}/>위험요인 목록</button>
                <button type="button" ref={findButton} className="button secondary quick-open" disabled={lock} onClick={()=>{clearFailure();setQuick("");setDrawer(true);}}><ListFilter size={17}/>다른 평가 찾기</button>
                <div><button className="icon-button" title="이전 평가" aria-label="이전 평가" disabled={lock||active<=0} onClick={()=>selectAssessment(records[active-1].id)}><ChevronLeft size={18}/></button>
                <span>{active+1} / {records.length}</span>
                <button className="icon-button" title="다음 평가" aria-label="다음 평가" disabled={lock||active>=records.length-1} onClick={()=>selectAssessment(records[active+1].id)}><ChevronRight size={18}/></button></div>
              </div>}
              <Surface title="평가 찾기" kind="list" inline={!selected&&!drawer} open={drawer} close={()=>{
                setDrawer(false);requestAnimationFrame(()=>findButton.current?.focus({preventScroll:true}));
              }}>
                {(!selected||drawer)&&<>{drawer?listFailure:controls}{recordList}</>}
              </Surface>
              {!drawer&&photoRecord&&<ComparePhotos record={photoRecord} close={()=>setGallery("")}/>}
              {selected&&!drawer&&<>{listInfo}{listFailure}</>}
              {selected&&<section className="panel focus-detail" aria-label="선택한 평가의 원본 및 개선조치">
                <ActionDetail initialDraft={actionDrafts.current.get(selected.id)} onDraftChange={d=>changed(selected.id,d)} key={`${selected.id}:${selected.revision}:${editorVersion}`} startJob={boot.analysis_jobs?startJob:undefined} enhanced={enhanced} protect={protect} rotate={rotate} record={selected} nameLabel={boot.organization.submitter_name.label} busy={held?"저장 확인 필요":busy} api={api} run={run} upload={upload} requestId={requestId} focus info={!globalInfo?info:null} afterSave={saved} afterDiscard={changed} onSaved={()=>{}} onClear={clearFailure} />
              </section>}
              {!selected&&!globalInfo&&info}
            </div>:<>
            <div className="stats-grid"><Stat loading={recordsPending||reportUnavailable} title="전체 위험성평가" value={records.length} unit="건" icon={<LayoutDashboard size={20} />} note="조회 조건에 해당하는 평가" /><Stat loading={recordsPending||reportUnavailable} title="개선이 필요한 항목" value={pendingCount} unit="건" icon={<ClipboardCheck size={20} />} note="접수 및 조치 진행 중" /><Stat loading={recordsPending||reportUnavailable} title="우선 확인할 위험" value={urgentCount} unit="건" icon={<TriangleAlert size={20} />} note="미완료 · 적용 기준상 우선 확인 등급" accent /><Stat loading={recordsPending||reportUnavailable} title="개선조치 완료율" value={records.length ? Math.round(completeCount / records.length * 100) : 0} unit="%" icon={<CheckCircle2 size={20} />} note={`총 ${completeCount}건의 개선을 완료했어요`} /></div>
            {controls}
            {focus&&listInfo}
            {tab === "actions" ? <div className="actions-grid" ref={workspace}>{recordList}<section ref={detailPanel} className="panel detail-panel" aria-label="선택한 평가의 원본 및 개선조치">{selected ? <ActionDetail initialDraft={actionDrafts.current.get(selected.id)} onDraftChange={d => actionDrafts.current.set(selected.id,d)} key={`${selected.id}:${selected.revision}:${editorVersion}`} startJob={boot.analysis_jobs?startJob:undefined} enhanced={enhanced} protect={protect} rotate={rotate} record={selected} nameLabel={boot.organization.submitter_name.label} busy={busy} api={api} run={run} upload={upload} requestId={requestId} onSaved={() => { actionDrafts.current.delete(selected.id); setRevision(v => v + 1); setNotice("개선조치 기록을 저장했습니다."); }} /> : <Empty>목록에서 평가를 선택하면<br />개선조치와 이력을 확인할 수 있습니다.</Empty>}</section></div> : <>
              {reportUnavailable?<>{!globalInfo&&info}</>:<>
              <div className="report-grid"><section className="panel distribution"><div className="panel-heading"><h2>최초 위험등급 분포</h2><span className="muted small">당시 평가 기준</span></div>{grades.map((g, i) => { const count = records.filter(r => r.before.grade === g).length; return <div className="bar-row" key={g}><span>{g}</span><div className="bar-track"><i className={`bar-${boot.organization.policy.grades[i].tone}`} style={{ width: `${records.length ? count / records.length * 100 : 0}%` }} /></div><strong>{count}<small>건</small></strong></div>; })}<p className="small muted">과거 평가의 등급은 그대로 보존됩니다.{records.some(r => !grades.includes(r.before.grade)) && ` 기타 기존 등급 ${records.filter(r => !grades.includes(r.before.grade)).length}건`}</p></section><section className={`panel export-panel ${enhanced && records.length ? "next-action" : ""}`}><span className="export-icon"><FileText size={28} /></span><h2>평가 결과를 보고서로</h2><p>현재 조회 조건의 평가와 개선 전후 사진,<br />조치내용을 하나의 보고서에 담습니다.</p>{focus&&<div className="export-scope"><strong>{filters.facility||"전체 시설"} · {records.length}건</strong>
              <span>{isAyf && (filters.inspection_type||"전체 점검")+" · "}{filters.start||"처음"} ~ {filters.end||"현재"}</span>
              {reportSelection&&<span>{reportSelection.keyword||"전체 검색"} · 검색 결과</span>}
              {records.length>boot.report_max_rows&&<span role="alert">최대 {boot.report_max_rows}건까지 가능합니다. 조회 범위를 줄여 주세요.</span>}
              </div>}<div className="download-options"><button disabled={exportBlocked} onClick={() => download("xlsx")}><span className="file-format excel">X</span><span><strong>Excel 다운로드</strong><small>평가 목록과 집계 · .xlsx</small></span><ArrowDownToLine size={18} /></button><button disabled={exportBlocked} onClick={() => download("pdf")}><span className="file-format pdf">P</span><span><strong>PDF 다운로드</strong><small>개선 전후 사진 포함 · .pdf</small></span><ArrowDownToLine size={18} /></button><button disabled={!enhanced || exportBlocked} onClick={() => download("hwpx")}><span className="file-format">H</span><span><strong>한글 보고서</strong><small>{enhanced ? "편집 가능한 결과보고서 · .hwpx" : "HWPX 양식 연동 준비 중"}</small></span>{enhanced ? <ArrowDownToLine size={18} /> : <span className="coming-soon">예정</span>}</button></div>{!globalInfo&&info}<p className="small muted">한 번에 최대 {boot.report_max_rows}건까지 출력할 수 있습니다.</p></section></div>
              <section className="panel table-panel"><div className="panel-heading"><h2>위험성평가 내역 <span className="count">{records.length}</span></h2><span className="muted small">조회 결과 기준</span></div><div className="table-scroll"><table><thead><tr><th>시설 / 장소</th><th>위험요인</th>{org?.submitter_name.mode !== "disabled" && <th>{org?.submitter_name.label}</th>}<th>최초 평가</th><th>개선 후</th><th>상태</th><th>평가일</th></tr></thead><tbody>{records.map(r => <tr key={r.id}><td><strong>{r.facility} · {r.before.location}</strong><small>{isAyf ? r.inspection_type||"미분류" : r.department}</small></td><td>{r.before.category}</td>{org?.submitter_name.mode !== "disabled" && <td className="report-submitter">{r.submitter_name || ""}</td>}<td><Badge value={r.before.grade} tone={r.before.tone} /><small>{r.before.score}점</small></td><td>{r.after ? <><Badge value={r.after.grade} tone={r.after.tone} /><small>{r.after.score}점</small></> : <span className="muted">대기</span>}</td><td><Badge value={r.status} /></td><td>{dateText(r.created_at)}</td></tr>)}</tbody></table>{!records.length && <Empty>조회 조건에 맞는 평가가 없습니다.</Empty>}</div></section>
              </>}
            </>}
            </>}
          </>}
          <SiteFooter brand={brand} />
        </>}
      </main>
    </div>
  </div>;
}

function LoginPanel({ boot, busy, onPin, onDemo }: { boot: Bootstrap; busy: boolean; onPin: (pin: string) => Promise<void>; onDemo: (role: string) => Promise<void> }) {
  const [pin, setPin] = useState("");
  const isPin = boot.auth_mode === "pin";
  return <section className="panel login-panel">
    <div className="login-icon">{isPin ? <LockKeyhole size={34} /> : <ShieldCheck size={38} />}</div>
    <h2>{isPin ? "관리자 비밀번호 확인" : "담당자 로그인"}</h2>
    <p>{isPin ? <>개선조치와 결과보고서를 보려면<br />관리자 비밀번호를 입력해 주세요.</> : "개선조치와 결과보고서는 승인된 담당자·관리자 계정으로 이용할 수 있습니다."}</p>
    {isPin ? <form className="pin-form" onSubmit={async e => { e.preventDefault(); if (!busy && /^[0-9]{4}$/.test(pin)) { const value = pin; setPin(""); await onPin(value); } }}>
      <label htmlFor="admin-pin">관리자 비밀번호</label>
      <input id="admin-pin" name="password" type="password" inputMode="numeric" autoComplete="current-password" pattern="[0-9]{4}" minLength={4} maxLength={4} placeholder="숫자 4자리" aria-describedby="pin-help" required disabled={busy} value={pin} onChange={e => setPin(e.target.value.replace(/[^0-9]/g, "").slice(0, 4))} />
      <button type="submit" className="button primary full" disabled={busy || pin.length !== 4}><LockKeyhole size={16} />{busy ? "확인 중" : "확인하고 입장하기"}<ArrowRight size={16} /></button>
      <p id="pin-help" className="pin-help">로그인은 1시간 동안 유지됩니다.<br />공용 PC에서는 사용 후 로그아웃해 주세요.</p>
    </form> : boot.mode === "demo" ? <div className="button-row"><button className="button primary" disabled={busy} onClick={() => onDemo("admin")}>관리자로 체험하기<ArrowRight size={16} /></button><button className="button secondary" disabled={busy} onClick={() => onDemo("staff")}>{boot.facilities[0]} 담당자로 체험하기</button></div> : <a className="button primary" href={appPath("/api/auth/google")}><LogIn size={18} />Google 계정으로 로그인</a>}
  </section>;
}

function SiteFooter({ brand }: { brand: typeof defaultBrand }) {
  const [developerOpen, setDeveloperOpen] = useState(false);
  return <footer className={`site-footer ${brand.technical_support ? "partner-footer" : ""}`}>
    <div className="footer-grid">
      <section className="footer-policy" aria-labelledby="footer-policy-title">
        <div className="footer-heading"><ShieldCheck size={19} /><h2 id="footer-policy-title">데이터 관리와 이용 안내</h2></div>
        {!brand.technical_support && <p className="footer-copyright">© {new Date().getFullYear()} {brand.name}({brand.shortName}) {brand.department}.</p>}
        <dl>
          <div><dt>데이터 보안</dt><dd>AI 분석에 전송되는 입력 정보에는 API 옵트아웃(Opt-out) 설정이 적용되어 외부 AI 모델의 학습에 활용되지 않습니다.</dd></div>
          <div><dt>데이터 이용</dt><dd>사진과 설명은 위험요인 분석 및 평가 기록 관리에 사용됩니다. 실제 AI 분석 시 외부 AI 서비스로 전송되므로, 불필요한 개인정보는 입력하지 마세요.</dd></div>
          <div><dt>운영 방침</dt><dd>제출된 자료는 담당자의 적합성 검토를 거칩니다. 부적절하거나 중복된 내용은 운영 기준에 따라 정정·정리될 수 있습니다.</dd></div>
          <div><dt>AI 결과 검토</dt><dd>AI 분석은 위험요인 발굴을 돕는 참고자료입니다. 실제 위험성평가와 개선조치는 현장 상황을 반영하여 담당자가 최종 확인해 주세요.</dd></div>
        </dl>
      </section>
      {!brand.technical_support && brand.email && <section className="footer-contact" aria-labelledby="footer-contact-title">
        <div className="footer-heading"><Phone size={17} /><h2 id="footer-contact-title">운영 문의</h2></div>
        <strong>{brand.department}</strong>
        <a href={`mailto:${brand.email}`}><Mail size={15} />{brand.email}</a>
        <a href={`tel:${brand.telephone}`}><Phone size={15} />{brand.phone}</a>
      </section>}
    </div>
    <div className="footer-bottom">{brand.technical_support ? <><span>© {new Date().getFullYear()} {brand.name} (Powered by KYWA)</span><div className="footer-support-actions"><span>Safe Together, KYWA AI Risk Assessment System</span><button type="button" className="text-button" onClick={() => setDeveloperOpen(true)}>개발자정보</button></div></> : <><span><strong>{brand.shortName}</strong> {brand.name}</span><span>Safe Together, {brand.shortName} AI Risk Assessment System</span></>}</div>
    {developerOpen && <DeveloperDialog onClose={() => setDeveloperOpen(false)} />}
  </footer>;
}

function PhotoInput({value,disabled,onUpload,onChange,onRotate}:{enhanced?:boolean;value:Photo;disabled:boolean;onUpload:(file:File)=>Promise<void>;onChange:(p:Photo)=>void;onRotate?:(turn:-1|1)=>Promise<void>}){
  return <PhotoPicker value={value?[value]:[]} limit={1} disabled={disabled} onRotate={onRotate?(_index,turn)=>onRotate(turn):undefined} onUpload={async files=>{await onUpload(files[0]);}} onChange={photos=>onChange(photos[0]||null)}/>;
}

function Stat({ title, value, unit, icon, note, accent, loading }: { title: string; value: number; unit: string; icon: React.ReactNode; note: string; accent?: boolean;loading?:boolean }) { return <section className={`stat ${accent ? "accent" : ""}`}><div><span>{title}</span>{icon}</div><strong>{loading?"—":value.toLocaleString()}<small>{unit}</small></strong><p>{loading?"조회 결과 확인 중":note}</p></section>; }

type Api = (path: string, body?: object | FormData,signal?:AbortSignal) => Promise<Response>;
type Runner = (label: string, work: () => Promise<void>) => Promise<void>;
function ActionDetail({ startJob, focus, info, afterSave, afterDiscard, onClear, initialDraft, onDraftChange, enhanced, protect, rotate, record: r, nameLabel, busy, api, run, upload, requestId, onSaved }: { startJob?:(fields:object,after:boolean)=>Promise<void>;focus?:boolean; afterDiscard?:(id:string)=>void; info?:React.ReactNode; afterSave?:(item:Assessment, draft:ActionDraft|undefined,label:string)=>void;onClear?:()=>void;initialDraft?: ActionDraft; onDraftChange: (draft: ActionDraft) => void; enhanced: boolean; protect: (p: NonNullable<Photo>, resume?: string) => Promise<NonNullable<Photo>>; rotate:(p:NonNullable<Photo>,turn:-1|1,update:(p:Photo)=>void)=>Promise<void>; record: Assessment; nameLabel: string; busy: string; api: Api; run: Runner; upload: (f: File, update: (p: Photo) => void) => Promise<void>; requestId: (scope: string, body: object) => string; onSaved: () => void }) {
  const policy = r.reassessment_policy;
  const original = useRef<HTMLElement>(null);
  const showOriginal = () => {
    const pane = original.current;
    if (!pane) return;
    const context = pane.closest(".action-detail")?.querySelector(".selected-context");
    const header = document.querySelector(".institution-header");
    const offset = (header?.getBoundingClientRect().height || 0) + (context?.getBoundingClientRect().height || 0) + 8;
    const reduce = window.matchMedia("(prefers-reduced-motion:reduce)").matches;
    pane.scrollTo({top:0,behavior:"instant"});
    window.scrollTo({top:Math.max(0,window.scrollY + pane.getBoundingClientRect().top - offset),behavior:reduce?"instant":"smooth"});
    pane.focus({preventScroll:true});
  };
  const [text, setText] = useState(initialDraft?.text || "");
  const [planText,setPlanText]=useState(initialDraft?.planText ?? r.plan?.text ?? ""),[dueDate,setDueDate]=useState(initialDraft?.dueDate ?? r.plan?.due_date ?? "");
  const [pending,setPending]=useState<{draft_id:string;questions:FactQuestion[]}|null>(initialDraft?.revision===r.revision?initialDraft.pending??null:null);
  const [photo, setPhoto] = useState<Photo>(initialDraft?.photo || null);
  const [result, setResult] = useState<Reassessment | null>(initialDraft?.revision === r.revision ? initialDraft.result : null);
  const [draftChanged, setDraftChanged] = useState(!!initialDraft && (!!initialDraft.needsReview || initialDraft.revision !== r.revision));
  const [pane,setPane]=useState<Pane>(initialDraft?.pane??"개선조치");
  const [comparing,setComparing]=useState(false);
  const [answers,setAnswers]=useState<Record<string,string>>(initialDraft?.revision===r.revision?initialDraft.answers??{}:{});
  const unapplied=!!pending&&Object.values(answers).some(Boolean);
  const [sheet,setSheet]=useState(false);
  const editor=useRef<HTMLDivElement>(null);
  const planDirty=planText!==(r.plan?.text??"")||dueDate!==(r.plan?.due_date??"");
  const actionDirty=!!(text||photo||result);
  useEffect(()=>{
    if(!focus||planDirty||actionDirty)onDraftChange({answers,text,photo,result,revision:r.revision,needsReview:draftChanged,planText:planDirty?planText:undefined,dueDate:planDirty?dueDate:undefined,pending,pane});
    else afterDiscard?.(r.id);
  },[text,photo,result,r.revision,draftChanged,planText,dueDate,pending,pane,answers]);
  useEffect(()=>{
    const wide=window.matchMedia("(min-width:1100px) and (min-height:650px)");
    const resize=()=>{if(wide.matches)setSheet(false);};
    wide.addEventListener("change",resize);
    return ()=>wide.removeEventListener("change",resize);
  },[]);
  const [events,setEvents]=useState<History[]>([]);
  const [historyError,setHistoryError]=useState("");
  const [fetching,setFetching]=useState(true);
  const [attempt,refreshHistory]=useState(0);
  useEffect(()=>{
    if(focus&&pane!=="조치이력")return;
    const controller=new AbortController();
    setFetching(true);setHistoryError("");
    api(`/assessments/${r.id}/history`,undefined,controller.signal).then(res=>res.json())
      .then(data=>{if(!controller.signal.aborted)setEvents(data.items);})
      .catch(e=>{if(!controller.signal.aborted)setHistoryError(e.message);})
      .finally(()=>{if(!controller.signal.aborted)setFetching(false);});
    return ()=>controller.abort();
  },[api,r.id,r.revision,pane,attempt]);
  const finish=async(response:Response,part:"plan"|"action"|"state")=>{
    if(!afterSave){onSaved();return;}
    const {item}:{item:Assessment}=await response.json();
    if(item.id!==r.id)throw new Error("저장 결과가 일치하지 않습니다. 목록을 다시 확인해 주세요.");
    const keepAction=part!=="action"&&actionDirty,keepPlan=part!=="plan"&&planDirty;
    const remaining:ActionDraft|undefined=keepAction||keepPlan?{
      text:keepAction?text:"",photo:keepAction?photo:null,result:null,revision:item.revision,
      planText:keepPlan?planText:undefined,dueDate:keepPlan?dueDate:undefined,
      needsReview:item.revision!==r.revision+1,pane:"개선조치"
    }:undefined;
    afterSave(item,remaining,part==="plan"?"조치계획을 저장했습니다."+(result?" 변경된 평가로 다시 재평가해 주세요.":""):
      part==="state"?"평가를 다시 열었습니다.":item.status==="완료"?"개선조치를 완료했습니다.":"개선조치 기록을 저장했습니다.");
  };
  const reassess = () => startJob ? startJob({record_id:r.id,revision:r.revision,description:text,photo_ids:photo?[photo.id]:[]},true) : run("개선조치의 위험도를 재평가하고 있습니다", async () => { const f = new FormData(); f.set("text", text); if (photo) { const prepared = await protect(photo, "개선조치의 위험도를 재평가하고 있습니다"); setPhoto(prepared); f.set("photo_id", prepared.id); } const data=await (await api(`/assessments/${r.id}/reassess`, f)).json();setAnswers({});setPending(data.questions?.length?data:null);setResult(data); setDraftChanged(false); });
  const savePlan=()=>run("조치계획을 저장하고 있습니다",async()=>{const body={revision:r.revision,text:planText,due_date:dueDate};await finish(await api(`/assessments/${r.id}/plan`,{...body,request_id:requestId(`plan:${r.id}`,body)}),"plan");});
  const confirmAfter=(answers:FactAnswer[])=>run("확인한 조건으로 재평가를 정리하고 있습니다",async()=>{if(!pending)return;const data=await(await api(`/analyses/${pending.draft_id}/confirm`,{answers})).json();setAnswers({});setPending(data.questions?.length?data:null);setResult(data);});
  const save = (complete: boolean) => run("개선조치 기록을 저장하고 있습니다", async () => { if (!result) return; const body = { draft_id: result.draft_id, revision: result.revision, p: result.p, s: result.s, complete }; await finish(await api(`/assessments/${r.id}/actions`, { ...body, request_id: requestId(r.id, body) }),"action"); });
  const reopen = () => run("평가 상태를 변경하고 있습니다", async () => { const body = { revision: r.revision, status: "조치 중" }; await finish(await api(`/assessments/${r.id}/state`, { ...body, request_id: requestId(r.id, body) }),"state"); });
  const source=focus&&(
      <section  className="reference-pane" aria-label="원본 위험성평가" tabIndex={0}>
        <h3>원본 위험성평가</h3>
        {photosOf(r).length>1&&<button className="text-button" onClick={()=>setComparing(true)}>사진 확대 비교</button>}
        {comparing&&<ComparePhotos record={r} close={()=>setComparing(false)}/>}<p className="muted small">{r.before.category} · 빈도 {r.before.p} / 강도 {r.before.s}</p>{!!r.submitter_name && <p className="detail-submitter">{nameLabel}: {r.submitter_name}</p>}
        <dl className="record-description"><dt>위험상황</dt><dd>{r.before.scenario}</dd><dt>감소대책</dt><dd>{r.before.solution}</dd></dl><div className="detail-photos">{(r.photo_urls?.length?r.photo_urls:[r.photo_url]).map((url,index)=><LoadingPhoto zoom key={url||index} url={url} alt={`개선 전 현장 사진 ${index+1}`}/>)}</div><details><summary>관련근거</summary><p>{r.policy} · 빈도 {r.before.p} / 강도 {r.before.s}</p>{r.policy === "LEGACY-UNKNOWN" && policy && <p>기존 점수·등급은 당시 기록 그대로입니다. 이후 재평가에는 {policy.version} 기준을 적용합니다.</p>}<LawReferences text={r.before.law} initial={r.before.law_references}/></details>
    {r.after && <div className="saved-action"><div><strong>최근 개선조치</strong><Score value={r.after} /></div><p>{r.after.text || "기존 기록에 조치내용 없음"}</p><LoadingPhoto zoom url={r.after.photo_url} alt="개선 후 현장 사진"/><small>{r.after.actor || "기존 기록"} · {dateText(r.after.created_at || "")}</small></div>}
      </section>
  );
  useEffect(()=>{
    if(focus&&result&&pane==="개선조치"){
      const block=editor.current?.querySelector(".reassessment");
      if(block&&!initialDraft?.result)block.scrollIntoView({block:"nearest"});
    }
  },[result?.draft_id]);
  if(focus)return <div className="focus-record">
    <header className="work-summary">
      <div><h2>{r.facility} · {r.before.location}</h2>{(r.inspection_type||r.department)&&<span className="row-context">{r.inspection_type||r.department}</span>}<p title={r.before.scenario}>{r.before.scenario}</p></div>
      <div className="work-score"><Badge value={r.status}/><span>최초</span><Score value={r.before}/></div>
      <button className="button secondary source-open" onClick={()=>setSheet(true)}>원본 보기</button>
    </header>
    <div className="work-columns">
      <div className="work-source">{!sheet&&source}</div>
      {sheet&&<Surface kind="sheet" title="원본 보기" close={()=>setSheet(false)}>{source}</Surface>}
      <section className="work-editor" aria-label="개선조치 작성 영역">
        {(actionDirty||planDirty)&&<small className="draft-hint">이 탭에 임시 보관 중 · 새로고침하면 삭제됩니다</small>}
        <EditorTabs pane={pane} dirty={[planDirty,actionDirty]} locked={!!busy} select={v=>{
          setPane(v);onClear?.();if(editor.current)editor.current.scrollTop=0;
        }}/>
        <div className="work-input" ref={editor} role="tabpanel" id="editor-body" aria-labelledby={"editor-"+panes.indexOf(pane)} tabIndex={0}>
          {draftChanged&&<div className="draft-conflict" role="alert"><span>시트 또는 앱에서 평가가 변경되었습니다. 작성한 조치내용과 사진은 유지됩니다. 변경 내용을 확인하고 다시 재평가해 주세요.</span>
            <button className="text-button" onClick={()=>setDraftChanged(false)}>최신 원본 확인</button></div>}
          {pane==="조치이력"?fetching?<p role="status">조치이력을 불러오는 중입니다</p>:
                <div className="history"><h3>변경 이력 <span>{events.length}</span></h3>{historyError ? <p role="alert">{historyError}<button className="text-button" onClick={()=>refreshHistory(n=>n+1)}>이력 다시 불러오기</button></p> : events.length ? [...events].reverse().map(e => <div className="history-event" key={e.id}><i /><div><strong>{e.kind}</strong><span>{dateText(e.at)} · {e.actor}</span><p>{e.text}</p>{e.after && <Badge value={`${e.after.grade} · ${e.after.score}점`} tone={e.after.tone} />}</div></div>) : <p className="muted small">아직 변경 이력이 없습니다.</p>}</div>
          :r.status==="완료"?<><div className="completed-panel"><CheckCircle2 size={22} /><strong>개선조치가 완료되었습니다.</strong><button className="button secondary" disabled={!!busy} onClick={reopen}><RotateCcw size={15} />다시 열기</button></div>{(planDirty||actionDirty)&&<p>저장하지 않은 초안이 있습니다. 다시 열면 이어서 작성할 수 있습니다.</p>}</>
          :pane==="조치계획"?<fieldset disabled={!!busy} className="action-form">
            <div className="action-plan"><h3>조치계획</h3><label>계획 내용<textarea aria-label="조치계획 내용" rows={3} maxLength={6000} value={planText} onChange={e=>setPlanText(e.target.value)} placeholder="예정된 조치내용을 작성해 주세요."/></label><label>조치 예정일 <span className="optional">선택</span><input aria-label="조치 예정일" type="date" value={dueDate} onChange={e=>setDueDate(e.target.value)}/></label></div>
            <p className="muted small">조치계획은 재평가 없이 저장할 수 있습니다.</p>
          </fieldset>:!policy?<p role="alert">평가 기준을 확인할 수 없습니다. 관리자에게 문의하세요.</p>:
          <>
            {r.plan&&<details className="work-plan" open><summary>저장된 조치계획 {r.plan.due_date&&" · "+r.plan.due_date}</summary><p>{r.plan.text}</p></details>}
            <CriteriaButton policy={policy}/>
            <fieldset disabled={!!busy} className="action-form">
              <h3><ClipboardCheck size={18} />개선조치 기록</h3><label>실제 조치내용<textarea aria-label="실제 조치내용" rows={4} maxLength={6000} value={text} placeholder="어떤 개선을 했는지 구체적으로 작성해 주세요." onChange={e => { setText(e.target.value); setResult(null);setPending(null); }} /></label><label>개선 후 사진 <span className="optional">선택</span></label><PhotoInput enhanced={enhanced} value={photo} disabled={!!busy} onRotate={photo?turn=>rotate(photo,turn,p=>{setPhoto(p);setResult(null);setPending(null);}):undefined} onUpload={f => upload(f, p => { setPhoto(p); setResult(null);setPending(null); })} onChange={p => { onClear?.();setPhoto(p); if (p?.id !== photo?.id) {setResult(null);setPending(null);} }} />
              {result&&<button className="button secondary full reassess-button" disabled={!!busy || !text.trim() || !enhanced && !!photo && !photo.confirmed} onClick={reassess}><Sparkles size={17} />다시 재평가하기</button>}
              {pending&&<FactQuestions key={pending.draft_id} questions={pending.questions} values={answers} onEdit={setAnswers} disabled={!!busy} onConfirm={confirmAfter}/>}<>{result && <div className={`reassessment ${enhanced ? "next-action" : ""}`}><h3>재평가 결과 검토</h3><p>{result.rationale}</p><div className="field-row"><label>빈도<select value={result.p} onChange={e => { const p = +e.target.value; setResult({ ...result, ...calculated(policy, p, result.s) }); }}>{policy.p_levels.map(v => <option key={v.value} value={v.value}>{v.value} · {v.description}</option>)}</select></label><label>강도<select value={result.s} onChange={e => { const s = +e.target.value; setResult({ ...result, ...calculated(policy, result.p, s) }); }}>{policy.s_levels.map(v => <option key={v.value} value={v.value}>{v.value} · {v.description}</option>)}</select></label><Score value={result} /></div><p className="small muted">현장 확인에 따라 값을 조정한 뒤 저장하세요. 완료 처리는 담당자의 확인을 의미합니다.</p></div>}</>
            </fieldset>
          </>}
        </div>
        {(pane!=="조치이력"&&r.status!=="완료"||info)&&<div className="work-save">
          {info}
          {unapplied&&pane==="개선조치"&&<p role="status" className="draft-hint">선택한 조건을 반영하거나 선택을 해제한 후 저장하세요.</p>}
          {pane!=="조치이력"&&r.status!=="완료"&&(pane==="조치계획"?
            <button className="button secondary full" disabled={!!busy||!planDirty||!planText.trim()||draftChanged} onClick={savePlan}>조치예정으로 저장</button>:policy&&(!result?
            <button className="button secondary full reassess-button" disabled={!!busy || !text.trim() || !enhanced && !!photo && !photo.confirmed} onClick={reassess}><Sparkles size={17} />AI 재평가하기</button>:
            <div className="button-row"><button className="button secondary" disabled={!!busy || unapplied || enhanced && !!photo && !photo.confirmed} onClick={() => save(false)}>조치 중으로 저장</button><button className="button primary" disabled={!!busy || unapplied || enhanced && !!photo && !photo.confirmed} onClick={() => save(true)}><Check size={16} />확인 후 완료</button></div>))}
        </div>}
      </section>
    </div>
  </div>;
  return <div className="action-detail">
    <header className="selected-context">
      <div className="selected-context-title"><span className="eyebrow">선택한 위험요인</span><h2 title={`${r.facility} · ${r.before.location}`}>{r.facility} · {r.before.location}</h2><p className="muted small">{r.department ? `${r.department} · ` : ""}{dateText(r.created_at)}</p><button className="text-button reference-jump" onClick={showOriginal}>원본 보기<ArrowUpRight size={13}/></button></div>
      <div className="selected-context-risk"><Badge value={r.status} /><span className="small muted">최초 평가</span><Score value={r.before} /></div>
    </header>
    <div className="action-detail-body">
      <section ref={original} className="reference-pane" aria-label="원본 위험성평가" tabIndex={0}>
        <h3>원본 위험성평가</h3><p className="muted small">{r.before.category} · 빈도 {r.before.p} / 강도 {r.before.s}</p>{r.submitter_name !== undefined && <p className="detail-submitter">{nameLabel}: {r.submitter_name}</p>}
        <dl className="record-description"><dt>위험상황</dt><dd>{r.before.scenario}</dd><dt>감소대책</dt><dd>{r.before.solution}</dd></dl><div className="detail-photos">{(r.photo_urls?.length?r.photo_urls:[r.photo_url]).map((url,index)=><LoadingPhoto key={url||index} url={url} alt={`개선 전 현장 사진 ${index+1}`}/>)}</div><details><summary>평가 기준 · 관련근거</summary><p>{r.policy} · 빈도 {r.before.p} / 강도 {r.before.s}</p>{r.policy === "LEGACY-UNKNOWN" && policy && <p>기존 점수·등급은 당시 기록 그대로입니다. 이후 재평가에는 {policy.version} 기준을 적용합니다.</p>}{policy && <Criteria policy={policy} />}<LawReferences text={r.before.law} initial={r.before.law_references}/></details>
    {r.after && <div className="saved-action"><div><strong>최근 개선조치</strong><Score value={r.after} /></div><p>{r.after.text || "기존 기록에 조치내용 없음"}</p><LoadingPhoto url={r.after.photo_url} alt="개선 후 현장 사진"/><small>{r.after.actor || "기존 기록"} · {dateText(r.after.created_at || "")}</small></div>}
      </section>
      <section className="action-editor" aria-label="개선조치 작성 영역" tabIndex={0}>
        <h3 className="action-editor-title">개선조치 작성</h3>
    {draftChanged && <p role="status" className="draft-conflict">시트 또는 앱에서 평가가 변경되었습니다. 작성한 조치내용과 사진은 유지됩니다. 변경 내용을 확인하고 다시 재평가해 주세요.</p>}
    {r.status === "완료" ? <div className="completed-panel"><CheckCircle2 size={22} /><strong>개선조치가 완료되었습니다.</strong><button className="button secondary" disabled={!!busy} onClick={reopen}><RotateCcw size={15} />다시 열기</button></div> : !policy ? <p role="alert">원래 평가 기준이 확인되지 않아 재평가할 수 없습니다. 관리자에게 기준 이관을 요청하세요.</p> : <fieldset disabled={!!busy} className="action-form"><div className="action-plan"><h3>조치계획</h3><label>계획 내용<textarea aria-label="조치계획 내용" rows={3} maxLength={6000} value={planText} onChange={e=>setPlanText(e.target.value)} placeholder="예정된 조치내용을 작성해 주세요."/></label><label>조치 예정일 <span className="optional">선택</span><input aria-label="조치 예정일" type="date" value={dueDate} onChange={e=>setDueDate(e.target.value)}/></label><button className="button secondary full" disabled={!!busy||!planText.trim()||draftChanged} onClick={savePlan}>조치예정으로 저장</button><p className="small muted">계획만 저장할 때에는 AI 재평가가 필요하지 않습니다.</p></div><h3><ClipboardCheck size={18} />개선조치 기록</h3><label>실제 조치내용<textarea aria-label="실제 조치내용" rows={4} maxLength={6000} value={text} placeholder="어떤 개선을 했는지 구체적으로 작성해 주세요." onChange={e => { setText(e.target.value); setResult(null);setPending(null); }} /></label><label>개선 후 사진 <span className="optional">선택</span></label><PhotoInput enhanced={enhanced} value={photo} disabled={!!busy} onRotate={photo?turn=>rotate(photo,turn,p=>{setPhoto(p);setResult(null);setPending(null);}):undefined} onUpload={f => upload(f, p => { setPhoto(p); setResult(null);setPending(null); })} onChange={p => { onClear?.();setPhoto(p); if (p?.id !== photo?.id) {setResult(null);setPending(null);} }} /><button className="button secondary full reassess-button" disabled={!!busy || !text.trim() || !enhanced && !!photo && !photo.confirmed} onClick={reassess}><Sparkles size={17} />AI 재평가하기</button>{pending&&<FactQuestions key={pending.draft_id} questions={pending.questions} disabled={!!busy} onConfirm={confirmAfter}/>}<>{result && <div className={`reassessment ${enhanced ? "next-action" : ""}`}><h3>재평가 결과 검토</h3><p>{result.rationale}</p><div className="field-row"><label>빈도<select value={result.p} onChange={e => { const p = +e.target.value; setResult({ ...result, ...calculated(policy, p, result.s) }); }}>{policy.p_levels.map(v => <option key={v.value} value={v.value}>{v.value} · {v.description}</option>)}</select></label><label>강도<select value={result.s} onChange={e => { const s = +e.target.value; setResult({ ...result, ...calculated(policy, result.p, s) }); }}>{policy.s_levels.map(v => <option key={v.value} value={v.value}>{v.value} · {v.description}</option>)}</select></label><Score value={result} /></div><p className="small muted">현장 확인에 따라 값을 조정한 뒤 저장하세요. 완료 처리는 담당자의 확인을 의미합니다.</p><div className="button-row"><button className="button secondary" disabled={!!busy || enhanced && !!photo && !photo.confirmed} onClick={() => save(false)}>조치 중으로 저장</button><button className="button primary" disabled={!!busy || enhanced && !!photo && !photo.confirmed} onClick={() => save(true)}><Check size={16} />확인 후 완료</button></div></div>}</></fieldset>}
    <div className="history"><h3>변경 이력 <span>{events.length}</span></h3>{historyError ? <p role="alert">{historyError}</p> : events.length ? [...events].reverse().map(e => <div className="history-event" key={e.id}><i /><div><strong>{e.kind}</strong><span>{dateText(e.at)} · {e.actor}</span><p>{e.text}</p>{e.after && <Badge value={`${e.after.grade} · ${e.after.score}점`} tone={e.after.tone} />}</div></div>) : <p className="muted small">아직 변경 이력이 없습니다.</p>}</div>      </section>
    </div>
  </div>;
}

