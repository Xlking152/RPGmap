import test from 'node:test';
import assert from 'node:assert/strict';
import { cadence, distribution, parseTrace, presentedAfter, motionReport } from '../scripts/p8-frames.mjs';

function traceData() {
  const event=(name,ph,t,data={},pid=1)=>({name,ph,pid,ts:100000+(t*1000),id2:{local:'0xa'},args:data});
  const marker=(name,t)=>event('rpgmap-p8-'+name,'I',t,{data:{startTime:t}});
  const frame=(t,state='STATE_PRESENTED_ALL',attrs={},pid=1)=>[
    event('PipelineReporter','b',t,{frame_reporter:{state,...attrs}},pid),event('Commit','b',t+1,{},pid),
    event('PipelineReporter','e',t+10,{},pid)
  ];
  return [marker('start',0),...frame(0),...frame(10),...frame(21,'STATE_PRESENTED_PARTIAL'),
    ...frame(32,'STATE_DROPPED'),...frame(43,undefined,{has_missing_content:true}),
    ...frame(54,undefined,{},9),...frame(65).filter(e=>e.name!=='Commit'),marker('end',100)].reverse();
}

test('P8 renderer timing excludes partial, checkerboard, foreign process and compositor-only updates',()=>{
  const t=parseTrace(traceData());
  assert.deepEqual(t.frames,[{begin:0,commit:1,end:10},{begin:10,commit:11,end:20}]);
  assert.equal(t.reliable,true);
  for(const key of ['dropped','partial','missing','uncommitted']) assert.equal(t[key],1);
  assert.equal(presentedAfter(t,.5),10);
  assert.equal(presentedAfter(t,2),20);
  assert.equal(presentedAfter(t,13),null);
  assert.equal(presentedAfter(t,null),null);
});

test('P8 refuses diagnostic and incomplete traces as foreground evidence',()=>{
  const events=traceData();
  for(const o of [{lost:true},{headless:true},{focused:false},{visible:false}])
    assert.equal(parseTrace(events,o).reliable,false);
  assert.equal(parseTrace(events.filter(e=>e.ts!==120000)).reliable,false);
  assert.throws(()=>parseTrace(events.slice(1)),/markers/);
});

test('P8 reports effective changes, not compositor heartbeats, and does not round 59.99 to 60',()=>{
  const trace={start:0,end:100000,reliable:true,frames:Array.from({length:5999},(_,i)=>({commit:i*16.66+1,end:i*16.66+2}))};
  assert.equal(motionReport(trace,[0,.25,1]).effective.updates,1);
  assert.equal(motionReport(trace,[]).effective.updates,0);
  const report=motionReport(trace,trace.frames.map(f=>f.commit));
  assert.equal(report.effective.fps,59.99);
  assert.equal(report.pass,false);
  assert.equal(motionReport({...trace,reliable:false},trace.frames.map(f=>f.commit),0,1000).pass,false);
});

test('P8 counts unique times in a fixed half-open window, even when paused on a boundary',()=>{
  const result=cadence([0,100,100,200,1200,1300,1410,1500,2000],0,2000);
  assert.equal(result.updates,7);
  assert.equal(result.longestGapMs,1000);
  assert.equal(result.slowestSecond,1);
  assert.equal(result.intervals.over100,2);
  assert.equal(cadence([1200],0,1300).slowestSecond,0);
  assert.equal(cadence([],0,2100).longestGapMs,2100);
  assert.equal(cadence([1],0,10).intervals.p95,null);
  assert.equal(distribution([50,50.1,33.4,NaN,null]).over50,1);
  assert.throws(()=>cadence([],0,0),/window/);
});
