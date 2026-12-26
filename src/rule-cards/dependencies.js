import { checkCard } from './data.js';
import { heldCardSources } from './references.js';

export const needsCardDependencies = pack =>
  Boolean(pack?.compatibility?.rulesetVersion || pack?.compatibility?.resources?.length || pack?.compatibility?.extensions?.length);

const identity = ({packId,revision}) => packId + '@' + revision;
const label = ({pack,owner}) => (owner ? owner + ' · ' : '') + identity(pack);

// Each layer is resolved against its complete final state. A world may use a
// published collection, but cannot satisfy a dependency of that collection.
// Held snapshots consume dependencies and never publish their partial contents.
export function cardDependencyIssues({ruleset, records, providers = [], consumers = false}) {
  const issues = new Map(), available = new Map(), waiting = new Map(), remaining = new Map();
  const add = record => {
    const key = identity(record.pack);
    if (!available.has(key) || record.visibility === 'players') available.set(key,record);
  };
  for (const provider of providers) add(provider);
  if (!consumers) for (const record of records) add(record);
  const scope = new Set(records);
  const ready = [];
  for (const record of records) {
    const {pack,visibility} = record;
    const {rulesetVersion,resources = [],extensions = []} = pack.compatibility || {};
    const issue = reason => issues.set(record,label(record) + ' · ' + reason);
    if (ruleset && (pack.ruleset !== ruleset.id || rulesetVersion && rulesetVersion !== ruleset.version)) {
      issue('要求规则 ' + pack.ruleset + (rulesetVersion ? '@' + rulesetVersion : ''));
    }
    for (const name of resources) {
      if (!Object.hasOwn(ruleset?.metadata?.resources || {},name)) issue('缺少规则资源 ' + name);
    }
    let count = 0;
    for (const dep of extensions) {
      const provider = available.get(identity(dep));
      if (!provider) issue('缺少依赖扩展 ' + identity(dep));
      else if (visibility === 'players' && provider.visibility !== 'players') issue('依赖仅 GM 可见的扩展 ' + identity(dep));
      else if (scope.has(provider)) {
        if (!waiting.has(provider)) waiting.set(provider,[]);
        waiting.get(provider).push(record);
        count++;
      }
    }
    if (count) remaining.set(record,count);
    else ready.push(record);
  }
  // Iterative traversal also handles long chains loaded from a personal index.
  for (const provider of ready) {
    for (const record of waiting.get(provider) || []) {
      if (issues.has(provider)) issues.set(record,label(record) + ' · 依赖扩展不可用 ' + identity(provider.pack));
      const count = remaining.get(record) - 1;
      if (count) remaining.set(record,count);
      else {
        remaining.delete(record);
        ready.push(record);
      }
    }
  }
  for (const record of remaining.keys()) issues.set(record,label(record) + ' · 扩展存在循环依赖');
  return issues;
}

export function assertCardDependencies(options) {
  const errors = cardDependencyIssues(options);
  checkCard(!errors.size,errors.values().next().value,'document_field_conflict');
}

export function heldConsumers(world) {
  const consumers = [];
  for (const {pack,ownerLabel} of heldCardSources(world)) {
    if (needsCardDependencies(pack)) consumers.push({pack,owner:ownerLabel,visibility:'players'});
  }
  return consumers;
}

export function checkTransferDependencies({ruleset,records,target,submitted,world:currentWorld}) {
  const published = records.filter(r => ['builtin','ruleset','compendium'].includes(r.source));
  const world = records.filter(r => r.source === 'world');
  if (target === 'actor') {
    assertCardDependencies({ruleset,records:submitted,providers:[...published,...world],consumers:true});
    return;
  }
  const current = new Map((target === 'world' ? world : published).map(r=>[r.pack.packId,r]));
  for (const record of submitted) current.set(record.pack.packId,record);
  const result = [...current.values()];
  if (target === 'compendium') assertCardDependencies({ruleset,records:result});
  if (target === 'compendium' && !currentWorld) return;
  const shared = target === 'world' ? result : world;
  const providers = target === 'world' ? published : result;
  assertCardDependencies({ruleset,records:shared,providers});
  if (currentWorld) assertCardDependencies({
    ruleset,records:heldConsumers(currentWorld),providers:[...providers,...shared],consumers:true,
  });
}
