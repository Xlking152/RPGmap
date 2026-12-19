export const ACTOR_PERMISSION_LEVELS = Object.freeze({
  NONE: 'none', LIMITED: 'limited', OBSERVER: 'observer', OWNER: 'owner', GM: 'gm',
});

const LEVELS = new Set(Object.values(ACTOR_PERMISSION_LEVELS));

export function normalizeSheetPermissionLevel(value) {
  const level = String(value || '').toLowerCase();
  return LEVELS.has(level) ? level : ACTOR_PERMISSION_LEVELS.NONE;
}

export function createSheetContext({
  permissionLevel = 'none', mode = 'play', target = 'template',
  canRuntimeEdit = false, canTokenEdit = false,
  sheetEditMode = 'direct',
} = {}) {
  const level = normalizeSheetPermissionLevel(permissionLevel);
  const isGm = level === ACTOR_PERMISSION_LEVELS.GM;
  const owner = level === ACTOR_PERMISSION_LEVELS.OWNER || isGm;
  const canEditStructure = owner && (target === 'template' || canRuntimeEdit === true);
  const interactionMode = mode === 'edit' && canEditStructure ? 'edit' : 'play';
  const requiresApproval = !isGm && owner && sheetEditMode === 'approval';
  return Object.freeze({
    level, isGm, mode: interactionMode, target,
    visible: level !== ACTOR_PERMISSION_LEVELS.NONE,
    limited: level === ACTOR_PERMISSION_LEVELS.LIMITED,
    observable: [ACTOR_PERMISSION_LEVELS.OBSERVER, ACTOR_PERMISSION_LEVELS.OWNER, ACTOR_PERMISSION_LEVELS.GM].includes(level),
    owner,
    editable: canEditStructure && interactionMode === 'edit',
    runtimeInteractive: owner && canRuntimeEdit === true,
    tokenEditable: canTokenEdit === true,
    canToggleMode: canEditStructure,
    sheetEditMode: sheetEditMode === 'approval' ? 'approval' : 'direct',
    requiresApproval,
  });
}
