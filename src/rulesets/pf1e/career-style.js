export const careerStyle=`
body .rpg-lu-backdrop {
  --ci-g:var(--play-green,#08776a); --ci-ink:var(--play-ink,#203737); --ci-dim:var(--play-muted,#5a726d); --ci-br:var(--play-line,#d8e5df); --ci-pale:var(--play-mint,#e8f4ef);
  --ui-accent:var(--ci-g); --ui-line:var(--ci-br); --ui-surface:#fff; --ui-ink:var(--ci-ink);
  padding:clamp(6px,2vw,24px); z-index:7400; backdrop-filter:var(--play-blur,blur(4px)); background:var(--play-shade,#0c292d70);
  font-size:14px; line-height:1.45; box-sizing:border-box;
  * { box-sizing:border-box; letter-spacing:0; scrollbar-width:thin; scrollbar-color:#c2d5cc transparent }
  h3,h4,p { margin:0 }
  h3 { font-size:18px; font-weight:650 }
  h4 { font-size:16px }
  p { line-height:1.7; color:var(--ci-dim) }
  button,input,select { color:inherit; font:inherit; accent-color:var(--ci-g) }
  button { display:flex; justify-content:center; align-items:center; gap:8px; border:0; cursor:pointer; padding:0; background:none; margin:0 }
  button:disabled { opacity:.44; cursor:default }
  svg,img { flex:none }
  :is(button,input,select):focus-visible { outline:2px solid #53b6a8; outline-offset:-2px }
  .rpg-lu-modal { width:min(1284px,100%); height:min(842px,100%); max-height:100%; border-radius:16px; border:1px solid var(--ci-br); box-shadow:var(--play-shadow,0 16px 62px #061c2440) }
  .rpg-lu-head,.rpg-lu-foot { padding:0 25px; background:#fcfefc; min-height:62px; gap:12px; flex:none; justify-content:start }
  .rpg-lu-head h3 { font-size:19px; white-space:nowrap }
  .rpg-lu-head>svg { color:var(--ci-g) }
  .rpg-lu-head b { font-weight:600; font-size:15px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:28% }
  .rpg-lu-head .entity-avatar,.rpg-lu-head .entity-avatar img { width:34px; height:34px; object-fit:cover; border-radius:50% }
  .rpg-lu-head small,.ci-flag { display:inline-flex; align-items:center; background:#eff4f1; border-radius:5px; color:var(--ci-dim); padding:4px 8px; font-size:12px; white-space:nowrap; line-height:17px }
  .ci-level { color:var(--ci-dim); white-space:nowrap; padding-right:17px; border-right:1px solid var(--ci-br) }
  .ci-gap { flex:1 }
  .ci-close { height:33px; width:33px; color:var(--ci-dim); border-radius:6px }
  .ci-close:hover { background:#fee9e5; color:#a34130 }
  .rpg-lu-steps { padding:0 20px; min-height:74px; justify-content:center; align-items:center; flex-wrap:nowrap; background:#f6f9f6; overflow:auto; gap:0 }
  .rpg-lu-step { display:flex; align-items:center; gap:10px; padding:0; background:none; color:var(--ci-dim); font-size:15px; font-weight:500 }
  .rpg-lu-step:not(:first-child)::before { content:""; width:clamp(14px,9vw,118px); height:1px; background:#cdded5; margin:0 7px 0 17px }
  .rpg-lu-step b { display:grid; place-items:center; width:28px; height:28px; border-radius:50%; background:#e3eae6; font-weight:550 }
  .rpg-lu-step.is-active,.rpg-lu-step.done { color:var(--ci-g); font-weight:650 }
  .rpg-lu-step:is(.is-active,.done) b { background:var(--ci-g); color:white }
  .rpg-lu-foot { min-height:77px; padding-inline:30px }
  .rpg-lu-btn { border-radius:7px; padding:7px 12px; background:white; border:1px solid #ceddd7; color:#30514a }
  .rpg-lu-foot .rpg-lu-btn { font-size:16px; height:44px; padding-inline:20px; font-weight:550; white-space:nowrap }
  .rpg-lu-btn:hover:not(:disabled) { background:var(--ci-pale); color:var(--ci-g) }
  .rpg-lu-btn.primary { background:var(--ci-g); border-color:var(--ci-g); color:white }
  .rpg-lu-btn.primary:not(:disabled):hover { background:#005d54; color:white }
  .ci-show { color:var(--ci-dim) }
  .ci-show:hover,.ci-show[aria-pressed=true] { color:var(--ci-g) }
  .rpg-lu-body { min-height:0; gap:16px; padding:24px 32px; overscroll-behavior:contain }
  .rpg-lu-body>* { flex:none }
  .rpg-lu-body>.rpg-lu-choice-box { padding:18px; border-radius:9px; background:#f6faf7; border:1px solid var(--ci-br); display:grid; gap:12px }
  .rpg-lu-section-title { font-size:16px; font-weight:650; color:var(--ci-ink) }
  .rpg-lu-card { background:white; border:1px solid var(--ci-br); justify-content:start; padding:9px; border-radius:8px; min-width:0 }
  .rpg-lu-card.is-selected { background:var(--ci-pale); border-color:#3aa190 }
  .rpg-lu-grid { grid-template-columns:repeat(auto-fill,minmax(min(229px,100%),1fr)); gap:8px }
  .rpg-lu-options { max-height:min(310px,42dvh) }
  .rpg-lu-row label { min-height:33px }
  .rpg-lu-row>span { display:inline-flex; align-items:center; flex-wrap:wrap; gap:5px }
  .rpg-lu-row .rpg-lu-btn { padding:4px 8px }
  .rpg-lu-row img,.rpg-lu-card img { border-radius:5px }
  .ci-rank { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:6px; padding:8px; background:white; border:1px solid var(--ci-br); border-radius:7px }
  .ci-rank>span { flex-wrap:nowrap }
  .ci-skill img { flex:none }
  .ci-skill span { display:grid; gap:3px; min-width:0; overflow-wrap:anywhere; line-height:1.35 }
  .ci-skill small { color:var(--ci-dim); font-size:12px }
  .ci-rank button { width:29px; height:30px }
  .rpg-lu-diff-table { font-size:15px; background:#fff; font-variant-numeric:tabular-nums }
  .ci-item { display:inline-flex; align-items:center; gap:7px; min-height:24px; overflow-wrap:anywhere; vertical-align:middle }
  .ci-item img { border-radius:5px; flex:none }
  .ci-review>div:nth-child(2) { display:flex; flex-wrap:wrap; align-items:center; gap:12px 22px }
  .ci-review .ci-item { color:var(--ci-g); font-weight:600 }
  .rpg-lu-diff-table :is(th,td) { padding:11px 14px; border-color:var(--ci-br); text-align:left }
  .rpg-lu-diff-table th { background:#eff5f1; color:#425f57 }
  .rpg-lu-diff-pos { color:var(--ci-g) }
  .rpg-lu-body.ci-index { padding:0; gap:0 }
  .ci-frame { display:grid; grid-template-columns:19.4% 27.5% minmax(0,1fr); min-height:0; flex:1 }
  .ci-frame>section,.ci-paths { overflow:auto; min-width:0; overscroll-behavior:contain }
  .ci-paths { padding:25px 20px 9px; background:#f5f9f6; border-right:1px solid var(--ci-br); display:flex; flex-direction:column; align-items:stretch; gap:2px }
  .ci-paths h3,.ci-paths p { padding-left:10px }
  .ci-paths p { margin-bottom:16px }
  .ci-paths>* { flex:none }
  .ci-branch { justify-content:start; padding:11px 12px; border-radius:7px; font-size:15px; color:#36534c; gap:13px; text-align:left; font-weight:500 }
  .ci-branch b { flex:1; font-weight:550 }
  .ci-branch:hover,.ci-path button:hover { color:var(--ci-g); background:#e5f1ec }
  .ci-branch.on { background:#d9ede5; color:#006c62 }
  .ci-path { margin:0 0 10px 27px; padding-left:22px; border-left:1px solid #b4d1c6; display:grid; gap:2px }
  .ci-path :is(select,button) { position:relative; background:none; border:none; font-size:15px; color:var(--ci-dim); justify-content:start; text-align:left; padding:6px 3px; min-height:37px; width:100%; overflow-wrap:anywhere; cursor:pointer }
  .ci-path button:before { content:""; position:absolute; top:50%; left:-23px; width:16px; height:1px; background:#b4d1c6 }
  .ci-path button.on { color:var(--ci-g); font-weight:650 }
  .ci-prediction { display:grid; gap:7px; margin-top:auto; background:white; border-radius:10px; padding:16px 18px; border:1px solid var(--ci-br); overflow-wrap:anywhere; font-size:15px }
  .ci-prediction span { color:var(--ci-dim); font-size:14px }
  .ci-prediction strong { color:var(--ci-g); font-weight:550 }
  .ci-middle { display:flex; flex-direction:column; padding:25px 24px 15px; border-right:1px solid var(--ci-br); gap:12px }
  .ci-middle>* { flex:none }
  .ci-list-head,.ci-pages,.ci-find,.ci-filters,.ci-buttons,.ci-banner,.ci-entry,.ci-note { display:flex; align-items:center; gap:10px }
  .ci-list-head { justify-content:space-between; color:var(--ci-dim) }
  .ci-list-head h3 { color:var(--ci-ink) }
  .ci-find { border:1px solid #ceded6; border-radius:8px; color:var(--ci-dim); padding:0 10px; height:39px; background:white }
  .ci-find input { padding:0; border:0; background:none; flex:1; min-width:0; color:var(--ci-ink); outline:0 }
  .ci-find:focus-within { border-color:#5fad9e }
  .ci-find kbd { padding:1px 5px; border:1px solid var(--ci-br); border-radius:4px; background:#f7faf8; font-size:12px }
  .ci-filters { gap:5px }
  .ci-filters button { padding:5px 11px; border-radius:6px; color:var(--ci-dim); line-height:20px; white-space:nowrap }
  .ci-filters button[aria-pressed=true],.ci-filters button:hover { background:#e4f2ed; color:var(--ci-g); font-weight:550 }
  .ci-middle .ci-results { flex:1; min-height:85px; overflow:auto }
  .ci-entry { min-height:51px; padding:0 9px; border-bottom:1px solid #e4ede7 }
  .ci-entry>button { flex:1; text-align:left; align-self:stretch; justify-content:start; gap:10px; padding:6px 0 }
  .ci-entry>button b { flex:1; font-weight:500; font-size:15px; overflow-wrap:anywhere }
  .ci-entry svg { color:#7f9990 }
  .ci-entry:hover,.ci-entry.on { background:var(--ci-pale); color:var(--ci-g); border-radius:7px }
  .ci-entry.on b { font-weight:650 }
  .ci-entry input { margin:0; width:17px; height:17px; cursor:pointer }
  .ci-entry input:disabled { cursor:not-allowed }
  .ci-entry.on .ci-flag,.ci-banner .ci-flag { color:#006e61; background:#ddf0e8 }
  .ci-entry .ci-flag.ci-blocked,.ci-banner .ci-flag.ci-blocked { color:#b64927; background:#fff0eb }
  .ci-pages { color:var(--ci-dim) }
  .ci-pages span { margin-right:auto }
  .ci-pages button { width:28px; height:28px; border:1px solid var(--ci-br); border-radius:6px }
  .ci-detail { padding:25px 32px 24px; display:flex; flex-direction:column; gap:15px; overflow-wrap:anywhere }
  .ci-detail>* { flex:none }
  .ci-detail .ci-banner h3 { font-size:21px }
  .ci-banner img { border-radius:8px; object-fit:contain }
  .ci-banner>div { flex:1; min-width:0 }
  .ci-banner>div span,.ci-detail small { color:var(--ci-dim); font-size:14px; line-height:1.6 }
  .ci-note { border-radius:7px; background:#eaf5ef; color:#087267; padding:11px 15px; min-height:44px }
  .ci-note.ci-alert { background:#fff4df; color:#9e501c }
  .ci-comparison { width:100%; table-layout:fixed; border-collapse:collapse }
  .ci-comparison :is(th,td) { padding:0 8px; height:40px; color:#425f58; text-align:left; font-size:14px; border-bottom:1px solid #e5ede9; overflow-wrap:anywhere }
  .ci-comparison th { font-size:13px; font-weight:550; color:#596e66; height:35px; background:#f0f5f1 }
  .ci-comparison :is(td,th):first-child { width:17%; padding-left:16px }
  .ci-comparison :is(th,td):nth-child(3) { width:8%; color:#72998c }
  .ci-comparison td:last-child { color:#165349; font-weight:550 }
  .ci-comparison tr.now { background:#f3faf7 }
  .ci-buttons { flex-wrap:wrap }
  .ci-growth { display:grid; gap:1px; grid-template-columns:repeat(auto-fill,minmax(min(200px,100%),1fr)) }
  .ci-race,.ci-growth>div { display:flex; align-items:center; gap:7px; min-width:0 }
  .ci-race label { flex:1; min-width:0 }
  .cb-art { flex:none; object-fit:contain; border-radius:5px; vertical-align:middle }
  .ci-growth>div { padding:8px 0; border-bottom:1px solid var(--ci-br) }
  .ci-growth span { color:var(--ci-dim); white-space:nowrap }
  .ci-entry>button { min-width:0 }
  .ci-entry b { min-width:0 }
  .ci-entry .ci-flag { flex:none }
  .ci-result { display:grid; gap:9px; background:var(--ci-pale); color:#14594d; border-radius:7px; padding:14px }
  @media (max-height:870px),(max-width:1150px) {
    .rpg-lu-head { min-height:52px }
    .rpg-lu-steps { min-height:54px }
    .rpg-lu-foot { min-height:60px }
    .ci-paths,.ci-middle,.ci-detail { padding:15px }
    .ci-entry { min-height:44px }
    .ci-middle,.ci-detail { gap:10px }
    .ci-comparison td { height:34px }
    .ci-filters button { padding:4px 8px }
  }
  @media (max-width:990px) {
    .ci-frame { grid-template-columns:35% minmax(0,1fr); grid-template-rows:auto minmax(0,1fr) }
    .ci-paths { grid-column:1/-1; padding:6px 12px; flex-direction:row; flex-wrap:wrap; gap:4px; align-items:center; border-bottom:1px solid var(--ci-br) }
    .ci-branch { padding:6px 8px; white-space:nowrap; font-size:13px; gap:5px }
    .ci-paths :is(h3,p,.ci-prediction) { display:none }
    .ci-path { order:2; flex-basis:100%; border:0; display:flex; flex-wrap:wrap; margin:0; padding:0 }
    .ci-path :is(button,select) { width:auto; white-space:nowrap; font-size:13px }
    .ci-path button:before { display:none }
    .rpg-lu-step:not(:first-child)::before { width:20px; margin:0 3px 0 10px }
    .ci-filters { gap:2px }
    .ci-filters button { padding-inline:5px }
    .rpg-lu-foot { padding:8px 14px; gap:8px }
  }
  @media (max-width:730px) {
    padding:5px;
    .rpg-lu-modal { border-radius:12px }
    .rpg-lu-steps { justify-content:center; gap:8px; padding-inline:8px; min-height:42px }
    .rpg-lu-step:not(.is-active)>span { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%) }
    .ci-branch { font-size:12px; padding:4px 6px; gap:2px; min-height:28px }
    .ci-path :is(button,select) { min-height:27px; font-size:12px; padding:4px 5px }
    .ci-entry { gap:6px; padding:0 5px }
    .ci-entry>button { gap:6px }
    .rpg-lu-step { font-size:13px; gap:5px }
    .rpg-lu-step b { width:23px; height:23px }
    .rpg-lu-step:not(:first-child)::before { display:none }
    .rpg-lu-head { padding:0 12px; gap:6px }
    .rpg-lu-head h3 { font-size:16px }
    .rpg-lu-head>svg,.rpg-lu-head small,.rpg-lu-head .entity-avatar,.rpg-lu-head b { display:none }
    .rpg-lu-body { padding:12px }
    .rpg-lu-body.ci-index { display:block }
    .ci-frame { display:block }
    .ci-middle { padding:12px; border:0; border-bottom:1px solid var(--ci-br); gap:7px }
    .ci-middle .ci-results { flex:none; max-height:clamp(96px,24dvh,235px); min-height:0 }
    .ci-detail { padding:14px 12px; gap:11px }
    .ci-comparison :is(th,td) { font-size:12px; padding:3px }
    .ci-comparison :is(th,td):first-child { padding-left:5px }
    .ci-show { font-size:12px; gap:2px }
    .ci-show svg { display:none }
    .rpg-lu-foot { padding:6px 10px; gap:6px }
    .rpg-lu-foot .rpg-lu-btn { font-size:14px; padding:6px 11px; min-height:34px; height:auto; gap:4px }
    .rpg-lu-diff-table { table-layout:fixed }
    .rpg-lu-diff-table :is(td,th) { font-size:12px; padding:8px 3px; overflow-wrap:anywhere }
    .rpg-lu-diff-table th:first-child { width:32% }
    .rpg-lu-diff-table .ci-item img { display:none }
    .rpg-lu-body>.rpg-lu-choice-box { padding:10px }
  }
}
`;
