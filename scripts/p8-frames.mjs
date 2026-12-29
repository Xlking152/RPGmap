// Performance clocks below are in page performance.now() milliseconds.
// A callback alone cannot prove presentation. Keep the renderer's committed,
// fully presented main frames and explicitly fail closed on unsupported traces.
import { setTimeout as delay } from 'node:timers/promises';
import { waitFor } from './p8-chrome.mjs';

export function distribution(values) {
  const xs=values.filter(Number.isFinite).sort((a,b)=>a-b);
  const at=p=>xs[Math.ceil(p*xs.length)-1]??null;
  const over=limit=>xs.filter(t=>t>limit+1e-7).length;
  return {n:xs.length,min:xs[0]??null,p50:at(.5),p95:at(.95),p99:at(.99),max:at(1),
    over33:over(33.4),over50:over(50),over100:over(100)};
}

export function cadence(times,start,end) {
  const durationMs=end-start;
  if (!(Number.isFinite(durationMs)&&durationMs>0)) throw Error('Invalid sampling window');
  const ts=[...new Set(times.filter(t=>Number.isFinite(t)&&t>=start&&t<end))].sort((a,b)=>a-b);
  const gaps=ts.slice(1).map((t,i)=>t-ts[i]);
  const intervals=distribution(gaps);
  const longestGapMs=Math.max(intervals.max??0,(ts[0]??end)-start,end-(ts.at(-1)??start));
  // The minimum over all sliding, complete 1s windows can only change just
  // after an update leaves the window. Include the leading and trailing gaps.
  let slowestSecond=null;
  if(durationMs>=1000) {
    let last=0;
    while(last<ts.length && ts[last]<start+1000) last++;
    slowestSecond=last;
    for(let i=0;i<ts.length && ts[i]<end-1000;i++){
      while(last<ts.length && ts[last]<=ts[i]+1000) last++;
      slowestSecond=Math.min(slowestSecond,last-i-1);
    }
  }
  return {start,end,durationMs,updates:ts.length,fps:ts.length*1000/durationMs,intervals,slowestSecond,longestGapMs,
    missed60InLongestGap:Math.max(0,Math.round(longestGapMs*60/1000)-1)};
}

const START='rpgmap-p8-start', END='rpgmap-p8-end';
export function parseTrace(events,{lost=false,headless=false,focused=true,visible=true}={}) {
  const markers=name=>events.filter(e=>e.name===name && e.ph==='I' && Number.isFinite(e.args?.data?.startTime));
  const starts=markers(START), ends=markers(END);
  if(starts.length!==1||ends.length!==1||starts[0].pid!==ends[0].pid || !(ends[0].ts>starts[0].ts))
    throw Error('Missing or inconsistent User Timing markers');
  const [a]=starts,[b]=ends;
  const start=a.args.data.startTime, end=b.args.data.startTime;
  const offset=a.ts/1000-start, driftMs=b.ts/1000-end-offset;
  if(!(end>start))throw Error('Invalid trace clock');
  const pool=new Map(), presented=new Map();
  let incomplete=0,dropped=0,partial=0,missing=0,uncommitted=0;
  const sorted=events.filter(e=>e.pid===a.pid && (e.name==='PipelineReporter' || e.name==='Commit'&&e.ph==='b'))
    .sort((x,y)=>x.ts-y.ts || priority(x)-priority(y));
  // These async track IDs are recycled after a report ends, often at the
  // exact same microsecond. Commit is nested inside its reporter's lifetime.
  function priority(e) { return e.ph==='e'?0:e.name==='PipelineReporter'?1:2; }
  for(const e of sorted) {
    const id=e.id2?.local??e.id2?.global??e.id;
    if(id==null)continue;
    const t=e.ts/1000-offset;
    const prev=pool.get(id);
    if(e.name==='Commit'){
      if(prev) prev.commit=t;
      continue;
    }
    if(e.ph==='b'){
      if(prev && prev.begin>=start && prev.begin<end && prev.state==='STATE_PRESENTED_ALL') incomplete++;
      const f=e.args?.frame_reporter;
      pool.set(id,{begin:t,state:f?.state,missing:f?.has_missing_content||f?.checkerboarded_needs_raster||f?.checkerboarded_needs_record});
    } else if(e.ph==='e' && prev){
      pool.delete(id);
      if(t<start||prev.begin>end)continue;
      if(prev.state==='STATE_DROPPED'){dropped++;continue;}
      if(prev.state==='STATE_PRESENTED_PARTIAL'){partial++;continue;}
      if(prev.state!=='STATE_PRESENTED_ALL')continue;
      if(prev.missing){missing++;continue;}
      if(!(prev.begin<=prev.commit && prev.commit<=t)){uncommitted++;continue;}
      if(!presented.has(t)||presented.get(t).commit<prev.commit)presented.set(t,{begin:prev.begin,commit:prev.commit,end:t});
    }
  }
  for(const p of pool.values())if(p.state==='STATE_PRESENTED_ALL'&&p.begin>=start&&p.begin<end)incomplete++;
  const frames=Array.from(presented.values()).sort((x,y)=>x.end-y.end);
  const reliable=!lost && !headless && focused && visible && !incomplete && Math.abs(driftMs)<1 && frames.length>0;
  return {start,end,clockOriginMs:offset,driftMs,headless,focused,visible,lost,incomplete,dropped,partial,missing,uncommitted,reliable,frames};
}

// Inputs and mutations may occur after a BeginFrame but before the renderer
// commits. A later presentation of an earlier commit cannot include that input.
export function presentedAfter(trace,time) {
  if(!Number.isFinite(time))return null;
  return trace.frames.find(f=>f.commit>=time)?.end??null;
}

export function motionReport(trace,updates,start=trace.start,end=trace.end) {
  // Only count distinct presentations that had pending UI changes. When
  // several changes were batched into one commit they count exactly once.
  const changes=updates.filter(t=>Number.isFinite(t)&&t<end).sort((a,b)=>a-b);
  const visible=[];
  let i=0;
  for(const f of trace.frames){
    if(i>=changes.length || f.commit<changes[i])continue;
    while(i<changes.length && f.commit>=changes[i])i++;
    visible.push(f.end);
  }
  const effective=cadence(visible,start,end);
  const pass=trace.reliable&&effective.fps>=60&&effective.intervals.n>0&&effective.intervals.p95<=16.7+1e-7;
  return {effective,pass,p99WithinBudget:(effective.intervals.p99??Infinity)<=33.4+1e-7,
    commits:cadence(trace.frames.map(f=>f.end),start,end),changes:cadence(changes,start,end)};
}

export async function withTrace(b,run) {
  const events=[];
  let done=false,lost=false,peakBuffer=0;
  const off=b.on((method,params)=>{
    if(method==='Tracing.tracingComplete'){lost=!!params.dataLossOccurred;done=true;}
    if(method==='Tracing.bufferUsage')peakBuffer=Math.max(peakBuffer,params.percentFull??params.value??0);
    if(method==='Tracing.dataCollected')for(const e of params.value){
      if(e.name==='PipelineReporter'||(e.name==='Commit' && e.ph==='b')||e.name===START||e.name===END)events.push(e);
    }
  });
  let value,status,active=false;
  try {
    await b.send('Tracing.start',{traceConfig:{recordMode:'recordUntilFull',traceBufferSizeInKb:196608,
      includedCategories:['disabled-by-default-devtools.timeline.frame','blink.user_timing'],excludedCategories:['*']},
      bufferUsageReportingInterval:1000,transferMode:'ReportEvents'});
    active=true;
    await delay(180);
    await b.invoke((app,key)=>{
      const record=window.__p8Trace={focused:document.hasFocus(),visible:!document.hidden};
      record.blur=()=>{record.focused=false;};
      record.hide=()=>{if(document.hidden)record.visible=false;};
      window.addEventListener('blur',record.blur);
      document.addEventListener('visibilitychange',record.hide);
      performance.mark(key);
    },START);
    try{value=await run();}
    finally{
      await delay(200);
      status=await b.invoke((app,key)=>{
        performance.mark(key);
        const record=window.__p8Trace;
        window.removeEventListener('blur',record.blur);
        document.removeEventListener('visibilitychange',record.hide);
        delete window.__p8Trace;
        return {focused:record.focused&&document.hasFocus(),visible:record.visible&&!document.hidden};
      },END);
    }
    await delay(160);
  } finally {
    try{
      if(active){
        await b.send('Tracing.end');
        await waitFor(()=>done,'trace end',90000);
      }
    } finally {off();}
  }
  return {value,trace:{...parseTrace(events,{lost:lost||peakBuffer>=1,headless:b.headless,...status}),peakBuffer}};
}
