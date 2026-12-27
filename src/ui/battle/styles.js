const css=`
/* The detailed initiative editor stays available from the round button.
   Keep the existing header if the strip is absent or the combat is in setup. */
body[data-combat-order] .rpgmap-combat-tracker {
  top: 76px;
  z-index: 952;
  max-height: calc(100% - 84px);
}
body[data-combat-order] .rpgmap-combat-tracker:has([data-combat-fold][aria-expanded="false"]) {
  display: none;
}
body[data-combat-order] .map-status { top: 76px; overflow-wrap: anywhere }
body[data-combat-order="notice"] .map-status { top: 102px }

.rpg-hud-init-strip.bd-initiative {
  width: max-content;
  gap: 10px;
  color: #e6f0ec;
  background: linear-gradient(135deg,#163634f5,#0a2224f7);
  border-color: #87aba58a;
  box-shadow: 0 5px 16px #0317164a;
  padding: 4px 9px;
  font: 500 13px/1.32 var(--play-font);
  & .rpg-hud-init-track { min-width: 0; gap: 3px; scrollbar-color: #559889 transparent }
  & .rpg-hud-init-card { font: inherit; gap: 7px; padding: 3px 8px; background: none; border: 1px solid transparent }
  & .rpg-hud-init-card small { font-size: 10px; color: #dce1b9; line-height: 1.2 }
  & .rpg-hud-init-card b { color: #fff8dc }
  & .rpg-hud-init-card.is-active { background: #21655a; border-color: #76baa7a8; box-shadow: inset 0 0 8px #83d6b622 }
  & .rpg-hud-init-card img, & .rpg-hud-init-avatar { width: 27px; height: 27px; border: 1px solid #93b0a94d }
  & .is-active img { border-color: #aedcca }
  & [data-hud-order], & .rpg-hud-bar-btn {
    font: inherit; display: inline-flex; align-items: center; gap: 6px; background: transparent; border-radius: 5px;
    border: 0; color: #f3d795; padding: 6px 4px; cursor: pointer; height: auto; width: auto;
  }
  & .rpg-hud-bar-btn { font-weight: 650; color: #a3dfc9 }
  & button:hover, & button:focus-visible { background: #84c3b328; outline-color: #85d6bd }
  @media (max-width: 700px) {
    padding: 3px 5px;
    gap: 3px;
    font-size: 12px;
    & .rpg-hud-init-card { padding: 1px 5px; gap: 4px }
    & .rpg-hud-init-card > span:not(.rpg-hud-init-avatar) { max-width: 6em }
    & [data-hud-order] svg:first-child { display: none }
  }
}

.rpg-combat-hud-root.bd-active {
  --bd-ink:#eef7f3; --bd-muted:#b2c9c6; --bd-line:#b9ddd62b; --bd-gold:var(--play-gold);
  --bd-size:clamp(12px,.945vw,15px); --bd-gap:clamp(12px,1.26vw,20px);
  color:var(--bd-ink); font:500 var(--bd-size)/1.42 var(--play-font);
  container:bd / inline-size; width:var(--bd-width); max-width:none;
  &.bd-small { container-type:normal; width:max-content; max-width:calc(100vw - 20px) }
  &[hidden] { display:none }
  & * { box-sizing:border-box }
  & :is(button,select,input) { font:inherit; color:inherit; border:1px solid transparent; background:none; padding:0; margin:0; box-shadow:none; min-width:0 }
  & button { cursor:pointer; display:inline-flex; align-items:center; justify-content:center; gap:5px; border-radius:7px; white-space:nowrap }
  & button:hover:not(:disabled) { background-color:#dbfff416; color:white }
  & button:disabled { opacity:.37; cursor:default }
  & :is(button,select,input):focus-visible { outline:2px solid var(--play-light); outline-offset:-2px }
  & svg { flex:none }
  & .bd-shell, & .bd-fold { background:linear-gradient(160deg,#133130f5,#0b2224f5 55%,#0d2024f7);
    border:1px solid #7da69e85; box-shadow:0 10px 32px #02101266,inset 0 1px #c9f6db0a; backdrop-filter:blur(14px) }
  & .bd-fold { display:flex; align-items:center; gap:14px; padding:5px 7px 5px 12px; border-radius:12px }
  & .bd-fold [data-hud-drag] { display:flex; gap:6px; align-items:center; max-width:45vw; text-overflow:ellipsis; white-space:nowrap; overflow:hidden; color:var(--bd-muted) }
  & .bd-fold button { padding:5px 10px; background:#1c665d }
  & .bd-shell { display:grid; font-size:clamp(12px,1.23cqw,15px); position:relative; width:100%; padding:0; gap:0; grid-template-columns:20.6% minmax(0,1fr);
    height:calc(17.5em + (var(--rows) - 2) * 1.8em); min-height:16.1em; max-height:min(420px,76dvh); border-radius:16px; color:inherit }
  & [data-hud-drag], & [data-hud-resize] { touch-action:none; cursor:grab; user-select:none }
  & .bd-shell>[data-hud-drag] { position:absolute; top:-5px; left:39%; width:22%; height:16px; display:grid; place-items:center }
  & .bd-shell>[data-hud-drag]::after { content:""; width:42px; height:4px; background:#c2dcd74d; border-radius:6px }
  & .bd-shell>[data-hud-drag]:hover::after { background:#c2dcd7bb }
  & [data-hud-resize] { position:absolute; top:1px; right:2px; cursor:ns-resize; width:17px; height:17px; border-top:2px solid transparent; border-radius:0 18px 0 0 }
  & [data-hud-resize]:hover { border-color:#a4ccc4 }
  & .bd-hero { border-radius:15px 0 0 15px; border-right:1px solid var(--bd-line); padding:1.2em var(--bd-gap) 1em; min-width:0;
    display:flex; flex-direction:column; gap:.8em; min-height:0; position:relative; isolation:isolate; overflow:hidden;
    background:radial-gradient(ellipse at 0 0,#295c55ad,transparent 80%),linear-gradient(145deg,#1a4240,#153738) }
  & .bd-hero::before { content:""; pointer-events:none; position:absolute; inset:-80px; z-index:-1;
    background:repeating-radial-gradient(ellipse at 35% 72%,transparent 0 10px,#b0e4c814 11px,transparent 12px); transform:rotate(-11deg) scaleY(.72) }
  & .bd-portrait { text-align:left; align-self:stretch; justify-content:start; gap:.85em; flex:none; padding:0 }
  & .bd-portrait>svg { color:#c3e0d7; margin-left:auto }
  & .bd-portrait>span:nth-child(2) { min-width:0 }
  & .bd-conditions { margin-left:auto; flex:none; display:flex; align-items:center; gap:3px; color:#ebd59e; font-size:.84em }
  & .bd-conditions img { border-radius:5px; box-shadow:0 0 0 1px #acc5b4a6 }
  & .bd-conditions+svg { display:none }
  & .bd-portrait :is(b,small) { display:block; overflow:hidden; white-space:nowrap; text-overflow:ellipsis }
  & .bd-portrait b { font:700 1.54em/1.4 "STKaiti","SimSun",serif; letter-spacing:.06em; color:#fff9e8 }
  & .bd-portrait small { color:#d0e4df; font-size:.92em }
  & .bd-avatar { flex:none; display:grid; place-items:center; height:2.4em; width:2.4em; border:2px solid #143332; outline:1px solid #d5ba78;
    font:700 1.8em/1.3 "STKaiti","SimSun",serif; background:#30635b; box-shadow:0 3px 11px #102e29; color:#ffde99; border-radius:50%; overflow:hidden }
  & .bd-avatar img { width:100%; height:100%; min-height:0; object-fit:cover }
  & .bd-pools { flex:1; min-height:0; display:flex; gap:.75em; flex-direction:column; justify-content:space-evenly }
  & .bd-resources { min-height:0; overflow:auto; scrollbar-color:#85b4af85 transparent; scrollbar-width:thin; overscroll-behavior:contain; display:grid; gap:.65em }
  & .bd-pool { position:relative; min-width:0; flex:none }
  & .bd-meter { display:grid; grid-template-columns:auto minmax(0,1fr) auto; gap:3px 5px; align-items:center; font-size:.91em; color:#e3f0eb; line-height:1.25 }
  & .bd-meter>svg { color:var(--bar); width:1.18em; height:1.18em }
  & .bd-meter>span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
  & .bd-meter b { font-size:1.13em; letter-spacing:.01em }
  & .bd-meter small { font-size:.88em; color:#c0d5d3; font-weight:500 }
  & .bd-meter i { display:block; grid-column:1/-1; background:#061c1c80; height:.48em; border-radius:6px; box-shadow:0 1px #e0ffff14 }
  & .bd-meter i span { display:block; height:100%; border-radius:6px; background:var(--bar); box-shadow:0 0 9px color-mix(in srgb,var(--bar) 28%,transparent) }
  & .bd-pools[data-crowded=true] { gap:.52em }
  & .bd-pools[data-crowded=true] .bd-resources { gap:.52em }
  & .bd-deltas { display:flex; opacity:0; pointer-events:none; position:absolute; top:0; left:0; align-items:center; background:#18433e; border-radius:5px; height:1.42em }
  & .bd-pool:is(:hover,:focus-within) .bd-deltas { opacity:1; pointer-events:auto }
  & .bd-deltas button { height:100%; width:2em; background:#96dece18; border-radius:3px }
  & .bd-stats { border-top:1px solid var(--bd-line); padding-top:.82em; display:flex; justify-content:space-between; align-items:center; font-weight:650; gap:4px }
  & .bd-stats span { display:inline-flex; align-items:center; gap:.5em; white-space:nowrap }
  & .bd-stats span+span::before { content:""; height:.85em; width:1px; background:var(--bd-line); margin-right:.23em }
  & .bd-stats svg { color:#bfddd8 }
  & .bd-stats.bd-badges { overflow:auto; scrollbar-width:thin }
  & .bd-badges:empty { display:none }
  & .bd-hero:has(.bd-turn) { gap:.55em; padding-block:.95em }
  & .bd-stats.bd-turn { flex:none; display:grid; grid-template-columns:auto auto auto; padding-top:.55em; gap:.38em .15em }
  & .bd-turn span { gap:.28em; font-size:.94em }
  & .bd-stride { color:#c4f4de; font-variant-numeric:tabular-nums }
  & .bd-economy { grid-column:1/-1; display:flex; justify-content:space-between; font-size:.91em; width:100% }
  & .bd-economy b { display:flex; align-items:center; gap:.21em; color:#d3e8e2; font-weight:500; white-space:nowrap }
  & .bd-economy i { color:#a8f2cf; font:700 1.06em/1.3 var(--play-font); font-variant-numeric:tabular-nums }
  & .bd-economy [data-action-left="0"], & .bd-economy [data-action-left="0"] i { color:#98b4b0 }
  & .bd-board { padding:.95em var(--bd-gap) 1em; display:flex; flex-direction:column; min-width:0; min-height:0 }
  & :is(.bd-nav,.bd-tabs,.bd-tools,.bd-line2,.bd-filters,.bd-pager,.bd-help,.bd-search) { display:flex; align-items:center; gap:.48em }
  & .bd-pop { position:absolute; z-index:3; right:12px; bottom:8px; width:min(260px,92%); display:grid; gap:3px;
    padding:9px; border-radius:13px; background:#102e2efd; border:1px solid #91baae; color:#deefea;
    max-height:min(78dvh,var(--bd-pop-height,340px)); overflow:auto; overscroll-behavior:contain; scrollbar-width:thin;
    box-shadow:0 10px 35px #04131984; font-size:.94em }
  & .bd-pop>button { display:block; text-align:left; width:100%; min-height:2.3em; padding:.45em .72em;
    overflow:hidden; text-overflow:ellipsis }
  & .bd-pop>button svg { vertical-align:middle; margin-right:10px; color:var(--bd-muted) }
  & .bd-pop>button:first-child { background:#2a5e50; color:#c5ffe4; font-weight:700 }
  & .bd-macros { display:flex; flex-wrap:wrap; align-items:center; gap:.4em; padding:.53em .68em; border-block:1px solid var(--bd-line); color:var(--bd-muted) }
  & .bd-macros button { width:2em; height:2em; border-color:#8cbbb45c; color:#e3eada }
  & .bd-macros button:first-child { margin-left:auto }
  & .bd-nav { min-width:0; border-bottom:1px solid var(--bd-line); padding-bottom:.67em }
  & .bd-drop-owner { display:none }
  & .bd-line { display:block; flex:none; width:1px; height:1.2em; background:#c7e5d738; margin-inline:.32em }
  & .bd-tabs,& .bd-filters { overflow:auto; flex:1; min-width:0; scrollbar-width:none; overscroll-behavior:contain }
  & :is(.bd-tabs,.bd-filters) button { padding:0 .73em; flex:none; height:2.58em; color:#c7d9d6; font-weight:650 }
  & .bd-tabs>button[aria-pressed=true] { background:linear-gradient(130deg,#156859,#207a70); color:#edfff6; border-color:#4da098; box-shadow:inset 0 1px 5px #c4ffe618,0 0 9px #16867238 }
  & .bd-custom { font-size:.93em; border:1px solid #daede833; background:#e0fff907; height:2.48em!important; color:#f5ebd3!important; padding-inline:.72em!important }
  & .bd-custom span { max-width:5.2em; overflow:hidden; text-overflow:ellipsis }
  & .bd-custom svg { color:#e0c98b }
  & .bd-custom[data-empty=true] { border-style:dashed; background:transparent; color:#abc1c1!important }
  & .bd-custom[data-empty=true] svg { color:#b3c5c2 }
  & .bd-custom[aria-pressed=true], & .bd-custom.bd-target { background:#705f364f!important; border-color:#d9bb72!important; color:#ffedc1!important }
  & .bd-mini { width:2.2em; height:2.3em; flex:none; color:#c6d8d4 }
  & .bd-mini svg { width:1.2em; height:1.2em }
  & .bd-tools,& .bd-pager { gap:0; flex:none }
  & .bd-line2 { margin:.83em 0 .8em; min-height:2.35em }
  & .bd-pager span { min-width:3.2em; text-align:center; font-weight:650; font-variant-numeric:tabular-nums }
  & .bd-filters :is(button,select), & .bd-search { color:#d9e9e5; background:#edfdfa0c; border:1px solid #bcd8d419; font-size:.94em;
    height:2.22em; flex:none; padding:0 .93em; border-radius:6px; font-weight:500 }
  & .bd-filters select { flex:none; max-width:11em; border-color:#c7f4ef40; background:#09201f66; cursor:pointer; padding-inline:.5em; color-scheme:dark }
  & .bd-filters select option { background:#113333; color:#faffff }
  & .bd-filters[data-cut=right] { mask-image:linear-gradient(90deg,#000 calc(100% - 15px),transparent) }
  & .bd-filters[data-cut=left] { mask-image:linear-gradient(90deg,transparent,#000 15px) }
  & .bd-filters[data-cut=both] { mask-image:linear-gradient(90deg,transparent,#000 15px,#000 calc(100% - 15px),transparent) }
  & .bd-filters button[aria-pressed=true] { background:#22615b6b; border-color:#70c7b599; color:#a6f4db; font-weight:700 }
  & .bd-filters small { font:inherit; opacity:.84; margin-left:2px }
  & .bd-filters .bd-edit-group { border-color:transparent; background:none; color:var(--bd-gold); padding-left:0 }
  & .bd-help { flex:none; color:var(--bd-muted); gap:6px; font-size:.93em; white-space:nowrap; padding-left:.8em; border-left:1px solid var(--bd-line) }
  & .bd-help:first-child { padding-left:0; border:none }
  & .bd-search { flex:1; min-width:0; border-color:#73aba5; height:2.4em }
  & .bd-search input { flex:1; padding:0; outline:none; color:#fff }
  & .bd-search input::placeholder { color:#c3d6d4 }
  & .bd-tray { flex:1; min-height:0; display:grid; grid-template-columns:repeat(var(--n),minmax(0,1fr)); align-items:start;
    --tile:clamp(53px,calc(5.5cqw + 2px),69px); padding-top:.19em }
  & .bd-tray>p { text-align:center; align-self:center; color:#b1c5c3; grid-column:1/-1; margin:0 }
  & .bd-tile { min-width:0; position:relative; text-align:center }
  & .bd-use { display:flex; flex-direction:column; width:100%; min-width:0; gap:.53em; font-weight:600; padding:.15em .16em; line-height:1.28 }
  & .bd-use:hover:not(:disabled) { background:transparent }
  & .bd-frame { width:var(--tile); height:var(--tile); position:relative; flex:none; border-radius:10px; display:grid; place-items:center;
    border:1px solid #94b5ac99; background:linear-gradient(150deg,#34706f,#223e47); box-shadow:0 2px 6px #020f16a0,inset 0 0 0 2px #071716; transition:box-shadow .12s }
  & .bd-frame>img, & .bd-frame>.rpg-slot { width:calc(var(--tile) - 6px); height:calc(var(--tile) - 6px); object-fit:cover; border-radius:7px; overflow:hidden; display:grid; place-items:center }
  & .bd-frame>svg { color:#d5efe6 }
  & [data-ref="primary"] .bd-frame { border-color:#e9c679; box-shadow:0 0 0 2px #f5cd7821,0 2px 7px #040c16a0 }
  & [data-ref="primary"] .bd-caption { color:var(--bd-gold) }
  & :is([aria-disabled=true],.bd-use:has([data-empty=true])) .bd-frame>img { opacity:.59; filter:saturate(.7) }
  & .bd-caption { text-overflow:ellipsis; white-space:nowrap; overflow:hidden; max-width:100%; font-size:.98em }
  & .bd-use small { font-size:.83em; color:#afc6c0; font-weight:400; margin-top:-.32em }
  & .bd-use[aria-disabled=true] { color:#9cb0b0; cursor:help }
  & .bd-use kbd, & .bd-frame b { position:absolute; display:grid; place-items:center; min-width:1.58em; height:1.58em;
    padding:0 3px; font:600 .79em/1.2 system-ui; border:1px solid #8faca7; border-radius:5px; color:#eff5f0; background:#071a1cdb }
  & .bd-use kbd { left:-3px; top:-3px }
  & .bd-frame b { right:-3px; bottom:-3px; background:#195841; border-color:#70cda5 }
  & .bd-frame[data-empty=true] b { background:#253534; border-color:#6f8384; color:#b9cbc9 }
  & [data-state] { display:inline-block; border-radius:50%; background:#7c9192; width:.65em; height:.65em }
  & [data-state=on] { background:#6edaab }
  & [data-state=if] { background:#e6b660 }
  & .bd-frame i { position:absolute; bottom:-3px; right:-3px; width:1.04em; height:1.04em; border:2px solid #112425 }
  & .bd-tile:is(:hover,:focus-within) .bd-frame, & .bd-target .bd-frame { border-color:#8ce5bd; box-shadow:0 0 0 2px #357965,0 0 18px #40c99e85 }
  & .bd-tile:is(:hover,:focus-within) .bd-caption { color:#91e6c9 }
  & .bd-tile [data-rc-shortcut] { position:absolute; top:-2px; right:5%; opacity:0; background:#102d30; border-color:#76ae9f; padding:2px; border-radius:10px; color:#defff9 }
  & .bd-tile:is(:hover,:focus-within) [data-rc-shortcut] { opacity:1 }
  & .bd-add { color:var(--bd-muted) }
  & .bd-add .bd-frame { border-style:dashed; background:#ecfffc07; box-shadow:none }
  @media (hover:none) { & .bd-tile [data-rc-shortcut] { opacity:1 } }
  @container bd (max-width:949px) {
    & .bd-shell { grid-template-columns:196px minmax(0,1fr) }
    & .bd-tabs { gap:3px }
    & .bd-board { --bd-size:12px; font-size:var(--bd-size) }
    & .bd-tabs button { padding-inline:.5em!important }
    & .bd-tray { --tile:50px }
  }
  @container bd (max-width:835px) {
    & .bd-tabs { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); overflow:visible }
    & .bd-tabs .bd-line { display:none }
    & .bd-tabs button { min-width:0; max-width:100% }
    & .bd-shell { height:calc(244px + (var(--rows) - 2) * 10px); min-height:226px }
    & .bd-hero { padding:1.2em }
    & .bd-tabs button { height:2.24em!important }
    & .bd-line2 { margin:.52em 0 }
    & .bd-tools { align-self:start }
  }
  @container bd (max-width:668px) {
    & .bd-shell { --bd-gap:10px }
    & .bd-shell { display:flex; flex-direction:column; height:auto!important; min-height:0; max-height:calc(100dvh - 60px); overflow:auto; scrollbar-width:thin }
    & .bd-hero { display:grid; grid-template-columns:minmax(100px,30%) minmax(0,1fr); padding:8px 11px; gap:10px; flex:none; border-radius:15px 15px 0 0; border-bottom:1px solid var(--bd-line) }
    & .bd-avatar { width:35px; height:35px; font-size:17px }
    & .bd-portrait { gap:7px }
    & .bd-portrait b { font-size:15px }
    & .bd-portrait small { font-size:10px }
    & .bd-portrait>svg,& .bd-conditions,& .bd-stats,& [data-hud-resize] { display:none }
    & .bd-hero:has(.bd-turn) { padding-block:7px }
    & .bd-stats.bd-turn { grid-column:1/-1; display:flex; gap:1em; padding-top:5px }
    & .bd-turn span:not(.bd-stride) { display:none }
    & .bd-economy { order:-1; gap:5px; max-width:330px }
    & .bd-pools { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); align-items:center; gap:10px }
    & .bd-resources { max-height:74px }
    & .bd-board { padding:8px var(--bd-gap); flex:none }
    & .bd-tray { --tile:46px; min-height:80px }
    & .bd-tabs { gap:6px }
    & .bd-custom { padding:0!important; gap:3px; font-size:11px }
    & .bd-tools { flex-direction:column }
    & .bd-tools .bd-mini { height:1.7em }
    & .bd-nav { padding-bottom:6px }
    & .bd-filters select { max-width:8em }
    & .bd-pop { bottom:16px; max-height:calc(100% - 24px) }
  }
  @container bd (max-width:500px) {
    & .bd-pools { display:flex; align-items:stretch; gap:5px }
    & .bd-resources { grid-template-columns:repeat(2,minmax(0,1fr)); max-height:50px }
    & .bd-resources:has(>:only-child) { grid-template-columns:minmax(0,1fr) }
    & .bd-meter { font-size:10px; gap:3px }
    & .bd-meter svg { display:none }
    & .bd-meter { grid-template-columns:minmax(0,1fr) auto }
    & .bd-help { display:none }
    & .bd-filters button { padding:0 .5em }
    & .bd-tabs button { padding-inline:2px!important }
    & .bd-custom svg { width:12px }
    & .bd-filters select { max-width:7em }
    & .bd-line2 { gap:.15em }
  }
  @container bd (max-width:290px) {
    & .bd-stats.bd-turn { gap:.5em }
    & .bd-turn .bd-stride::before, & .bd-stride svg { display:none }
    & .bd-economy { gap:2px }
  }
  @media (max-height:500px) {
    @container bd (min-width:510px) {
      & .bd-shell { display:grid; grid-template-columns:clamp(136px,23%,190px) minmax(0,1fr); min-height:0;
        height:168px!important; max-height:calc(100dvh - 75px); font-size:12px; --bd-gap:8px }
      & .bd-hero { display:flex; gap:7px; padding:9px; border-radius:15px 0 0 15px }
      & .bd-portrait { gap:8px }
      & .bd-portrait b { font-size:15px }
      & .bd-avatar { width:32px; height:32px; font-size:16px }
      & .bd-stats, & .bd-conditions, & [data-hud-resize], & .bd-help { display:none }
      & .bd-hero:has(.bd-turn) { padding-block:7px; gap:5px }
      & .bd-stats.bd-turn { display:flex; flex-direction:column; gap:2px; padding-top:4px }
      & .bd-turn span:not(.bd-stride), & .bd-stride::before { display:none }
      & .bd-economy { font-size:10px; gap:1px }
      & .bd-pools { display:flex; align-items:stretch; gap:5px }
      & .bd-resources { max-height:none; gap:5px }
      & .bd-meter { font-size:11px; gap:2px }
      & .bd-meter svg { width:12px; height:12px }
      & .bd-board { padding:7px 8px }
      & .bd-tools { flex-direction:column; gap:0 }
      & .bd-tools .bd-mini { height:1.5em }
      & .bd-tabs { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:3px }
      & .bd-tabs .bd-line { display:none }
      & .bd-tabs button { padding:0 3px!important; height:24px!important; font-size:11px; gap:3px }
      & .bd-tabs svg { width:14px }
      & .bd-nav { padding-bottom:4px }
      & .bd-line2 { margin:3px 0; min-height:26px }
      & .bd-tray { --tile:40px; min-height:0 }
      & .bd-use { font-size:11px; padding-block:0; gap:3px }
      & .bd-use small { display:none }
      & .bd-pop { bottom:10px; max-height:min(84dvh,var(--bd-pop-height,280px)) }
      @media (max-height:341px) {
        & .bd-board { padding-block:4px }
        & .bd-nav { padding-bottom:2px }
        & .bd-tray { --tile:34px }
        & .bd-use { gap:1px }
        & .bd-tabs button { height:22px!important }
      }
    }
  }
}
.bd-short-map:not([hidden],.bd-small) + .bd-initiative { display:none }
.rpg-combat-hud-root.bd-active.bd-short-map .bd-shell {
  max-height:var(--bd-available); overflow:auto; scrollbar-width:thin; overscroll-behavior:contain;
}
/* The library may cover the deck. Lift just the shortcut targets for the
   lifetime of its drag, keeping the character sheet usable underneath. */
.cb-flight + .rpg-combat-hud-root.bd-active:not(.bd-small):has(.bd-custom) {
  position:fixed; z-index:4370; pointer-events:none; top:auto!important; bottom:8px!important;
  left:50%!important; transform:translateX(-50%)!important;
  & .bd-shell { visibility:hidden; pointer-events:none; border:none; background:none; overflow:visible;
    backdrop-filter:none; box-shadow:none }
  & .bd-board { display:contents }
  & .bd-nav { visibility:visible; position:absolute; left:50%; bottom:0; transform:translateX(-50%);
    pointer-events:none; border:1px solid #7da69e90; border-radius:12px; display:flex; gap:13px;
    width:min(690px,calc(100vw - 24px)); padding:7px 10px; background:#102e2e; box-shadow:0 5px 22px #0d1f2545 }
  & .bd-tools,& .bd-tabs>:not(.bd-custom) { display:none }
  & .bd-drop-owner { display:flex; align-items:center; gap:6px; font-size:13px; color:var(--bd-muted); white-space:nowrap }
  & .bd-drop-owner b { color:#edfff6; max-width:6em; overflow:hidden; text-overflow:ellipsis }
  & .bd-tabs { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:6px; pointer-events:none }
  & .bd-custom { pointer-events:auto; color:#f6e4b8!important; border-color:#e0bb68; background:#f5dea012 }
  & .bd-custom.bd-target { box-shadow:inset 0 0 0 1px #77fdb3; color:white!important; background:#146952!important }
  @media (max-width:620px) {
    & .bd-nav { display:grid; grid-template-columns:minmax(0,1fr); gap:6px }
    & .bd-drop-owner { justify-content:center; font-size:12px }
    & .bd-tabs button { height:30px!important; padding:0 3px!important }
  }
}
.bd-tip {
  --bd-line:#b9ddd62b; z-index:1020; width:min(305px,calc(100vw - 24px)); box-sizing:border-box;
  position:fixed; background:linear-gradient(145deg,#143938fa,#0c2527fa); border:1px solid #749c90b5; border-radius:12px;
  padding:14px 16px; color:#e6f6ef; box-shadow:0 10px 38px #00151979; pointer-events:none; font:500 13px/1.45 "Microsoft YaHei UI",sans-serif;
  &::before { content:""; position:absolute; width:12px; height:12px; transform:translateX(-50%) rotate(45deg);
    bottom:-7px; left:var(--tail); background:#0d2829; border:1px solid #749c90b5; border-width:0 1px 1px 0 }
  &.below::before { top:-7px; bottom:auto; transform:translateX(-50%) rotate(225deg); background:#123331 }
  & .bd-tip-main { display:flex; align-items:center; gap:10px; margin-bottom:4px }
  & .bd-tip-main>span { flex:none; display:grid; place-items:center; overflow:hidden; width:42px; height:42px; border-radius:8px; background:#1d4d46 }
  & .bd-tip-main div { flex:1; min-width:0 }
  & strong { display:block; font-size:16px; color:white; overflow-wrap:anywhere }
  & small { color:#c9dfdb; font-size:12px }
  & .bd-tip-nums,& .bd-tip-foot { display:flex; flex-wrap:wrap; gap:10px; margin-top:10px }
  & .bd-tip-nums>span { display:inline-flex; align-items:center; gap:5px; font-weight:600 }
  & .bd-tip-nums>span:first-child { color:#ffbe88 }
  & .bd-tip-foot { border-top:1px solid var(--bd-line); padding-top:8px; justify-content:space-between; font-size:12px; color:#d3e4de }
  & p { display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:3; overflow:hidden; font-size:12px; color:#c5ded9; margin:9px 0 0 }
  & .bd-tip-foot b { color:#98e2c5; font-weight:550; overflow-wrap:anywhere }
}
`;

export function installDeckStyles(doc) {
  if (!doc.head || doc.getElementById?.('battle-deck-styles')) return;
  const node=doc.createElement('style');
  node.id='battle-deck-styles';
  node.textContent=css;
  doc.head.append(node);
}
