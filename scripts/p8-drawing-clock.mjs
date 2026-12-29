// Optional pacing control. Windows timer wakeups can be coarser than one
// 165 Hz input period. Keep the experiment isolated from the Chrome process
// and from its CDP receiver. This costs one busy logical core while drawing.
// No system timer settings, browser flags or page clocks are changed.
import { on } from 'node:events';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';

if (!isMainThread) {
  const {rate,count}=workerData;
  parentPort.once('message', start=>{
    for(let i=1;i<=count;i++){
      const deadline=start+i*1000/rate;
      while(performance.now()<deadline)Atomics.pause?.();
      parentPort.postMessage(i);
    }
  });
  parentPort.postMessage('ready');
}

export async function precisePacer(rate,count) {
  if(!Number.isInteger(rate)||rate<1||rate>240||!Number.isInteger(count)||count<1||count>rate*60)
    throw Error('Invalid drawing schedule');
  const worker=new Worker(new URL(import.meta.url),{workerData:{rate,count}});
  const ticks=on(worker,'message',{close:['exit']});
  const dispose=async()=>{
    await ticks.return();
    await worker.terminate();
  };
  const read=async expected=>{
    const tick=await ticks.next();
    if(tick.done||tick.value[0]!==expected)throw Error('Missing drawing tick '+expected);
  };
  try { await read('ready'); }
  catch (error) { await dispose();throw error; }
  return {start:time=>worker.postMessage(time),read,dispose};
}
