import test from 'node:test';
import assert from 'node:assert/strict';
import { measureP8Authoring } from '../scripts/map-p8-authoring.mjs';

test('P8 authoring: equal geometry, isolated replacement and a conflicting staircase',async()=>{
  const report=await measureP8Authoring({art:false,warmups:0,rounds:1});
  const [{adopted,held,sizes,individual}]=report.samples;
  assert.equal(individual.count,344);
  assert.equal(adopted.stairs,19);
  assert.equal(adopted.unrelatedLots,1);
  assert.equal(held.stairs,18);
  assert.equal(held.unrelatedLots,2);
  assert.equal(held.unrelatedContentChanges,0);
  assert.equal(sizes.individual.features,sizes.batch.features);
  assert.equal(sizes.batch.features,sizes.street.features);
  assert.ok(sizes.updated.archiveBytes>0);
  for(const step of ['individualEdits','streetPreview','batchConfirm','conflictTrial','updatePreview','updateConfirm']){
    assert.ok(Number.isFinite(report.median[step].ms));
    assert.ok(report.median[step].timerLagMs>=0);
  }
});
