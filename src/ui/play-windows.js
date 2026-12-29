// Shared by the built-in game windows. Keep the map tools, embedded editor
// and external rule packages outside these selectors.
const style = `
:root {
  --play-font:"Noto Sans SC","Microsoft YaHei UI","Microsoft YaHei","PingFang SC",system-ui,sans-serif;
  --play-ink:#1e3435; --play-muted:#536967; --play-line:#d9e5df; --play-paper:#fcfdfb;
  --play-green:#08766b; --play-deep:#075d54; --play-mint:#e5f3ee;
  --play-focus:#107e71; --play-light:#a4e5cf; --play-gold:#f3d995;
  --play-shadow:0 18px 64px #06242345,0 3px 12px #102c2924;
  --play-shade:#081f20a1; --play-blur:blur(4px);
}
:root[data-high-contrast=true] {
  --play-ink:#071e20; --play-muted:#2e4543; --play-line:#73928a;
  --play-green:#00554c; --play-deep:#003d38; --play-mint:#d2ede3;
  --play-focus:#11504a; --play-light:#d5ffef;
}
:root[data-reduce-motion=true], :root[data-simple-shade] { --play-blur:none }
body :is(.cb-header,.rc-book .rb-title,.jr-sheet .jr-top,.rpg-lu-head,dialog.bd-editor header,[data-attack-receipt] header) {
  background:var(--play-paper);
  color:var(--play-ink);
  border-bottom-color:var(--play-line);
  & > :is(h2,h3,strong) { color:var(--play-ink); font-weight:650; line-height:1.35; letter-spacing:.02em }
  & > svg { color:var(--play-green); stroke-width:1.75 }
  & > :is(.cb-tag,.rb-pill,.jr-rule,.ba-tag,.bd-rule),&.rpg-lu-head>small {
    font:600 12px/1.5 var(--play-font); color:var(--play-deep); background:var(--play-mint);
    width:auto; max-width:min(30%,14em); min-width:0; min-height:0;
    white-space:nowrap; text-overflow:ellipsis; overflow:hidden; border-radius:6px; padding:3px 8px;
  }
  & button:is([data-cb-close],[data-rb=close],[data-sheet-action=close],[data-lu-close],[data-bd-cancel],[data-attack=cancel],[data-receipt-close]) {
    border:none; background:none; border-radius:7px; width:34px; height:34px;
    padding:0; flex:none; cursor:pointer; color:var(--play-muted);
    & svg { width:17px; height:17px }
    &:hover:not(:disabled) { background:#fcebe5; color:#963e32 }
  }
}
body :is(.cb-library,.cb-confirm,.rc-book,.jr-sheet,.rpg-lu-backdrop,.bd-editor,[data-attack-receipt]) {
  font-family:var(--play-font); font-variant-numeric:tabular-nums;
  & :is(button,input,select,summary,textarea,[tabindex]):focus-visible {
    outline:2px solid var(--play-focus); outline-offset:-2px;
  }
  & :is(button,summary)[aria-disabled=true],& button:disabled { cursor:not-allowed }
  & :is(input[type=checkbox],input[type=radio]) { accent-color:var(--play-green) }
  & :is(button.cb-solid,button.rb-main,button.bd-accept) {
    background:var(--play-green); color:white; border-color:var(--play-green); border-radius:8px;
    &:not(:disabled):hover { background:var(--play-deep); border-color:var(--play-deep); color:white }
    &:focus-visible { outline-color:#b0f0dd; outline-offset:-4px }
  }
}
body :is(.cb-library,.jr-sheet,.rc-book,.bd-editor,.rpg-lu-modal):focus { outline:none }
body :is(.cb-library,.rc-book,.jr-sheet,.rpg-lu-modal,.bd-editor,.bd-main,.rb-page,.rb-prose,.ba-config,.ba-preview,.ar-body) {
  overscroll-behavior:contain;
}
body :is(.cb-library,.rc-book,.jr-sheet,.rpg-lu-modal,.bd-editor) ::selection { background:#bfebde; color:#133f39 }
@media (max-width:520px) {
  body :is(.cb-header,.rc-book .rb-title,.jr-sheet .jr-top,.rpg-lu-head,dialog.bd-editor header) > :is(.cb-tag,.rb-pill,.jr-rule,.ba-tag,.bd-rule) {
    font-size:11px; padding:2px 5px
  }
}
`;

// Non-modal windows can replace the focused control while rendering a new
// tab or filter. Keep keyboard commands in that same window, never the map.
const windows = '.cb-library,.jr-sheet,.rc-book,.rpg-lu-modal,[data-attack-receipt],.rpg-combat-hud-root.bd-active';
// Arrow keys only switch views. A shortcut slot can spend resources and
// must never be invoked by moving focus along the adjacent tab strip.
const switches = ['data-cb-mode','data-cb-view','data-check-filter','data-hud-tab','data-bd-filter'];

function navigateTabs(event) {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey || event.ctrlKey || event.metaKey ||
      !['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
  const target = event.target;
  const panel = target?.closest?.(windows);
  if (!panel || !target.matches('button')) return;
  const attr = switches.find(key => target.hasAttribute(key));
  const inSheet = panel.classList.contains('jr-sheet') && target.matches('.entity-sheet-tabs .entity-sheet-tab');
  if (!attr && !inSheet) return;
  const selector = inSheet ? '.entity-sheet-tabs .entity-sheet-tab' : `button[${attr}]`;
  const options = () => [...panel.querySelectorAll(selector)].filter(b => !b.disabled && b.getClientRects().length);
  const items = options();
  const index = items.indexOf(target);
  if (index < 0) return;
  event.preventDefault();
  event.stopPropagation();
  const end = items.length - 1;
  const next = {Home:0, End:end, ArrowLeft:index ? index-1 : end, ArrowRight:index === end ? 0 : index+1}[event.key];
  if (next === index) return;
  items[next].click();
  // Switches may synchronously replace the toolbar they live in.
  const button = options()[next];
  button?.focus({preventScroll:true});
  button?.scrollIntoView({block:'nearest', inline:'nearest'});
}

// Full-window backdrop blur can repaint the entire map on every movement frame.
// Probe only while a shaded panel is open. Never change stored display preferences.
const shadedWindows = [
  '.entity-sheet-window:not([data-cb-pair]) > .jr-sheet:not(.is-pinned)',
  '.cb-library:not([hidden],.is-pinned,.is-floating,.is-behind)',
  '.rpg-lu-backdrop', 'dialog.rc-book[open]', 'dialog.bd-editor[open]',
].join(',');

function watchBackdrop(doc, api) {
  const win = doc.defaultView, root = doc.documentElement;
  if (!api?.on || !win?.requestAnimationFrame || !root?.dataset) return;
  let frame = null;
  const misses = new WeakMap();
  function probe() {
    if (frame !== null || doc.hidden || root.dataset.reduceMotion === 'true' || root.dataset.simpleShade) return;
    const queued = win.performance?.now();
    let panel, last, samples = 0, slow = 0;
    function sample(now) {
      frame = null;
      if (doc.hidden || root.dataset.reduceMotion === 'true') return;
      if (last === undefined) {
        panel = doc.querySelector(shadedWindows);
        if (!panel) return;
        if (now - queued > 32 && now - queued <= 250) slow++;
      } else {
        if (now - last > 250) { misses.delete(panel); return; }
        if (now - last > 32) slow++;
        // A short move can stall one or two frames without ever reaching
        // three stalls in the same probe. Count closely spaced bursts for
        // the same open panel only. A smooth burst clears the history.
        if (++samples >= 8 || slow >= 3) {
          const prior = misses.get(panel);
          const count = slow && prior && now - prior.time < 1600 ? slow + prior.count : slow;
          if (count >= 3 && doc.querySelector(shadedWindows) === panel) root.dataset.simpleShade = 'true';
          else if (count) misses.set(panel, { time:now, count });
          else misses.delete(panel);
          return;
        }
      }
      last = now;
      frame = win.requestAnimationFrame(sample);
    }
    frame = win.requestAnimationFrame(sample);
  }
  // A move outside the viewport still updates the visible sheet, but it
  // deliberately has no Token view or visual-move-start. Share the same
  // bounded probe between prediction, visual movement and confirmation.
  const offVisual = api.on('token:visual-move-start', probe);
  const offCommit = api.on('movement:committed', probe);
  return () => {
    offVisual?.();
    offCommit?.();
    if (frame !== null) win.cancelAnimationFrame(frame);
    delete root.dataset.simpleShade;
  };
}

export function installPlayWindows(doc, api) {
  if (!doc?.head || doc.getElementById?.('play-window-style')) return;
  const sheet = doc.createElement('style');
  sheet.id = 'play-window-style';
  sheet.textContent = style;
  doc.head.append(sheet);
  const stopWatching = watchBackdrop(doc, api);
  function retainFocus(event) {
    const panel = event.target?.closest?.(windows);
    if (!panel || event.relatedTarget) return;
    queueMicrotask(() => {
      if (event.target.isConnected || doc.activeElement !== doc.body || !panel.isConnected ||
          panel.hidden || !panel.getClientRects().length || doc.querySelector('dialog:modal')) return;
      panel.tabIndex = -1;
      panel.focus({ preventScroll:true });
    });
  }
  doc.addEventListener('focusout', retainFocus, true);
  doc.defaultView?.addEventListener('keydown', navigateTabs, true);
  return () => {
    doc.removeEventListener('focusout', retainFocus, true);
    doc.defaultView?.removeEventListener('keydown', navigateTabs, true);
    stopWatching?.();
    sheet.remove();
  };
}
