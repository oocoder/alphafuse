export async function withDeadline<T>(fn: (signal: AbortSignal) => Promise<T>, ms: number, parent?: AbortSignal): Promise<T> {
 const controller = new AbortController();
 const relay = () => controller.abort(parent?.reason);
 parent?.addEventListener("abort", relay, { once:true });
 let timer: ReturnType<typeof setTimeout> | undefined;
 try { return await Promise.race([fn(controller.signal), new Promise<never>((_,reject)=>{ timer=setTimeout(()=>{controller.abort(); reject(new Error("timeout"));},ms); })]); }
 finally { if(timer!==undefined) clearTimeout(timer); parent?.removeEventListener("abort",relay); }
}
