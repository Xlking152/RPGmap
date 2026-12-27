import assert from 'node:assert/strict';
import test from 'node:test';
import { healthBand, healthBandColor, normalizeHealthBand, visibleTokenHealth } from '../src/health/injury.js';
import { restrictedHealthSummary } from '../src/health/summary.js';
import { renderLimitedSheetBody } from '../src/entities/sheet/parts.js';
import { describeHealth } from '../src/health/model.js';
import { resourceMeters, meterMarkup } from '../src/ui/battle/meters.js';
import { pf1eRuleset as pf } from '../src/rulesets/pf1e/index.js';
import { escapeHtml } from '../src/ui/html.js';

test('life warnings use exact fractions, preserve unconfigured tracks and defer actual conditions to the rules',()=>{
  for (const [current,max,expected] of [[50,100,'重伤'],[10,100,'濒死'],[51,101,'轻伤'],[10,99,'重伤'],
    [76,100,'健康'],[75,100,'轻伤'],[0,0,null],[NaN,5,null],[1,Infinity,null],[0,5,'濒死']]) {
    assert.equal(healthBand({current,max}),expected);
  }
  const current=10,max=100;
  assert.equal(healthBand({current,max,dead:true}),'倒地');
  assert.equal(healthBand({current,max,unconscious:true}),'倒地');
  assert.equal(healthBand({current:-1,max,unconscious:true,dying:true}),'濒死');
  assert.equal(healthBandColor('重伤'),'#ff9d44');
  assert.equal(healthBandColor('濒死'),'#ff565f');
  assert.equal(normalizeHealthBand('11/32'),null);
});

test('both meters temporarily paint only health while preserving custom colors, temporary HP and rules',()=>{
  const actor={system:{hudBars:[{id:'hp',color:'#7bcdef',hud:true,sheet:true},
    {id:'resource:qi',color:'#cbaabc',hud:true,sheet:true}]}};
  const original=structuredClone(actor);
  for (const [current,color] of [[67,'#7bcdef'],[50,'#ff9d44'],[10,'#ff565f'],[80,'#7bcdef']]) {
    const health=pf.health.resolve({current,temp:100,nonlethal:1},{max:100});
    const view=describeHealth(health,{ruleset:pf});
    assert.equal(health.status,'normal');
    assert.equal(view.segments[1].color,'#3b82f6');
    assert.equal(view.segments[2].color,'#d99f2b');
    const [life,energy]=resourceMeters(actor,{health,resources:[{id:'qi',current:1,max:12}]});
    assert.equal(life.color,'#7bcdef');
    for (const kind of ['jr-meter','bd-meter']) {
      const html=meterMarkup(life,escapeHtml,kind);
      assert.ok(html.includes('--bar:'+color));
      if (current<=50) {
        assert.ok(html.includes(current===10?'濒死':'重伤'));
        assert.equal(view.segments[0].color,color);
      }
      assert.match(meterMarkup(energy,escapeHtml,kind),/--bar:#cbaabc/);
    }
  }
  assert.deepEqual(actor,original);
});

test('a public sheet never formats private template HP or a stale permission after revocation',()=>{
  const actor={name:'狼',system:{health:{current:775,max:988}}};
  const token={audienceRestricted:true,audienceVisibility:'precise',publicHealthBand:'重伤',
    visibleHealth:{current:367,max:781,temp:993}};
  const render=()=>renderLimitedSheetBody({actor,token});
  assert.deepEqual(visibleTokenHealth(token),{current:367,max:781});
  assert.match(render(),/367 \/ 781/);
  assert.doesNotMatch(render(),/775|988|993/);
  token.audienceVisibility='vague';
  assert.equal(restrictedHealthSummary(token),'');
  token.audienceVisibility='precise';
  delete token.visibleHealth;
  assert.match(render(),/重伤/);
  assert.doesNotMatch(render(),/367|781|775|988|993|width:|aria-valuenow/);
  token.publicHealthBand='<img onerror=1>';
  assert.equal(restrictedHealthSummary(token),'');
});
