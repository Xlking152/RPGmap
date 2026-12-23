const BLOCKED_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

function isEditableElement(node) {
  if (!node || typeof node !== 'object') return false;
  const tag = String(node.tagName || '').toUpperCase();
  if (BLOCKED_TAGS.has(tag)) return true;
  if (node.isContentEditable === true) return true;
  const ce = node.getAttribute?.('contenteditable');
  if (ce === '' || ce === 'true' || ce === 'plaintext-only') return true;
  if (node.closest?.('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[data-keyboard-trap],dialog,[role="dialog"],[role="textbox"],.entity-sheet,.ui-command-menu[open]')) {
    return true;
  }
  return false;
}

/**
 * Returns true when global HUD / map keyboard shortcuts should be suppressed
 * (e.g. while typing in inputs, contenteditable regions, keyboard traps, or
 * pressing Ctrl/Meta/Alt modified combos).
 */
export function isKeyboardShortcutBlocked(event, documentNode = globalThis.document) {
  if (event?.defaultPrevented || event?.isComposing) return true;
  if (event && (event.ctrlKey || event.metaKey || event.altKey)) return true;
  if (isEditableElement(event?.target)) return true;
  if (isEditableElement(documentNode?.activeElement)) return true;
  return false;
}
