// Only a live library window can resolve a library row. Never interpret
// arbitrary DataTransfer contents as an item, an actor operation or a grant.
const targets=new WeakMap();

export function bindShortcutDrop(root,handler,owner) {
  targets.set(root,{handler,owner});
  return ()=>targets.delete(root);
}

// A redraw may expose a different actor's identical-looking slot mid-drag.
export function shortcutOwner(doc) {
  const deck=targets.get(doc.querySelector('[data-combat-hud]'));
  return deck?.owner?.() ?? null;
}

export function shortcutTarget(element,owner) {
  const button=element?.closest?.('[data-bd-custom]');
  const handler=button && targets.get(button.closest('[data-combat-hud]'))?.handler;
  if (!handler) return null;
  return (row,commit=false)=>handler(row,Number(button.dataset.bdCustom),commit,owner);
}
