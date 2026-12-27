// Fine contours are vector decoration, independent of the resource art.
const paths = Array.from({ length: 24 }, (_, i) => {
  const y = i * 7 - 46;
  return `M-20 ${y} Q40 ${y - 35} 98 ${y + 3} T208 ${y + 5} T350 ${y + 18}`;
}).join(' ');
const contour = `url("data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="330" height="210"><path d="${paths}" fill="none" stroke="#e5faf3" stroke-width=".8" opacity=".08"/></svg>`
)}")`;

export const attackStyles = `
dialog.bd-editor.ba-dialog {
  width:min(648px,96vw); max-height:calc(100dvh - 24px); overflow:hidden; outline:none;
  &[data-page="custom"] { width:min(900px,96vw) }
  & .ba-shell { display:flex;flex-flow:column;min-height:0 }
  & * { box-sizing:border-box }
  & :is(button,select,input):focus-visible { outline:2px solid #27958c; outline-offset:2px }
  & button { user-select:none }
  & button:active:not(:disabled) { translate:0 1px }
  & :is(svg,.cb-art,.rpg-icon-badge) { flex:none }
  & .cb-art { border-radius:8px;object-fit:cover }
  & h3 { margin:0;font-size:16px;letter-spacing:.02em }
  & small { font-size:12px;color:var(--muted);font-weight:400;line-height:1.5 }
  & .ba-copy { display:grid;flex:1;gap:3px;min-width:0;text-align:left }
  & .ba-copy :is(b,small) { overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0 }
  & .ba-copy b { font-size:15px;font-weight:650;line-height:1.45 }
  & .ba-tag { background:#edf4f1;color:#446765;border-radius:5px;padding:2px 8px;font-size:12px;font-weight:550;line-height:1.4 }
  & header { padding:13px 22px;gap:10px }
  & header button { margin-inline:-6px }
  & .ba-body,.ba-config,.ba-preview,.ba-weapons { scrollbar-width:thin;scrollbar-color:#bed1cd transparent;overscroll-behavior:contain }
  & .ba-body { min-height:0;overflow:auto }
  & .ba-duel { display:grid;grid-template-columns:minmax(0,1fr) minmax(112px,27%) minmax(0,1fr);align-items:center;
    min-height:87px;gap:12px;padding:12px 27px;background:linear-gradient(103deg,#e6f6f1,#faf9f3 52%,#fcf0e8);
    border-bottom:1px solid #edece7 }
  & .ba-source,& button.ba-target { display:flex;align-items:center;min-width:0;gap:13px }
  & button.ba-target { background:none;border-color:transparent;padding:5px;max-width:100% }
  & button.ba-target:hover:not(:disabled) { background:#ffffff99; border-color:#b5cfc9 }
  & .ba-target>svg { color:#7a8887 }
  & .ba-duel .ba-target { flex-direction:row-reverse;margin-right:-6px;max-width:calc(100% + 6px) }
  & .ba-duel .ba-target .ba-copy { text-align:right;flex:0 1 auto }
  & .ba-duel .ba-copy b { font-size:16px }
  & .ba-duel .ba-copy small { font-size:13px }
  & .ba-duel .ba-target.is-foe small { color:#ad5139 }
  & .ba-face { display:grid;place-items:center;flex:none;border-radius:50%;background:#e1efec;
    width:47px;height:47px;box-shadow:0 0 0 2px #fff,0 0 0 3.5px #74a59d;overflow:hidden;color:#1b796f;font-weight:600 }
  & .ba-face.is-foe { box-shadow:0 0 0 2px white,0 0 0 3.5px #c8815e;color:#a6563c;background:#fae6dc }
  & .ba-face img { display:block;width:100%;height:100%;object-fit:cover }
  & .ba-distance { text-align:center;color:#586562;font-size:13px;font-variant-numeric:tabular-nums }
  & .ba-distance div { display:flex;gap:9px;align-items:center;justify-content:center;margin-bottom:4px;color:#876634 }
  & .ba-distance div::before,& .ba-distance div::after { content:"";height:1.5px;flex:1;background:linear-gradient(90deg,#3e928979,#c19c56) }
  & .ba-distance div::after { background:linear-gradient(90deg,#c19c56,#b0633888) }
  & .ba-modes { display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px;padding:23px 24px 24px }
  & .ba-modes>button { display:grid;gap:0;grid-template-columns:minmax(0,1fr);padding:0;background:white;
    border:1px solid #d9e2df;border-radius:12px;overflow:hidden;box-shadow:0 2px 6px #122f310b;
    transition:box-shadow .18s,transform .18s,border-color .18s }
  & .ba-modes>button:hover:not(:disabled) { background:white;color:var(--ink);border-color:#2e9388;
    box-shadow:0 5px 15px #23504f21;transform:translateY(-2px) }
  & .ba-modes>button:disabled { opacity:.64 }
  & .ba-cover { display:flex;align-items:center;gap:12px;padding:17px 18px;color:white;position:relative;
    min-height:90px;background:${contour} center/cover,linear-gradient(112deg,#17746a,#11544f) }
  & .ba-cover>svg { position:absolute;top:13px;right:14px;opacity:.9 }
  & .ba-cover .ba-copy b { font-size:20px;letter-spacing:.04em }
  & .ba-cover .ba-copy small { font-size:13px;color:#ecfcf5ed }
  & .ba-symbol { flex:none;display:grid;place-items:center;border-radius:50%;height:47px;width:47px;color:#ffe0a0;
    background:#ffffff11;box-shadow:0 0 0 1px #f6cf84c7,inset 0 0 0 3px #20493b42 }
  & .ba-modes>button+button .ba-cover { background:${contour} center/cover,linear-gradient(112deg,#36556b,#233c4d) }
  & .ba-modes>button+button .ba-symbol { color:#c0e8fc;box-shadow:0 0 0 1px #b1d7ebe3,inset 0 0 0 3px #2448614f }
  & .ba-modes>button+button .ba-copy small { letter-spacing:-.02em }
  & .ba-summary { min-height:70px;display:flex;align-items:center;gap:12px;padding:13px 16px }
  & .ba-stack { display:flex;align-items:center;padding-left:14px }
  & .ba-stack>* { margin-left:-14px;box-shadow:0 0 0 1.5px white;border-radius:7px }
  & footer { padding:11px 22px;background:#f8faf9;gap:12px }
  & footer .bd-note { display:flex;align-items:center;gap:7px }
  & .ba-back { padding:8px 20px;color:#3e5656;font-weight:550 }
  & footer .bd-accept { padding:10px 21px;min-width:125px }
  & footer .bd-accept:hover:not(:disabled) { color:#fff;background:#08665f;border-color:transparent }
  & .bd-error:not(:empty) { max-height:16dvh;overflow:auto;font-size:13px }
  & .ba-shell[inert] .bd-error { background:#e9f6ef;color:#136a64 }
  & .ba-work { display:grid;grid-template-columns:minmax(0,1.97fr) minmax(255px,1fr);grid-template-rows:minmax(0,1fr);height:min(540px,calc(100dvh - 190px)) }
  & .ba-work:has(.ba-basis) { height:min(415px,calc(100dvh - 190px)) }
  & .ba-default { margin-right:auto }
  & .ba-mobile { display:none }
  & .ba-follow,& .ba-gm-cost>div { display:flex;flex-wrap:wrap;gap:9px;align-items:center;margin-top:11px;font-size:13px }
  & .ba-follow button { padding:5px 9px;color:var(--teal);font-size:13px;overflow-wrap:anywhere }
  & .ba-gm-cost { font-size:12px;color:#466361;padding:9px 10px;border-radius:7px;background:#f2f6f5 }
  & .ba-gm-cost summary,& .ba-gm-cost label { list-style:none;display:flex;gap:6px;align-items:center;cursor:pointer;accent-color:var(--teal) }
  & .ba-gm-cost summary svg:last-child { margin-left:auto }
  & .ba-gm-cost input[type="number"] { width:63px;padding:5px 6px }
  & .ba-movement { display:flex;align-items:center;gap:8px;font-size:13px }
  & .ba-movement input { width:100px }
  & .ba-config,& .ba-preview { padding:19px 23px 20px;overflow:auto;min-height:0 }
  & .ba-line { display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:28px }
  & .ba-line small { display:flex;align-items:center;gap:5px }
  & .ba-line button { padding:4px 3px;font-size:13px;color:var(--teal);font-weight:550 }
  & .ba-weapons { display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px;margin-top:11px;
    padding:4px;margin-inline:-4px;max-height:147px;overflow:auto }
  & .ba-weapons button { display:flex;justify-content:flex-start;gap:9px;position:relative;min-height:63px;
    border-radius:9px;padding:9px 13px 9px 10px;text-align:left }
  & .ba-weapons .ba-copy b { font-size:14px }
  & .ba-weapons button[aria-pressed=true] { border-color:#1a8a7b;background:#edf9f4;color:#0c6159;box-shadow:inset 0 0 0 .5px #168574 }
  & .ba-weapons button[aria-pressed=true]>svg:last-child { position:absolute;top:5px;right:5px;color:#fff;fill:#147e71 }
  & .ba-fields { display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 16px;margin-top:13px }
  & label.ba-select { display:flex;align-items:center;gap:11px;font-size:13px;color:#475d5c;white-space:nowrap }
  & .ba-select select { flex:1;color:var(--ink);font-weight:500;cursor:pointer;height:35px;padding:6px 8px }
  & .ba-reason { display:block;margin-top:8px;color:#9c593c }
  & .ba-rules { border-top:1px solid #e0e9e5;padding-top:14px;margin-top:19px;display:grid;gap:9px;grid-template-columns:minmax(0,1fr) }
  & .ba-rule { width:100%;min-height:62px;padding:9px 14px;display:flex;gap:13px;align-items:center;border-radius:9px;
    border:1px solid #dce5e1;background:white }
  & .ba-rule[aria-checked=true] { border-color:#b9dcd3;background:#f6fcf9 }
  & .ba-rule small { font-size:13px }
  & .ba-rule-name { display:flex;gap:9px;align-items:center }
  & .ba-rule-name .ba-tag { font-size:11px;padding:2px 6px;background:#edf2f2;color:#5d7273 }
  & .ba-rule-name svg { color:#829391 }
  & .ba-rule-icon { display:grid;place-items:center;color:#207e73;background:#e4f3ee;flex:none;
    border-radius:8px;width:36px;height:36px;overflow:hidden }
  & .ba-switch { width:37px;height:21px;border-radius:16px;flex:none;background:#c4cfce;padding:3px;transition:background .2s }
  & .ba-switch::after { content:"";display:block;width:15px;height:15px;background:white;box-shadow:0 1px 3px #132f3040;
    border-radius:50%;transition:transform .2s }
  & .ba-rule[aria-checked=true] .ba-switch { background:#138476 }
  & .ba-rule[aria-checked=true] .ba-switch::after { transform:translateX(16px) }
  & .ba-rule.is-locked { opacity:1;background:#fafbf9;color:#556867 }
  & .ba-rule.is-locked .ba-switch { opacity:.58 }
  & button.ba-more { padding:5px 7px;color:var(--teal);font-size:13px;background:none;border:0 }
  & .ba-critical { display:flex;align-items:center;gap:9px;flex-wrap:wrap;font-size:13px }
  & .ba-critical label { display:flex;gap:6px;align-items:center;accent-color:var(--teal) }
  & .ba-temporary { display:grid;grid-template-columns:minmax(0,1fr);gap:8px;padding:10px 12px;border-radius:9px;background:#f1f6f4 }
  & .ba-adjust-fields,& .ba-payment { display:flex;align-items:end;gap:9px }
  & .ba-temporary label { font-size:12px;color:#45645e;width:22%;min-width:0 }
  & .ba-temporary label:first-child { flex:1 }
  & .ba-temporary :is(input,select) { display:block;width:100%;height:34px;margin-top:4px;padding:5px 8px;font-size:14px;color:var(--ink) }
  & .ba-temporary select { text-overflow:ellipsis }
  & .ba-temporary output { font-size:13px;color:var(--teal);padding:7px 3px;overflow-wrap:anywhere;max-width:38% }
  & .ba-temporary output:empty { display:none }
  & .ba-temporary input:invalid { border-color:#b54535 }
  & .ba-payment-preview { display:grid;gap:5px;margin-top:12px;padding:11px 15px;background:#e4f3ec;color:#16675f;
    border:1px solid #bddfd1;border-radius:10px;font-size:13px;overflow-wrap:anywhere }
  & .ba-payment-preview>div { display:flex;align-items:center;gap:6px;justify-content:space-between }
  & .ba-payment-preview strong { margin-left:auto;font-size:16px }
  & .ba-payment-preview small { color:inherit;font-size:12px }
  & .ba-payment-preview.is-short { background:#fff2ea;color:#9c4329;border-color:#e5bb9c }
  & .ba-preview { background:#f4f8f6;border-left:1px solid #dce6e2;padding-inline:20px }
  & .ba-defender { display:flex;align-items:center;justify-content:space-between;margin:10px -1px 14px -5px;gap:7px }
  & .ba-preview .ba-target { flex:1;gap:10px;min-height:49px;justify-content:flex-start }
  & .ba-preview .ba-face { width:32px;height:32px;box-shadow:0 0 0 1px #fff,0 0 0 2px #aac3bd }
  & .ba-preview .ba-face.is-foe { box-shadow:0 0 0 1px #fff,0 0 0 2px #cb9570 }
  & .ba-preview .ba-copy { flex:0 1 auto;gap:1px }
  & .ba-preview .ba-copy b { font-size:14px }
  & .ba-reach { color:#137968;background:#e1f2eb;white-space:nowrap;display:inline-flex;gap:3px;
    align-items:center;font-weight:550;font-size:12px;border-radius:6px;padding:3px 6px }
  & .ba-hit,& .ba-damage { display:grid;grid-template-columns:minmax(0,1fr);align-items:center;gap:3px;
    padding:14px 17px;border-radius:10px;font-size:13px;margin-top:12px;overflow-wrap:anywhere }
  & .ba-hit { color:#fff;background:${contour} center/cover,linear-gradient(112deg,#146c63,#105048);box-shadow:0 3px 7px #1151491f }
  & .ba-hit>b { color:#def5ed;font-weight:550 }
  & .ba-hit strong,& .ba-damage strong { font:650 27px/1.28 "Segoe UI",system-ui,sans-serif;letter-spacing:.01em }
  & .ba-math,& .ba-order { border-top:1px solid #ffffff38;padding-top:9px;margin-top:7px;color:#ecfffb }
  & .ba-math { display:grid;gap:5px }
  & .ba-math>span { display:flex;gap:10px;justify-content:space-between }
  & .ba-math b { font-size:14px;font-variant-numeric:tabular-nums;line-height:1.42 }
  & .ba-damage { border:1px solid #dce6e1;background:white;gap:4px }
  & .ba-damage strong { color:#ac492e;font-size:24px }
  & .ba-basics { display:flex;flex-wrap:wrap;gap:9px 18px;margin-top:18px;color:#536966;font-size:13px }
  & .ba-basics span { display:flex;align-items:center;gap:5px }
  & .ba-preview:has(.ba-damage + .ba-damage) {
    & .ba-defender { margin-block:5px }
    & .ba-hit,& .ba-damage { gap:2px;padding:9px 13px;margin-top:7px }
    & .ba-hit strong { font-size:23px }
    & .ba-damage strong { font-size:20px }
    & .ba-math,& .ba-order { padding-top:5px;margin-top:4px;gap:1px }
    & .ba-basics { margin-top:10px }
  }
  & .ba-note { display:block;margin-top:12px }
  @media (max-width:860px) {
    & .ba-work { grid-template-columns:minmax(0,1.75fr) minmax(245px,1fr) }
    & .ba-config,& .ba-preview { padding-inline:15px }
    & .ba-weapons { grid-template-columns:repeat(2,minmax(0,1fr)) }
    & .ba-select select { padding-inline:5px }
    & label.ba-select { gap:5px }
    & .ba-rule small { white-space:normal;overflow-wrap:anywhere }
  }
  @media (max-width:700px) {
    & .ba-mobile { display:flex;align-items:center;gap:6px;padding:5px 10px;background:#f2f8f6;
      border-bottom:1px solid #d6e8e1;color:var(--teal);white-space:nowrap }
    & .ba-mobile button { gap:5px;border:none;padding:6px;background:transparent;font-size:13px;font-weight:550 }
    & .ba-mobile button:first-child { flex:0 1 auto }
    & .ba-mobile b { overflow:hidden;text-overflow:ellipsis;min-width:0 }
    & .ba-mobile small { margin-right:auto;color:#3d6861;max-width:29%;overflow:hidden;text-overflow:ellipsis }
    & .ba-mobile button:last-child { flex:none }
    &[data-pane="preview"] .ba-config,&[data-pane="config"] .ba-preview { display:none }
    & .ba-work,& .ba-work:has(.ba-basis) { display:block;max-height:none;min-height:0;height:auto }
    & .ba-config,& .ba-preview { overflow:visible }
    & .ba-preview { border-left:none;border-top:1px solid var(--line) }
    & .ba-weapons { max-height:215px }
    & .ba-preview .ba-line>small { font-size:12px }
    & .ba-fields { gap:9px }
    & .ba-body { scroll-padding:6px }
    & .ba-cover { gap:9px;padding-inline:12px }
    & .ba-cover .ba-copy small { white-space:normal }
    & .ba-summary { padding:10px;gap:9px }
    & .ba-modes { padding:16px;gap:10px }
    & .ba-stack>*:nth-child(3) { display:none }
    & .ba-duel { padding-inline:16px;gap:8px;grid-template-columns:minmax(0,1fr) minmax(55px,18%) minmax(0,1fr) }
    & .ba-face { width:38px;height:38px }
    & .ba-copy b,& .ba-duel .ba-copy b { font-size:14px }
    & .ba-duel .ba-copy small { font-size:12px }
    & .ba-target>svg { display:none }
    & header,& footer { padding:9px 15px }
    & .ba-config { padding-top:12px }
    & .ba-distance { font-size:11px }
    & .ba-source,& button.ba-target { gap:9px }
    & .ba-back { padding:8px 12px }
  }
  @media (max-width:575px) {
    & .ba-modes { grid-template-columns:1fr }
    & .ba-cover { min-height:66px;padding:10px 16px;gap:14px }
    & .ba-cover .ba-copy b { font-size:17px }
    & .ba-symbol { width:39px;height:39px }
    & .ba-summary { min-height:56px;padding:8px 15px }
    & footer { gap:8px }
    & footer .bd-note { font-size:11px;line-height:1.5 }
    & footer .bd-accept { padding-inline:12px;min-width:0 }
    & footer button { white-space:nowrap;flex:none }
    & .ba-rule { padding:8px 10px;gap:9px }
    & .ba-fields { grid-template-columns:1fr }
    & .ba-payment { flex-wrap:wrap;gap:5px }
    & .ba-payment label+label { min-width:74px }
    & .ba-payment output { flex-basis:100%;max-width:none;padding:0 2px }
    & .ba-adjust-fields { gap:4px }
    & label.ba-select { gap:12px }
    & .ba-rule small { font-size:12px }
    & .ba-duel { padding:10px 8px;min-height:75px;gap:4px }
    & .ba-weapons button { padding:8px;gap:7px }
    & .ba-weapons .ba-copy b { font-size:13px }
    & .ba-weapons .ba-copy small { font-size:11px }
    & .ba-weapons button[aria-pressed=true]>svg:last-child { bottom:4px;top:auto;left:4px }
  }
  @media (max-width:455px) {
    & .ba-source,& .ba-duel button.ba-target { flex-direction:column;gap:6px;min-width:0 }
    & .ba-duel .ba-copy,& .ba-duel button.ba-target .ba-copy { text-align:center;max-width:100%;gap:0 }
    & .ba-duel button.ba-target { margin:0 }
    & .ba-duel { grid-template-columns:minmax(0,1fr) minmax(64px,20%) minmax(0,1fr) }
    & .ba-temporary { padding:7px;gap:6px }
    & .ba-temporary input { padding-inline:5px }
    & .ba-line { gap:5px }
    & .ba-line .ba-default { display:none }
    & footer .bd-note svg { display:none }
    & .ba-weapons button .cb-art { width:30px;height:30px }
    & header { gap:7px }
    & header strong { font-size:16px }
  }
  @media (max-height:540px) {
    & header,& footer { padding-block:5px }
    & .ba-work { max-height:calc(100dvh - 154px);min-height:0 }
    & .ba-mobile { padding-block:2px }
    & .ba-duel { min-height:66px;padding-block:6px }
    & .ba-modes { padding-block:10px }
    & .ba-body:has(.ba-work) { display:flex;flex-direction:column }
  }
  @media (max-width:700px) and (max-height:540px) {
    & .ba-work { max-height:none }
    & .ba-weapons { grid-template-columns:repeat(3,minmax(0,1fr));margin-top:5px }
    & .ba-fields { grid-template-columns:repeat(2,minmax(0,1fr));margin-top:5px }
    & .ba-config { padding-top:6px }
  }
  @media (prefers-reduced-motion:reduce) { & * { transition:none!important } }
}
`;
