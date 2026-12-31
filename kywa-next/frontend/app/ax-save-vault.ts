// AX uses a sandboxed, opaque origin. IndexedDB is unavailable and Chromium
// discards history.state on reload. The fragment and the sealed tab payload
// are deliberately separate. Neither piece can be used to retrieve a save.
// Only encrypted packets from /saves/prepare may enter this store.
type Pending={id:string;scope:string;kind:"submit"|"actions"|"plan";until:number;blob:Blob};
const marker="kywa-save-v1:";
const suffix=/~r=([a-f0-9]{32})$/;
const maxBytes=10*1024*1024;
const uuid=/^[a-f0-9-]{36}$/i;
let active:Pending|undefined;
let namespace="";
let durable=false;
let originalName="";

function randomKey(){
  return Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,"0")).join("");
}
function setRecoveryPart(part:string){
  const tab=location.hash.slice(1).replace(suffix,"");
  const name=["actions","reports","inspect"].includes(tab)?tab:"inspect";
  history.replaceState(null,"","#"+name+(part?"~r="+part:""));
}
function resetEntry(){
  if(window.name.startsWith(marker))window.name=originalName;
  if(location.hash.match(suffix))try{setRecoveryPart("");}catch{/* no payload remains */}
  active=undefined;
  durable=false;
}
export function axVaultKey(){
  if(namespace)return namespace;
  namespace=randomKey();
  if(!window.name.startsWith(marker)){originalName=window.name;return namespace;}
  try{
    const part=location.hash.match(suffix)?.[1];
    if(!part||window.name.length>14*1024*1024)throw Error();
    const value=JSON.parse(window.name.slice(marker.length));
    if(!/^[a-f0-9]{32}$/.test(value.other)||!uuid.test(value.id)||!/^[a-f0-9]{64}$/.test(value.scope)
       ||!["submit","actions","plan"].includes(value.kind)||!Number.isFinite(value.until)||value.until<=Date.now()
       ||typeof value.data!=="string")throw Error();
    const bytes=Uint8Array.from(atob(value.data),char=>char.charCodeAt(0));
    if(bytes.length<32||bytes.length>maxBytes)throw Error();
    active={id:value.id,scope:value.scope,kind:value.kind,until:value.until,
            blob:new Blob([bytes],{type:"application/octet-stream"})};
    namespace=part+value.other;
    durable=true;
  }catch{resetEntry();}
  return namespace;
}
export function clearAxVault(){
  resetEntry();
  namespace="";
}
export function pendingAx(scope:string):Pending[]{
  axVaultKey();
  if(active&&active.until<=Date.now())resetEntry();
  return active?.scope===scope?[active]:[];
}
export function forgetAx(id:string){
  if(active?.id===id)resetEntry();
}
export function refreshableAx(){return durable;}
export async function keepAx(entry:Pending){
  if(active||entry.blob.size>maxBytes||!uuid.test(entry.id))throw Error("임시 보관 자료를 확인해 주세요.");
  const key=axVaultKey();
  const bytes=new Uint8Array(await entry.blob.arrayBuffer());
  let binary="";
  for(let pos=0;pos<bytes.length;pos+=16384)binary+=String.fromCharCode(...bytes.subarray(pos,pos+16384));
  if(active)throw Error("먼저 임시 보관된 작업을 확인하세요.");
  active=entry;
  try{
    const data=marker+JSON.stringify({id:entry.id,kind:entry.kind,scope:entry.scope,until:entry.until,
                                     other:key.slice(32),data:btoa(binary)});
    setRecoveryPart(key.slice(0,32));
    window.name=data;
    durable=window.name===data&&location.hash.match(suffix)?.[1]===key.slice(0,32);
  }catch{durable=false;}
  if(!durable){
    // Keep the in-memory copy for the current page, and tell the user.
    resetEntry();active=entry;
  }
}
