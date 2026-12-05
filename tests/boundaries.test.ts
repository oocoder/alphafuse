/** Zero-dependency architectural checks over executable sources. */
async function sources(dir:string):Promise<string[]> {
  const paths:string[]=[];
  try {for await(const e of Deno.readDir(dir)) {
    const p=`${dir}/${e.name}`;
    if(e.isDirectory)paths.push(...await sources(p));
    else if(e.isFile&&p.endsWith(".ts")&&!/[._]test\.ts$/.test(p))paths.push(p);
  }}catch(e){if(!(e instanceof Deno.errors.NotFound))throw e;}
  return paths.sort();
}
function assert(ok:unknown,message:string):asserts ok {if(!ok)throw new Error(message);}
const root=new URL("../src/",import.meta.url).pathname.replace(/\/$/,"");
Deno.test("boundaries: deterministic stages have no ambient I/O or clocks",async()=>{
  const banned=[/\bDate\s*\.\s*now\b/,/\bnew\s+Date\s*\(\s*\)/,/\bperformance\s*\.\s*now\b/,/\bMath\s*\.\s*random\b/,/\bcrypto\s*\.\s*(?:randomUUID|getRandomValues)\b/,/\b(?:setTimeout|setInterval|fetch)\s*\(/,/\bDeno\s*\./];
  for(const dir of ["twins","fuse","lab","guardian"])for(const path of await sources(`${root}/${dir}`)) {
    // Existing loader is the explicit filesystem boundary; no runtime runner I/O.
    if(path===`${root}/lab/load.ts`||/\/(live|deadline)\.ts$/.test(path))continue;
    const source=(await Deno.readTextFile(path)).replace(/\/\*[\s\S]*?\*\//g,"").replace(/^\s*\/\/.*$/gm,"");
    for(const pattern of banned)assert(!pattern.test(source),`${path}: banned API ${pattern}`);
  }
});
Deno.test("boundaries: provider lanes and authority construction stay isolated",async()=>{
  for(const path of await sources(root)) {
    const relative=path.slice(root.length+1), source=await Deno.readTextFile(path);
    const imports=[...source.matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)["']([^"']+)["']/g)].map(m=>m[1]);
    for(const imp of imports) {
      const resolved=new URL(imp,new URL(`file://${path}`)).pathname;
      if(relative.startsWith("twins/"))assert(!/\/(adapters\/|config\.ts|services\/registry\.ts)/.test(resolved),`${relative} imports ${imp}`);
      if(relative.startsWith("adapters/"))assert(!/\/(twins|fuse|guardian|agent)\//.test(resolved),`${relative} imports ${imp}`);
      if(/^(guardian|fuse|agent|signals)\//.test(relative))assert(!/\/services\/(registry|live|pinned)\.ts$/.test(resolved)&&!/\/(twins|adapters)\//.test(resolved),`${relative} imports ${imp}`);
      if(relative==="services/live.ts")assert(!/\/twins\//.test(resolved),`${relative} imports ${imp}`);
    }
    if(relative!=="fuse/authorize.ts")assert(!/\b(?:constructAuthorizedDecision|authorizedBrand|authorizedInstances)\b/.test(source),`${relative} references private authorization mint`);
    if(relative.startsWith("store/"))assert(!/\b(?:LlmProposal|TradeProposal|SizedCandidate)\b/.test(source),`${relative} depends on proposals`);
  }
});
