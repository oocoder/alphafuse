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
Deno.test("boundaries: the model's reason never feeds sizing, policy or authorization",async()=>{
  const {sizeCandidate}=await import("../src/fuse/sizing.ts");
  const {materiality}=await import("../src/fuse/materiality.ts");
  const {evaluatePolicy}=await import("../src/fuse/policy.ts");
  const {authorize}=await import("../src/fuse/authorize.ts");
  const {withReason}=await import("../src/fuse/reason.ts");
  const {canonicalJSON}=await import("../src/store/audit.ts");
  const asOf=Date.parse("2026-12-04T21:05:00.000Z");
  const hits=[0,1].map(i=>({id:`hit_${i}`,url:`https://wire${i}.invalid/mega`,publisher:`wire${i}`,
    title:"MEGA cuts guidance",snippets:["MEGA cut its full-year guidance after a profit warning."],
    publishedAt:new Date(asOf-3_600_000).toISOString()}));
  const sizingInput={position:{ticker:"MEGA",qty:300,weight:0.37},
    quote:{ticker:"MEGA",last:64.5,dayReturn:-0.06,asOf},
    materiality:materiality("MEGA",hits,asOf),target:"SGOV",portfolioVersion:0};
  const context={clock:{now:()=>asOf},portfolio:{version:0,positions:[{ticker:"MEGA",qty:300,weight:0.37}]},
    fills:[],approvals:[]} as const;
  const shapes=["because the cited wire reported a guidance cut","<img src=x onerror=alert(1)>",
    "y".repeat(600)].map(rationale=>{
      // The reason is attached to the sized candidate, never passed into the sizer.
      const sized=sizeCandidate({...sizingInput});
      assert(sized,"fixture sizes to a candidate");
      const candidate=withReason(sized,rationale);
      const policy=evaluatePolicy(candidate,context);
      const decision=authorize({correlationId:"run_reason",portfolioVersion:candidate.portfolioVersion,
        legs:[{side:"sell",ticker:candidate.ticker,qty:candidate.sellQty,price:candidate.refPrice},
          {side:"buy",ticker:candidate.target,qty:20,price:100}]},{l1Passed:true,l2Passed:true});
      const {rationale:_omitted,...withoutReason}=candidate;
      return canonicalJSON({sized,candidate:withoutReason,policy,
        decision:{correlationId:decision.correlationId,portfolioVersion:decision.portfolioVersion,legs:decision.legs}});
    });
  assert(new Set(shapes).size===1,"sizing, gating and authorization are byte-identical across reasons");
});
/** The feed is display-only: untrusted headlines with no authority anywhere.
 * Nothing on the decision path (fuse inputs, prompt construction, the citation
 * gate, memory) may import the feed module or name a feed value, and the feed
 * module itself may not reach the decision path, the audit chain or memory. */
Deno.test("boundaries: the display-only feed never reaches the decision path",async()=>{
  const feedIdentifier=/\b(?:FeedItem|FeedPort|FeedResponse|makeSearchBackedFeed|FEED_MAX_ITEMS)\b/;
  for(const path of await sources(root)) {
    const relative=path.slice(root.length+1), source=await Deno.readTextFile(path);
    const imports=[...source.matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)["']([^"']+)["']/g)].map(m=>m[1]);
    const resolved=imports.map(imp=>new URL(imp,new URL(`file://${path}`)).pathname);
    if(/^(guardian|fuse|agent|signals|store|services|twins|adapters|lab|core)\//.test(relative)) {
      for(const target of resolved)assert(!/\/feed\//.test(target),`${relative} imports the feed module`);
      assert(!feedIdentifier.test(source),`${relative} names a feed value`);
    }
    if(relative.startsWith("feed/")) {
      for(const target of resolved)assert(!/\/(guardian|fuse|agent|signals|lab|adapters|twins|store)\//.test(target),`${relative} imports ${target}`);
      assert(!/\b(?:remember|events\s*\.\s*append|AuditAppend|AuthorizedDecision|LlmProposal|SizedCandidate|LlmPort|MemoryPort)\b/.test(source),`${relative} touches audit, memory or the decision path`);
    }
  }
});
