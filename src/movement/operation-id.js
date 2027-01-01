// A wire id includes its first world revision. It must survive queueing, loss
// of the ACK and reconnect unchanged; never infer it from the retry snapshot.
const moves = new Set(['token.move', 'token.movePath', 'token.reposition',
  'token.slabDrop', 'token.undoMove', 'window.traverse']);

export function movementKind(values, documents = false) {
  const type = entry => documents ? entry?.intent : entry?.type;
  if (!values.some(entry => moves.has(type(entry)))) return null;
  const first = values[0];
  // Journey validation independently checks the immutable origin, sequence,
  // signature and owner. Do not classify mixed batches as a journey.
  if (values.length === 1 && type(first) === 'token.movePath'
      && (documents ? first.data : first.payload)?.journey) return 'journey';
  return 'ordinary';
}

export function movementRevision(id) {
  const match = /^mv1\.(0|[1-9]\d*)\.[A-Za-z0-9][A-Za-z0-9._:-]*$/.exec(id);
  return match && id.length <= 160 && Number.isSafeInteger(+match[1]) ? +match[1] : null;
}

export function bindMovementId(revision, nonce) {
  const id = 'mv1.' + revision + '.' + nonce;
  if (movementRevision(id) !== revision) throw new TypeError('Invalid movement id or initial revision');
  return id;
}

export function checkMovementBinding(kind, id, base) {
  if (kind !== 'ordinary') return id.startsWith('mv1.')
    ? { code: 'operation_id_conflict', message: '普通移动号不能用于其他操作' } : null;
  const revision = movementRevision(id);
  if (revision === null) return { code: 'movement_revision_required',
    message: '旧移动指令缺少首次提交版本，请升级客户端后重新预览并提交。' };
  if (revision !== base) return { code: 'movement_revision_mismatch',
    message: '移动号与首次提交版本不符，请重新预览并提交新指令。' };
  return null;
}
