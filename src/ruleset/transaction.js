import { applyWorldOperations, createWorldOperationPatch, applyWorldOperationPatch } from '../world/operations.js';
import { bindWorldRules } from './context.js';

// Local GM/offline draft API. A receipt is a one-use host object, never a network
// payload or saved inverse. Hosted writes still go through the normal operation queue.
const history = new WeakMap();

export function runRuleTransaction(state, {
  phase = 'preview', ruleset, source, revision, expectedRevision = revision,
  operations = [], receipt, now,
} = {}) {
  const reject = blocked => ({ phase, ok: false, changed: false, blocked, revision, state, results: [] });
  if (!['gm', 'offline'].includes(source?.role)) return reject('permission_denied');
  if (!Number.isSafeInteger(revision) || revision < 0 || revision !== expectedRevision) return reject('revision_conflict');
  const world = state?.preferences?.worldV2;
  try {
    const scope = bindWorldRules(world, ruleset);
    const owner = JSON.stringify([source.role, source.userId, source.id, scope.worldId, world.activeSceneId]);
    if (phase === 'undo') {
      const entry = history.get(receipt);
      if (!entry || entry.owner !== owner || entry.ruleset !== ruleset || operations.length) return reject('invalid_rule_receipt');
      if (entry.revision !== revision) return reject('revision_conflict');
      const restored = applyWorldOperationPatch(state, entry.inverse);
      // Refuse a stale in-place edit even when the host forgot to advance its revision.
      if (JSON.stringify(createWorldOperationPatch(restored, state)) !== entry.forward) return reject('revision_conflict');
      history.delete(receipt);
      return { phase, ok: true, changed: true, blocked: null, revision: revision + 1, state: restored, results: entry.results };
    }
    if (!['validate', 'preview', 'execute'].includes(phase) || !Array.isArray(operations) ||
      operations.some(op => op?.type !== 'actor.runtime.perform')) return reject('invalid_rule_operation');
    // Re-evaluate the ordered operations. Never commit a preview supplied by a caller.
    const applied = applyWorldOperations(state, operations, { ruleset, source, now });
    const changed = phase === 'execute';
    const result = {
      phase, ok: true, changed, blocked: null, revision: changed ? revision + 1 : revision,
      state: changed ? applied.state : state, results: applied.results,
    };
    if (phase === 'preview') result.preview = applied.state;
    if (changed) {
      result.receipt = Object.freeze({});
      history.set(result.receipt, {
        owner, revision: result.revision, ruleset, results: structuredClone(applied.results),
        inverse: createWorldOperationPatch(applied.state, state),
        forward: JSON.stringify(createWorldOperationPatch(state, applied.state)),
      });
    }
    return result;
  } catch (error) {
    return { ...reject(error.code || 'rule_operation_failed'), message: error.message };
  }
}
