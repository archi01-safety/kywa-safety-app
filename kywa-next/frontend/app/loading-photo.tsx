"use client";
import {useEffect,useRef,useState} from "react";
import {LoaderCircle,RotateCcw} from "lucide-react";
import {appPath, axNext} from "./base-path";
import {requestApi,RequestError} from "./request-api";

export function LoadingPhoto({url,alt}:{url?:string;alt:string}){
  const image=useRef<HTMLImageElement>(null);
  const [state,setState]=useState("loading"),[attempt,setAttempt]=useState(0);
  const [privatePhoto, setPrivatePhoto] = useState<{key:string; src:string} | null>(null);
  const photoKey = `${url ?? ""}#${attempt}`;
  useEffect(() => {
    if (!axNext || !url) return;
    const path = appPath(url);
    const prefix = appPath("/api");
    if (!path.startsWith(prefix + "/")) { setState("failed"); return; }
    let blobUrl = "";
    const controller = new AbortController();
    requestApi(path.slice(prefix.length), undefined, "", controller.signal)
      .then(response => response.blob())
      .then(blob => {
        if (controller.signal.aborted) return;
        if (!blob.type.startsWith("image/")) throw new Error("사진 형식을 확인해 주세요.");
        blobUrl = URL.createObjectURL(blob);
        setPrivatePhoto({key:photoKey, src:blobUrl});
      })
      .catch(error => {
        if (!controller.signal.aborted) setState(error instanceof RequestError && error.code === "ax_drive_photo" ? "drive" : "failed");
      });
    return () => { controller.abort(); if (blobUrl) URL.revokeObjectURL(blobUrl); };
  }, [url, photoKey]);
  useEffect(()=>{setState(image.current?.complete&&image.current.naturalWidth>0?"loaded":"loading");const timer=setTimeout(()=>setState(s=>s==="loading"?"delayed":s),12000);return()=>clearTimeout(timer);},[url,attempt]);
  if(!url)return <div className="photo-status" role="status">등록된 사진이 없습니다</div>;
  if(state==="drive")return <div className="photo-status" role="status">Drive에 보관된 사진입니다. AX에서는 다시 불러올 수 없습니다.</div>;
  return <div className="loading-photo">
    <img ref={image} className={`record-photo ${state==="loaded"?"":"photo-pending"}`} src={axNext ? (privatePhoto?.key === photoKey ? privatePhoto.src : undefined) : appPath(url)+(attempt?(url.includes("?")?"&":"?")+`retry=${attempt}`:"")} alt={alt} onLoad={()=>setState("loaded")} onError={()=>setState("failed")}/>
    {state!=="loaded"&&<div className="photo-status" role="status">{state!=="failed"&&<LoaderCircle className="spin" size={20}/>}<span>{state==="failed"?"사진을 불러오지 못했습니다":state==="delayed"?"사진 연결이 지연되고 있습니다. 잠시 기다리거나 다시 시도해 주세요.":"사진을 불러오는 중입니다"}</span>{(state==="failed"||state==="delayed")&&<button type="button" className="text-button" onClick={()=>{setState("loading");setAttempt(a=>a+1);}}><RotateCcw size={14}/>사진 다시 불러오기</button>}</div>}
  </div>;
}
