import assert from 'node:assert/strict';
import test from 'node:test';
import { crowdedTokenDetails } from '../src/render/token-view-model.js';

function fixture(entries) {
  return new Map(entries.map(([id,x,y,size=36])=>[id,{id,name:id,x,y,size}]));
}

test('selected and primary tokens have priority when name and health anchors collide', () => {
  const tokens = fixture([['first',3,5],['second',3,5],['third',3,5],['far',400,60]]);
  const project = token => token;
  assert.deepEqual(crowdedTokenDetails(tokens,null,[],project),new Set(['second','third']));
  assert.deepEqual(crowdedTokenDetails(tokens,'third',['second','third'],project),new Set(['first','second']));
  assert.equal(tokens.get('first').x,3);
  assert.equal(tokens.size,4);
});

test('large tokens claim a larger envelope and zooming into a cluster restores details', () => {
  const tokens = fixture([['large',0,0,144],['near',100,0]]);
  assert.deepEqual(crowdedTokenDetails(tokens,null,[],token=>token),new Set(['near']));
  assert.equal(crowdedTokenDetails(tokens,null,[],token=>({...token,x:token.x*4})).size,0);
});

test('a 500-token stack projects each item only once and never drops the current selection', () => {
  const tokens = fixture(Array.from({length:500},(_,i)=>['t'+i,0,0]));
  let projections = 0;
  const hidden = crowdedTokenDetails(tokens,'t499',tokens.keys(),token=>{ projections++;return token; });
  assert.equal(projections,500);
  assert.equal(hidden.size,499);
  assert(!hidden.has('t499'));
});
