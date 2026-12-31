// Waiting jobs can poll less frequently, but cancel and tab return should be immediate.
export function nextCheck(state:{state:string; ahead:number}, hidden:boolean) {
  if(hidden)return 12000;
  if(state.state!=="waiting")return 1850;
  return state.ahead>=5 ? 5000 : state.ahead>=2 ? 3000 : 1500;
}

export function waitForCheck(ms:number, cancel?:AbortSignal) {
  return new Promise<void>(resolve=>{
    const timer=setTimeout(wake, ms+Math.random()*140);
    function wake(){
      clearTimeout(timer);
      document.removeEventListener("visibilitychange",resume);
      cancel?.removeEventListener("abort",wake);
      resolve();
    }
    function resume(){ if(!document.hidden)wake(); }
    document.addEventListener("visibilitychange",resume);
    if(cancel?.aborted)wake();
    else cancel?.addEventListener("abort",wake,{once:true});
  });
}
