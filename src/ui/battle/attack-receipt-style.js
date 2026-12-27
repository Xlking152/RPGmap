export const receiptStyle=`
[data-attack-receipt] {
  --ar-line:var(--play-line);
  --ar-muted:var(--play-muted);
  --ar-teal:var(--play-green);
  position:fixed; z-index:1045; right:18px; bottom:30px;
  width:min(clamp(292px,21.5vw,352px),calc(100vw - 18px)); max-height:80dvh;
  display:flex; flex-direction:column; overflow:hidden; box-sizing:border-box;
  border:1px solid #c5d4cd; border-radius:14px; background:#fff; color:var(--play-ink);
  box-shadow:0 12px 38px #011c2133,0 2px 6px #071c2022;
  font:500 clamp(13px,.95vw,15px)/1.48 var(--play-font);
  font-variant-numeric:tabular-nums;
  & * { box-sizing:border-box; min-width:0 }
  & [hidden] { display:none!important }
  & svg { flex:none }
  & :is(button,summary) {
    display:inline-flex; align-items:center; justify-content:center; gap:6px; cursor:pointer;
    border:1px solid var(--ar-line); border-radius:7px; background:none; box-shadow:none;
    color:inherit; font:inherit; white-space:nowrap; padding:5px 9px; margin:0 }
  & :is(button,summary):hover { color:var(--ar-teal); background:#f0f7f5 }
  & :is(button,summary,input):focus-visible { outline:2px solid var(--ar-teal); outline-offset:1px }
  & button:disabled { opacity:.5; cursor:wait }
  & :is(header,.ar-caster,.ar-match,.ar-outcome,.ar-row,.ar-meta,.ar-confirm>div,.ar-life>div) {
    display:flex; align-items:center; gap:9px }
  & header {
    padding:9px 13px 9px 18px; flex:none; font-size:1.14em; border-bottom:1px solid var(--ar-line);
    background:#fbfcfa }
  & header>svg,.ar-green { color:var(--ar-teal) }
  & header button { padding:6px; border:0; color:var(--ar-muted); margin-left:auto }
  & .ar-body { overflow:auto; overscroll-behavior:contain; scrollbar-width:thin; scrollbar-color:#7a978d #edf3f1;
    padding:17px 18px 14px }
  & .ar-face {
    display:grid; place-items:center; flex:none; background:#27504e; color:#fff4d6;
    width:37px; height:37px; font-weight:700; border-radius:50%; overflow:hidden }
  & .ar-face img { display:block; width:100%; height:100%; object-fit:cover }
  & .ar-caster strong { font-size:1.1em }
  & .ar-caster :is(strong,small),& .ar-match b {
    display:block; text-overflow:ellipsis; white-space:nowrap; overflow:hidden }
  & .ar-caster small { margin-top:2px; color:var(--ar-muted); font-size:.94em }
  & .ar-outcome {
    flex:none; gap:4px; margin-left:auto; padding:2px 8px; border-radius:6px; background:#edf2f1;
    color:var(--ar-muted); font-size:.91em; font-weight:600 }
  & .ar-outcome.hit { color:#046b5d; background:#e3f3ed }
  & .ar-outcome.crit { color:#915104; background:#fff0d0 }
  & .ar-outcome.pending { color:#315e84; background:#eaf2fa }
  & .ar-match { gap:8px; margin-block:15px; font-size:1.02em }
  & .ar-match>img { width:35px; height:35px; border-radius:8px; flex:none }
  & .ar-match>svg { color:#75938b }
  & .ar-match .ar-face { width:29px; height:29px }
  & .ar-row { justify-content:space-between; border-bottom:1px solid var(--ar-line); padding:8px 0 }
  & .ar-row>span,.ar-gray { color:var(--ar-muted) }
  & .ar-row b { font-weight:600; text-align:right; overflow-wrap:anywhere; font-size:1.06em }
  & .ar-row strong { font-size:1.16em }
  & .ar-cost b { color:var(--ar-teal) }
  & .ar-cost small { display:block;color:var(--ar-muted);font-weight:500 }
  & .ar-red { color:#b14329 }
  & .ar-life { background:color-mix(in srgb,var(--ar-band,#bb4d32) 10%,white);
    padding:12px; border-radius:8px; margin-top:15px }
  & .ar-life>div { justify-content:space-between; flex-wrap:wrap; gap:4px }
  & .ar-life b { overflow-wrap:anywhere; font-size:.95em }
  & .ar-life span { color:color-mix(in srgb,var(--ar-band,#ff5931) 57%,#351d18);
    font-size:1.08em; font-weight:600; overflow-wrap:anywhere }
  & .ar-life .ar-track {
    justify-content:flex-start; flex-wrap:nowrap; gap:0; height:6px; margin-top:8px;
    border-radius:9px; background:#e7d9d3; overflow:hidden }
  & .ar-track i { height:100%; background:var(--ar-band,#bb4d32) }
  & .ar-track i+i { background:#eab298 }
  & .ar-meta { flex-wrap:wrap; margin-top:10px; gap:5px }
  & .ar-meta:empty { display:none }
  & .ar-meta>button:first-child { margin-left:auto }
  & details { flex:auto; padding:0; margin:0; border:0; background:none }
  & details[open] { flex-basis:100% }
  & details[open]+button { margin-left:auto }
  & summary { padding-inline:5px; border-color:transparent; color:var(--ar-teal); font-weight:600; list-style:none }
  & details[open] summary svg { transform:rotate(180deg) }
  & summary::-webkit-details-marker { display:none }
  & .ar-dice { color:#345653; background:#f2f7f5; padding:9px 12px; border-radius:8px;
    display:grid; gap:5px; font-size:.95em; overflow-wrap:anywhere }
  & .ar-confirm { margin-top:10px; padding:11px; background:#f4f7f6; border-radius:8px }
  & .ar-confirm label { display:flex; align-items:center; gap:5px; margin-top:6px; font-size:.96em }
  & .ar-confirm input { width:15px; height:15px; margin:0; accent-color:var(--ar-teal) }
  & .ar-confirm>div { justify-content:flex-end; margin-top:9px }
  & .ar-confirm [data-receipt-confirm] { background:var(--ar-teal); color:white }
  & p { font-size:.92em; color:var(--ar-muted); margin:12px 0 0 }
  & [role=alert] { color:#9c311d; padding:10px 14px; font-size:.94em; background:#fff4f0;
    overflow:auto; max-height:34%; overflow-wrap:anywhere }
  &[data-receipt-compact] {
    & header { padding:5px 10px 5px 13px }
    & .ar-body { padding:11px 13px 10px }
    & .ar-match { margin-block:9px }
    & .ar-row { padding:5px 0 }
    & .ar-life { margin-top:10px; padding:9px 11px }
    & .ar-meta { margin-top:6px }
  }
  /* Use the space between initiative and the deck. Keep long rolls,
     payments and the expanded breakdown scrollable inside this card. */
  &[data-receipt-short] {
    line-height:1.28; font-size:13px;
    & header { padding:2px 8px 2px 12px; font-size:1.04em }
    & .ar-body { padding:6px 11px }
    & .ar-caster>div { display:flex; align-items:baseline; gap:7px }
    & .ar-caster small { margin:0; white-space:nowrap; flex:none }
    & .ar-face, & .ar-match>img { width:22px; height:22px }
    & .ar-match { margin:4px 0 6px }
    & .ar-rows { display:flex; flex-wrap:wrap; gap:4px 6px }
    & .ar-row { padding:0; border:0; flex:auto }
    & .ar-row:not(.ar-cost) { display:grid; align-content:start; gap:2px }
    & .ar-row:not(.ar-cost) b { text-align:left }
    & .ar-cost { flex-basis:100%; border-top:1px solid var(--ar-line); padding-top:5px }
    & .ar-life { padding:5px 8px; margin-top:6px }
    & .ar-life .ar-track { margin-top:4px; height:4px }
    & .ar-meta { margin-top:4px }
    & .ar-meta:not(:has(details[open])):has(+ .ar-confirm[hidden]) { position:sticky; bottom:-6px; background:#fff; padding:3px 0 }
    & .ar-meta :is(button,summary) { padding-block:4px }
    & p { margin-top:5px }
  }
}`;
