"use client";
import {useEffect,useRef,useState, type ReactNode} from "react";
import {CheckCircle2, X, TriangleAlert, BookOpen} from "lucide-react";
import {LoadingScene,sceneFor} from "./loading-scene";
import {Criteria,type Policy} from "./policy";

export function Feedback({busy,error,retry,dismiss,immediate,compact,scene}:{scene?:ReturnType<typeof sceneFor>;immediate?:boolean;compact?:boolean;busy:string;error:string;retry?:()=>void;dismiss?:()=>void}) {
  const [visible,show]=useState(!!immediate);
  const [slow,delay]=useState(false);
  useEffect(()=>{
    const start=setTimeout(()=>show(true),300);
    const late=setTimeout(()=>delay(true),12000);
    return ()=>{clearTimeout(start);clearTimeout(late)};
  },[]);
  if(!error&&(!busy||!visible))return null;
  return <div className={error?"work-feedback problem":"work-feedback"} role={error?"alert":"status"}>
    {error?<TriangleAlert size={18}/>:compact?<span className="quiet-dots" aria-hidden="true"><i/><i/><i/></span>:<LoadingScene scene={scene??sceneFor(busy)} compact/>}
    <span className="feedback-label">{error||busy}{slow&&!error&&<small>평소보다 오래 걸리고 있습니다. 완료될 때까지 이 탭을 유지해 주세요.</small>}</span>
    {error&&retry&&<button type="button" className="text-button" onClick={retry}>다시 시도</button>}
    {error&&dismiss&&<button className="icon-button" title="안내 닫기" aria-label="안내 닫기" onClick={dismiss}><X size={17}/></button>}
  </div>;
}

export function Toast({text,dismiss}:{text:string;dismiss:()=>void}){
  useEffect(()=>{
    if(!text)return;
    try {navigator.vibrate?.(45);} catch {}
    const id=setTimeout(dismiss,3200);
    return ()=>clearTimeout(id);
  },[text,dismiss]);
  return text?<div className="work-toast"><div role="status"><CheckCircle2 size={18}/>{text}</div>
    <button className="icon-button" aria-label="알림 닫기" onClick={dismiss}><X size={16}/></button></div>:null;
}

// The dialog remains mounted so list filters, loaded images and scroll survive closing.
export function Surface({title,kind,children,close,open=true,inline=false}:{
  title:string;kind:"list"|"sheet"|"zoom"|"confirm";children:ReactNode;close:()=>void;open?:boolean;inline?:boolean;
}){
  const ref=useRef<HTMLDialogElement>(null);
  const start=useRef<number|null>(null);
  useEffect(()=>{
    const node=ref.current!;
    if(inline){node.setAttribute("open","");return ()=>node.removeAttribute("open");}
    if(!open)return;
    const previous=document.activeElement;
    node.showModal();
    return ()=>{
      node.close();
      if(previous instanceof HTMLElement && previous.isConnected)previous.focus({preventScroll:true});
    };
  },[open,inline]);
  return <dialog role={inline?"region":"dialog"} ref={ref} aria-label={title} className={"work-surface surface-"+kind+(inline?" inline-list":"")}
    onCancel={e=>{e.preventDefault();close();}}
    onClick={e=>{if(!inline&&e.target===e.currentTarget&&kind!=="confirm")close();}}>
    <div className="surface-body">
      {!inline&&<header onTouchStart={e=>start.current=e.touches[0].clientY}
        onTouchEnd={e=>{if(kind==="sheet"&&start.current!==null&&e.changedTouches[0].clientY-start.current>65)close();start.current=null;}}>
        <h2>{title}</h2><button title="닫기" aria-label={title+" 닫기"} className="icon-button" onClick={close}><X size={19}/></button>
      </header>}
      {children}
    </div>
  </dialog>;
}

export function CriteriaButton({policy}:{policy:Policy}){
  const [open,setOpen]=useState(false);
  const ref=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!open)return;
    const leave=(e:Event)=>{if(!ref.current?.contains(e.target as Node))setOpen(false);};
    document.addEventListener("pointerdown",leave);
    document.addEventListener("focusin",leave);
    return ()=>{document.removeEventListener("pointerdown",leave);document.removeEventListener("focusin",leave);};
  },[open]);
  return <div ref={ref} className="criteria-trigger" onKeyDown={e=>{
    if(e.key==="Escape"&&open){e.preventDefault();setOpen(false);ref.current?.querySelector("button")?.focus();}
  }}>
    <button type="button" className="text-button" aria-expanded={open} onClick={()=>setOpen(!open)}><BookOpen size={15}/>평가 기준</button>
    {open&&<div className="work-popover" role="region" aria-label="평가 기준표">
      <button type="button" aria-label="평가 기준 닫기" className="icon-button" onClick={()=>{setOpen(false);ref.current?.querySelector("button")?.focus();}}><X size={16}/></button>
      <Criteria policy={policy} expanded/>
    </div>}
  </div>;
}

export const panes=["조치계획","개선조치","조치이력"] as const;
export type Pane=typeof panes[number];
export function EditorTabs({pane,select,dirty,locked}:{pane:Pane;select:(v:Pane)=>void;dirty:boolean[];locked:boolean}){
  return <div className="editor-tabs" role="tablist" aria-label="조치 업무">
    {panes.map((name,i)=><button key={name} id={"editor-"+i} role="tab" aria-controls="editor-body"
      tabIndex={pane===name?0:-1} aria-selected={pane===name} disabled={locked}
      onClick={()=>select(name)} onKeyDown={e=>{
        const j=({ArrowLeft:(i+2)%3,ArrowRight:(i+1)%3,Home:0,End:2} as Record<string,number>)[e.key];
        if(j!==undefined){e.preventDefault();select(panes[j]);document.getElementById("editor-"+j)?.focus();}
      }}>{name}{dirty[i]&&<small>작성 중</small>}</button>)}
  </div>;
}
