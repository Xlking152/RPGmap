import test from 'node:test';
import assert from 'node:assert/strict';
import { auditUiIcons } from '../scripts/audit-ui-icons.mjs';
import { publicRuleAssets } from '../scripts/build-ruleset.mjs';
import { pf1eRuleset as pf } from '../src/rulesets/pf1e/index.js';
import { art } from '../src/ui/battle/view.js';
import { artwork, copyLibraryItem } from '../src/ui/compendium/view.js';
import { readerHero } from '../src/ui/cards/reader-content.js';
import { renderIconBadge } from '../src/ui/icon-badge.js';

test('built-in rules, not just existing icon keys, are covered by both package indexes and both renderers', async () => {
  const {issues, totals, packages, categories, rows} = await auditUiIcons();
  assert.deepEqual(issues,[]);
  assert.equal(totals.missing,0);
  assert.equal(totals.total,totals.dedicated+totals.variant+totals.reuse+totals.provisional);
  assert.equal(totals.variant,categories.pf1e.archetypes.total);
  assert.equal(totals.total,packages.pf1e.entries+packages['infinite-horror'].entries);
  assert.equal(new Set(rows.map(row=>row.key)).size,totals.total);
  assert.ok(packages.pf1e.legacy>=6 && packages.pf1e.canonical>=17);
  const indexed = new Map(rows.map(row=>[row.key,row]));
  const compass = indexed.get('pf1e/features/sorcerer-bloodlines-26');
  if (compass?.name==='可选能力 26') assert.equal(compass.kind,'provisional');
  const links = rows.filter(row=>row.key.startsWith('infinite-horror/statuses/derived-bad-'));
  assert.equal(links.length,63);
  for (const row of links) {
    const base = row.key.replace('/derived-bad-','/').replace(/-(light|severe|destruction)$/,'');
    assert.equal(row.icon,indexed.get(base).icon,row.key);
  }
  for (const type of ['dead','unconscious']) {
    const key = `/statuses/derived-${type}`;
    assert.equal(indexed.get('pf1e'+key).icon,indexed.get('infinite-horror'+key).icon);
  }
});

test('an image shared exclusively by family members retains one local caption without invented related rules', async () => {
  const {files,resources} = await publicRuleAssets('infinite-horror');
  const captions = JSON.parse(files.get(resources.libraryIcons));
  const file = resources['icon.statuses.bad-status-32'];
  const family = Object.entries(captions).filter(([key])=>resources[key]===file);
  assert.equal(family.length,1);
  const info = family[0][1];
  assert.equal(info.name,'冻结点数');
  assert.deepEqual(info.related,[]);
  for (const level of ['轻度','重度','毁灭']) assert.ok(info.keywords.includes(`冻结点数 · ${level}`));
  assert.ok(!info.keywords.includes('法术'));
});

const fingerprint = 'c'.repeat(64);
const ruleset = {...pf,metadata:{
  packageFingerprint:fingerprint,
  assetBase:`/api/packages/rulesets/${pf.id}/${pf.version}/content/${fingerprint}/files/`,
  resources:{
    'icon.spells.chm-spell-火球术':'assets/icons/default.webp',
    'icon.skills.heal':'assets/icons/custom.webp',
    'icon.statuses.pf1e-unconscious':'assets/icons/unconscious.webp',
    spellGlyphs:'assets/spell-glyphs.svg',
  },
}};
const spell = {id:'chm-spell-火球术',category:'spells',name:'火球术',source:'ruleset'};

test('explicit personal icons survive copies, reader, badge and HUD including spells with a legacy glyph', () => {
  for (const [icon,match] of [
    ['resource:icon.skills.heal', /assets\/icons\/custom\.webp/],
    ['pack:personal/own.webp', /\/api\/icon-packs\/personal\/own\.webp/],
    ['builtin:skull', /data-icon-source="builtin"/],
  ]) {
    const item = {...spell, icon};
    const copy = copyLibraryItem({...item,item},ruleset);
    assert.equal(copy.icon,icon);
    const hero = readerHero({ruleset,item,meta:{},category:item.category,name:item.name,view:{tags:[]}});
    for (const html of [hero,artwork(item,ruleset,36),art({...item,artId:item.id},ruleset),
        renderIconBadge(copy,{ruleset,size:36})]) {
      assert.match(html,match);
      assert.doesNotMatch(html,/default\.webp|data-spell-glyph/);
    }
  }
});

test('default markers keep their art and external or user entries without a file keep a usable fallback', () => {
  assert.match(art({...spell,artId:spell.id,icon:'sem:spell.fire.ball'},ruleset),/default\.webp/);
  assert.match(art({category:'statuses',artId:'pf1e-unconscious',icon:'moon'},ruleset),/unconscious\.webp/);
  const missing = {id:'homebrew',category:'skills',name:'自定技能',source:'user'};
  assert.match(artwork(missing,ruleset,36),/rpg-builtin-svg/);
  const external = {id:'no-art-pack',version:'1.0.0',metadata:{resources:{}}};
  assert.match(artwork({...missing,source:'ruleset'},external,36),/rpg-builtin-svg/);
});
