import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { CARD_FILE_BYTES, cardShape, checkCard, sameData } from '../../src/rule-cards/data.js';
import { checkExpected, publication } from '../../src/rule-cards/revisions.js';
import { assertCardDependencies, cardDependencyIssues, heldConsumers, needsCardDependencies } from '../../src/rule-cards/dependencies.js';
import { directoryRecords, readCardView } from './card-directory.mjs';
import { isLibraryPack } from '../../src/rule-cards/format.js';

const digest = id => createHash('sha256').update(id).digest('hex');
const conflict = 'document_field_conflict';
// Older personal collections are shared by rule ID. Never update or remove
// a pack explicitly pinned to another version through the current world.
const otherVersion = (row, rule) => {
  const version = row?.pack?.compatibility?.rulesetVersion;
  return typeof version === 'string' && version.length > 0 && version !== rule.version;
};
const allowed = (session, write) => session?.role === 'gm' || (!write && session?.role === 'player');
function requireAccess(session, write) {
  checkCard(allowed(session, write), '需要有效的游戏身份，只有 GM 可以管理卡包', 'rule_card_forbidden');
}

// One atomic rename per confirmation, even when the selection spans several
// packs. Retain the previous files on the first write from an earlier build.
const queues = new Map();
export class RuleCardStore {
  constructor({ root, packages, builtin, references }) {
    this.root = root;
    this.packages = packages;
    this.builtin = builtin;
    this.references = references;
  }

  directory(ruleset) { return join(this.root,digest(ruleset.id)); }
  async attached(ruleset) { return this.packages?.cardPacks?.(ruleset) || []; }
  async builtinRecords(ruleset,directory) {
    const index = directory && await this.builtin?.directory?.(ruleset);
    if (index) return [...index];
    return (await this.builtin?.(ruleset) || []).map(pack=>({source:'builtin',visibility:'players',pack}));
  }

  async saved(folder) {
    const raw = await readFile(join(folder,'index.json'),'utf8').catch(err => {
      if (err.code !== 'ENOENT') throw err;
    });
    if (raw !== undefined) {
      const value = JSON.parse(raw);
      checkCard(value.version === 1 && Array.isArray(value.files),'规则卡合集目录无效');
      return value.files;
    }
    const files = [];
    const entries = await readdir(folder,{withFileTypes:true}).catch(err => {
      if (err.code === 'ENOENT') return [];
      throw err;
    });
    for (const entry of entries) {
      if (!entry.isFile() || !/^[a-f0-9]{64}\.json$/.test(entry.name)) continue;
      const row = JSON.parse(await readFile(join(folder,entry.name),'utf8'));
      checkCard(entry.name === digest(row.pack.packId) + '.json','卡包与索引不匹配');
      files.push(row);
    }
    return files;
  }

  // A pinned personal collection can outlive the last world for that version.
  async rulesetReferences({id,version}) {
    const rows = await this.saved(this.directory({id}));
    return rows.filter(row => row.pack.compatibility?.rulesetVersion === version)
      .map(({pack}) => ({id,version,name:'合集扩展 ' + pack.packId + '@' + pack.revision}));
  }

  async protectReferences(ruleset,snapshot,files) {
    const lost = new Map();
    for (const old of snapshot) {
      const {pack,visibility} = old;
      const next = files.get(pack.packId);
      if (!next || pack.revision !== next.pack.revision ||
          visibility === 'players' && next.visibility !== 'players' ||
          !pack.compatibility?.rulesetVersion && next.pack.compatibility?.rulesetVersion) {
        lost.set(pack.packId,old);
      }
    }
    if (!lost.size) return;
    const check = ({packId,revision},version,label,publicOnly) => {
      const old = lost.get(packId);
      if (old?.pack.revision !== revision || version && otherVersion(old,{version})) return;
      const next = files.get(packId);
      if (next?.pack.revision === revision && !otherVersion(next,{version}) &&
          (!publicOnly || next.visibility === 'players')) return;
      checkCard(false,label + ' 仍依赖扩展 ' + packId + '@' + revision,conflict);
    };
    // Legacy unpinned providers can be shared with another version of this rule.
    for (const row of files.values()) {
      const required = row.pack.compatibility?.extensions;
      if (required === undefined) continue;
      checkCard(Array.isArray(required),'无法核对合集依赖 ' + row.pack.packId,conflict);
      for (const dep of required) {
        check(dep,row.pack.compatibility.rulesetVersion,'合集扩展 ' + row.pack.packId,row.visibility === 'players');
      }
    }
    if (this.references && [...lost.values()].some(row => row.visibility === 'players')) {
      for (const ref of await this.references(ruleset.id)) check(ref,ref.rulesetVersion,ref.label,true);
    }
  }

  // Run after the entire transaction, before its WAL write. A removal can
  // invalidate even an untouched actor. Other patches need only their upserts.
  async validateWorld(ruleset,world,patch) {
    // Older room snapshots only have entitySystem, with no rule-card fields.
    if (!world) return;
    const full = !patch || patch.ruleCardPacks !== undefined;
    const shared = (world.ruleCardPacks || []).map(pack => ({pack,visibility:'players'}));
    const affected = full ? world : {
      actors:patch.actors?.upsert,
      scenes:[...(patch.scenes?.upsert || []), ...(patch.scenes?.tokens || []).map(row=>({id:row.sceneId,tokens:row.upsert}))],
    };
    const consumers = heldConsumers(affected);
    if (!consumers.length && !(full && shared.some(row=>needsCardDependencies(row.pack)))) return;
    const local = new Map(shared.map(({pack})=>[pack.packId,pack.revision]));
    const external = [...consumers,...shared].some(row=>row.pack.compatibility?.extensions?.some(
      dep=>local.get(dep.packId) !== dep.revision));
    const providers = external ? (await this.list(ruleset,{role:'player'},{directory:true})).records : [];
    assertCardDependencies({ruleset,records:shared,providers});
    assertCardDependencies({ruleset,records:consumers,providers:[...providers,...shared],consumers:true});
  }

  async list(ruleset, session, {directory = false} = {}) {
    requireAccess(session,false);
    const library = ruleset.actor?.cardLibrary;
    checkCard(library, '当前规则未启用通用规则卡');
    const records = await this.builtinRecords(ruleset,directory);
    for (const pack of await this.attached(ruleset)) records.push({source:'ruleset', visibility:'players', pack});
    const warnings = [];
    const files = await this.saved(this.directory(ruleset)).catch(() => {
      if (session.role === 'gm') warnings.push('合集目录读取失败，请从备份核对，未覆盖原文件');
      return [];
    });
    for (const saved of files) {
      if (otherVersion(saved, ruleset)) continue;
      if (session.role !== 'gm' && saved?.visibility !== 'players') continue;
      try {
        const pack = library.collection(saved.pack);
        checkCard(isLibraryPack(pack) && ['players','gm'].includes(saved.visibility),'卡包或可见范围无效');
        records.push({source:'compendium',visibility:saved.visibility,pack});
      } catch (error) {
        if (session.role === 'gm') warnings.push('已隔离无法载入的卡包 · ' + error.message);
      }
    }
    const issues = cardDependencyIssues({ruleset,records});
    if (session.role === 'gm') warnings.push(...issues.values());
    return { ruleset:ruleset.id, rulesetVersion:ruleset.version, records:records.filter(r=>!issues.has(r)), warnings };
  }

  install(ruleset, input, session, authorize = () => session) {
    const folder = this.directory(ruleset);
    const run = async () => {
      requireAccess(session,true);
      requireAccess(authorize(),true);
      const requests = input?.changes === undefined ? [input] : input.changes;
      if (input?.changes !== undefined) cardShape(input,['changes'],[],'批量安装');
      checkCard(Array.isArray(requests) && requests.length > 0 && requests.length <= 64,'请选择 1 到 64 个卡包');
      const library = ruleset.actor?.cardLibrary;
      checkCard(library,'当前规则未启用通用规则卡');
      const bundled = await this.attached(ruleset);
      const snapshot = await this.saved(folder);
      const files = new Map(snapshot.map(row => [row.pack.packId,row]));
      checkCard(files.size === snapshot.length,'合集目录存在重名编号');
      let imported = 0, skipped = 0, removed = 0;
      const seen = new Set();
      for (const request of requests) {
        const id = request?.pack?.packId || request?.remove;
        checkCard(!seen.has(id),'重复的卡包编号',conflict);
        seen.add(id);
        const stored = files.get(id);
        let current = stored;
        if (stored && request.expected?.stamp !== undefined) {
          const [row] = directoryRecords(ruleset,[{source:'compendium',visibility:stored.visibility,pack:library.collection(stored.pack)}]);
          current = {...stored,stamp:row.stamp};
        }
        checkCard(!otherVersion(current, ruleset), '该编号已用于其他规则版本，请另存为新包', conflict);
        if (request?.remove !== undefined) {
          cardShape(request,['remove','expected'],[],'移除卡包');
          checkExpected(current,request.expected);
          files.delete(id);
          removed += current.pack.cards.length;
          continue;
        }
        checkCard(!bundled.some(p => p.packId === id),'编号由规则提供，请另存为新包',conflict);
        const {changed,pack,visibility,status,retained} = publication(library,current,request,'compendium');
        if (changed) {
          if (status === 'extend') {
            imported += pack.cards.length - current.pack.cards.length;
            skipped += current.pack.cards.length - retained;
          } else imported += pack.cards.length;
          files.set(id,{pack,visibility});
        } else skipped += pack.cards.length - retained;
      }
      const result = {changed:!sameData(snapshot,[...files.values()]),imported,skipped,removed,...(seen.size === 1 && {packId:[...seen][0]})};
      if (!result.changed) return result;
      // A malformed file cannot satisfy a new dependency just by claiming
      // the right id. Keep isolated entries intact for recovery.
      const records = [];
      for (const row of files.values()) {
        if (otherVersion(row,ruleset)) continue;
        if (!seen.has(row.pack.packId)) {
          try {
            if (!['gm','players'].includes(row.visibility) || !isLibraryPack(library.collection(row.pack))) continue;
          } catch { continue; }
        }
        records.push(row);
      }
      const providers = bundled.map(pack=>({pack,visibility:'players'}));
      if (records.some(r=>r.pack.compatibility?.extensions?.some(dep=>dep.packId.startsWith('builtin.')))) {
        providers.push(...await this.builtinRecords(ruleset,true));
      }
      const issues = cardDependencyIssues({ruleset,records,providers});
      for (const [record,message] of issues) {
        if (seen.has(record.pack.packId)) checkCard(false,message,conflict);
      }
      // Includes unmodified dependents, even in other versions or backups.
      await this.protectReferences(ruleset,snapshot,files);
      await mkdir(folder,{recursive:true});
      const staging = join(folder,'.' + randomUUID() + '.tmp');
      try {
        await writeFile(staging,JSON.stringify({version:1,files:[...files.values()]}),{flag:'wx',flush:true});
        checkCard(sameData(snapshot,await this.saved(folder)),'合集已变化，请刷新后重试',conflict);
        requireAccess(authorize(),true);
        await rename(staging,join(folder,'index.json'));
      } finally { await rm(staging,{force:true}); }
      return result;
    };
    const result = (queues.get(folder) || Promise.resolve()).then(run,run);
    queues.set(folder,result);
    const finish = () => { if (queues.get(folder) === result) queues.delete(folder); };
    result.then(finish,finish);
    return result;
  }
}

export function createRuleCardEndpoint({ getRuleset, authenticate, readBody, transaction = run => run(), ...context }) {
  const store = context.store ?? new RuleCardStore(context);
  return async function handle(req,res,sendJson) {
    if (String(req.url || '').split('?')[0] !== '/api/compendiums/cards') return false;
    const write = req.method === 'POST';
    if (!write && req.method !== 'GET') {
      sendJson(res,405,{error:'method_not_allowed'});
      return true;
    }
    try {
      const ruleset = getRuleset();
      const authorize = () => ruleset && ruleset === getRuleset() && authenticate(req);
      const session = {role:authorize()?.role};
      requireAccess(session,write);
      // Read slow uploads outside the world's mutation queue. Serialize the
      // reference scan and rename with actor approvals and world transactions.
      const input = write && JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(
        await readBody(req,8 * CARD_FILE_BYTES + 8192)));
      const closed = () => req.aborted || res.destroyed;
      const data = write
        ? await transaction(() => store.install(ruleset,input,session,authorize))
        : await readCardView(store,ruleset,session,new URL(req.url,'http://localhost').searchParams,closed);
      if (closed()) return true;
      const checkSession = () => {
        const active = authorize();
        requireAccess(active,write);
        checkCard(active.role === session.role,'身份已发生变化','rule_card_forbidden');
      };
      checkSession();
      res.setHeader?.('Cache-Control','private, no-store');
      await sendJson(res,200,{ok:true,...data},checkSession);
    } catch (err) {
      const code = err.code || 'invalid_rule_card';
      const status = code === 'rule_card_forbidden' ? 403 : code === conflict ? 409 : code === 'request_too_large' ? 413 : 400;
      sendJson(res,status,{error:code,message:err.syscall ? '规则卡文件读写失败' : err.message});
    }
    return true;
  };
}
