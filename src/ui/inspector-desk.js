import { renderUiIcon } from './icons.js';

const sizes = ['compact', 'half', 'full'];

export function updateMoveAction(node, moving) {
  if (!node) return;
  node.dataset.deskMove = String(moving);
  node.title = moving ? '取消移动' : '移动';
  node.setAttribute('aria-label', node.title);
  node.innerHTML = `${renderUiIcon(moving ? 'x' : 'move')}<span class="ui-command-label">${moving ? '取消' : '移动'}</span>`;
}

export function installInspectorDesk(api, { shell, sidebar, documentNode, toggle }) {
  const close = sidebar.querySelector('.ui-sheet-handle');
  const stack = sidebar.querySelector('.panel-stack');
  const mobile = documentNode.defaultView.matchMedia('(max-width: 760px)');
  const controls = documentNode.createElement('div');
  controls.className = 'desk-controls';
  sidebar.prepend(controls);
  let index = -1;
  let target;

  function stepButton(step, label, delta) {
    const node = documentNode.createElement('button');
    node.type = 'button';
    node.title = label;
    node.setAttribute('aria-label', label);
    node.setAttribute('aria-controls', sidebar.id);
    node.dataset.deskStep = step;
    node.innerHTML = renderUiIcon('chevron-down');
    node.addEventListener('click', () => resize(index + delta));
    controls.append(node);
    return node;
  }
  const up = stepButton('up', '展开一档', 1);
  const down = stepButton('down', '缩小一档', -1);
  close.innerHTML = renderUiIcon('x');
  controls.append(close);

  function resize(next) {
    if (index === next || !sizes[next]) return;
    index = next;
    sidebar.dataset.deskSize = sizes[index];
    // Keep keyboard focus on the originating control even at a limit.
    up.setAttribute('aria-disabled', String(index === 2));
    down.setAttribute('aria-disabled', String(index === 0));
    if (!index) stack.scrollTop = 0;
    if (mobile.matches) api.map.invalidateSize?.({ animate: false });
  }
  function activate(panel) {
    const current = panel === 'current';
    const key = current ? `current:${api.selection.getPrimaryTokenId?.()}` : panel;
    if (target === key) return;
    target = key;
    stack.scrollTop = 0;
    resize(current ? 0 : 1);
  }
  function escape(event) {
    if (event.key !== 'Escape' || event.defaultPrevented || !mobile.matches ||
      shell.classList.contains('is-inspector-collapsed') || api.getTool?.() === 'token-move' ||
      event.target.closest?.('input,select,textarea,[contenteditable],dialog,[role="dialog"]')) return;
    if (!sidebar.contains(event.target) && event.target !== documentNode.body && event.target !== toggle) return;
    event.preventDefault();
    if (!index) close.click();
    else { resize(index - 1); up.focus({ preventScroll: true }); }
  }
  activate(sidebar.querySelector('.panel.active')?.dataset.panel || 'current');
  documentNode.addEventListener('keydown', escape);
  const off = [
    api.on('ui:panel-change', e => activate(e.detail.panel)),
    api.on('tool:change', e => {
      const moving = e.detail.tool === 'token-move';
      updateMoveAction(sidebar.querySelector('[data-desk-move]'), moving);
      if (moving && mobile.matches) { resize(0); stack.scrollTop = 0; }
    }),
    api.on('app:destroy', () => {
      documentNode.removeEventListener('keydown', escape);
      off.forEach(dispose => dispose?.());
    }),
  ];
}
