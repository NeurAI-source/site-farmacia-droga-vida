// Keep stale queries from overwriting the user's latest search, including
// responses arriving after cancellation. The provided loader may accept signal.
export function debounceCatalogSearch(load,onResult,{delay=400,onError=()=>{}}={}){
 let timer,sequence=0,controller;
 const search=value=>{
   const current=++sequence;
   clearTimeout(timer);controller?.abort();controller=new AbortController();
   const signal=controller.signal;
   timer=setTimeout(async()=>{
     try{const result=await load(value,signal);if(current===sequence&&!signal.aborted)onResult(result);}
     catch(error){if(current===sequence&&!signal.aborted)onError(error);}
   },delay);
 };
 search.cancel=()=>{++sequence;clearTimeout(timer);controller?.abort();};
 return search;
}
