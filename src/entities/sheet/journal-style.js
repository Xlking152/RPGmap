const journalStyle=`
.entity-sheet-window:not([data-cb-pair]):has(> .jr-sheet:not(.is-pinned)):not(:has(~.entity-sheet-window))::before {
  content:""; position:fixed; inset:0; background:#0b292863; backdrop-filter:var(--play-blur); pointer-events:none;
}
body .entity-sheet.entity-sheet-v3.jr-sheet {
  --jr-ink:var(--play-ink); --jr-dim:var(--play-muted); --jr-line:var(--play-line); --jr-green:var(--play-green); --jr-foam:var(--play-mint);
  --ui-accent:var(--jr-green); --ui-accent-soft:var(--jr-foam); --ui-line:var(--jr-line); --ui-ink:var(--jr-ink);
  --ui-surface:#fff; --ui-surface-alt:#f5f8f6; --ui-muted:var(--jr-dim);
  --jr-pad:clamp(14px,2vw,27px);
  display:grid; grid-template-columns:min(356px,27%) minmax(0,1fr);
  grid-template-rows:auto auto auto auto minmax(0,1fr) auto;
  background:#fff; color:var(--jr-ink); font-size:14px; line-height:1.5; border:1px solid #dbe5dd;
  max-width:calc(100vw - 12px); max-height:calc(100dvh - 12px); border-radius:16px;
  min-width:min(475px,100vw - 12px); min-height:min(400px,100dvh - 12px);
  box-shadow:var(--play-shadow); container:journal / size;
  scrollbar-color:#bfd4cb transparent; scrollbar-width:thin;
  &.is-pinned { resize:none }
  & :is(button,summary,input,select,textarea,[tabindex]):focus-visible { outline:2px solid var(--play-focus); outline-offset:-2px }
  & :is(.jr-top,.jr-side,.jc-table) :is(button,input,select,summary) { font-family:inherit; font-size:inherit }
  & :is(.jr-top,.jr-side,.jc-table) button:not(.small-button) {
    display:inline-flex; align-items:center; justify-content:center; gap:6px;
    border:0; background:none; color:inherit; cursor:pointer; margin:0; min-width:0; min-height:0;
    padding:0; box-shadow:none; font-weight:inherit; line-height:1.4;
  }
  & :is(.jr-top,.jr-side,.jc-table) :is(button:disabled,[aria-disabled=true]) { cursor:default }
  & :is(.jr-top,.jr-side,.jc-table) svg:not(.sheet-radar-svg) { flex:none }
  & :is(.jr-top,.jr-side,.jc-table) summary { display:flex; align-items:center; cursor:pointer; list-style:none }
  & :is(.jc-table,.jr-side,.jr-pop) :is(select,input) {
    border-radius:5px; border:1px solid #cfded7; min-width:0; width:auto; padding:4px 6px; color:var(--jr-ink); background:#fff;
  }
  & :is(.jr-side,.jc-table) button:disabled { opacity:.65 }
  & > .jr-header { display:contents; padding:0; border:none; background:none }
  & .jr-top {
    grid-area:1/1/2/-1; height:62px; display:flex; padding:0 18px 0 24px; align-items:center; gap:10px;
    background:#fdfefc; border-bottom:1px solid var(--jr-line); cursor:move; user-select:none; position:relative; z-index:10;
    > svg { color:var(--jr-green) }
    h2 { font-size:19px; font-weight:650; letter-spacing:.04em; margin:0; white-space:nowrap }
    .jr-rule,.jr-perm { color:var(--play-deep); background:var(--play-mint); font-size:12px; font-weight:550; border-radius:5px; padding:4px 8px; white-space:nowrap }
    .jr-perm { color:#906127; background:#f9f3df }
    .jr-space { flex:1 }
    > i { height:21px; width:1px; background:var(--jr-line); margin-inline:4px }
    > button,.jr-menu>summary { width:34px; height:34px; color:var(--jr-dim); border-radius:6px; display:flex; align-items:center; justify-content:center }
    > button:is(.jr-major,[data-sheet-mode-toggle],[data-journal-profile],[data-journal-bars]) { padding:0 12px; border:1px solid #d2e0dc; width:auto; font-size:14px; color:#2d4b48; background:white; white-space:nowrap; font-weight:550 }
    > button.jr-major, > button[aria-pressed=true] { background:#e5f3ee; border-color:#b4dfd2; color:#00675e }
    > button:hover,summary:hover { background:#e6f4ef; color:#00675e }
    > button.entity-sheet-close:hover { background:#fee9e5; color:var(--ui-danger) }
    > button[data-journal-profile] { display:none }
    .jr-menu .jr-pop { position:absolute; right:12px; top:calc(100% - 6px); padding:15px; display:grid; gap:11px;
      width:min(365px,100cqw - 26px); max-height:calc(100cqh - 78px); border:1px solid var(--jr-line);
      overflow:auto; background:white; box-shadow:0 8px 28px #0a352c26; border-radius:12px; cursor:auto; font-size:13px; }
    .jr-menu .jr-pop>div:first-child { display:flex; gap:6px; flex-wrap:wrap; align-items:center; justify-content:space-between }
    .jr-pop [data-sheet-show-health] { justify-content:start; text-align:left; white-space:normal; height:auto; min-height:32px }
    .sheet-hero-btn-group { justify-content:start }
  }
  & > .sheet-token-drawer { grid-area:2/2; max-height:36cqh; overflow:auto }
  & > .entity-classification { grid-area:3/2; background:#f6faf8; padding:7px var(--jr-pad); max-height:19cqh; overflow:auto }
  & > .sheet-approval-bar { grid-area:6/2; max-height:20cqh; overflow:auto }
  & > .entity-sheet-tabs { grid-area:4/2; display:flex; justify-content:space-between; margin:0 var(--jr-pad); align-items:stretch;
    padding:0; background:#fff; border-bottom:1px solid var(--jr-line); min-height:0; height:65px; overflow:auto; scrollbar-width:thin }
  & .entity-sheet-tab { flex:none; padding:0 12px; background:none; color:var(--jr-dim); font-weight:550; font-size:16px; border:0; border-radius:0 }
  & .entity-sheet-tab:hover { color:var(--jr-green); background:#f4f9f6 }
  & .entity-sheet-tab.active { color:#00776b; background:none; box-shadow:inset 0 -3px var(--jr-green); font-weight:650 }
  & > .entity-sheet-body { grid-area:5/2; padding:12px var(--jr-pad) 20px; display:block; background:white; min-width:0; min-height:0; overflow:auto }
  & > .entity-sheet-body:has(.jc-table) { padding:20px var(--jr-pad) 21px; overscroll-behavior:contain }
  & .sheet-overview-root .sheet-radar-card { display:none }
  & .jr-side {
    grid-area:2/1/-1/2; min-width:0; min-height:0; z-index:2; display:flex; flex-direction:column;
    background:#f5f9f6; border-right:1px solid var(--jr-line); overflow:auto; overscroll-behavior:contain; scrollbar-width:thin;
    h3 { font-size:17px; font-weight:650; margin:0; color:var(--jr-ink) }
    .status-title-band { padding:6px 18px 0 }
    .status-title-band:not(:has([title],button,img)) { display:none }
    .jr-banner { position:relative; isolation:isolate; display:flex; flex-direction:column; gap:11px; flex:none;
      padding:20px 26px 19px; color:white; background:radial-gradient(ellipse at 7% 7%,#245a56,transparent 70%),linear-gradient(125deg,#184542,#123634); overflow:hidden }
    .jr-banner::before { content:""; position:absolute; inset:-120px; z-index:-1; opacity:.75;
      background:repeating-radial-gradient(ellipse at 76% 106%,transparent 0 14px,#c0ecce23 15px,transparent 16px); transform:rotate(-12deg) scaleY(.8); pointer-events:none }
    .jr-person { display:flex; align-items:center; gap:18px; min-height:82px; margin-bottom:4px }
    .jr-person>div:last-of-type { min-width:0 }
    .jr-person>div:last-of-type>div { color:#d3e4df; font-size:15px; font-weight:550; margin-top:4px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
    .jr-person .sheet-hero-avatar-wrap { width:81px; height:81px; flex:none; border-radius:50%; outline:1px solid #d5ba77; padding:2px; background:#17423f; overflow:hidden }
    .jr-person .entity-avatar { width:100%; height:100%; outline:0; border:0; font-size:29px; color:#fae7b9; background:linear-gradient(150deg,#397566,#1b4c47); border-radius:50% }
    .jr-person img { width:100%; height:100%; object-fit:cover }
    .jr-person strong,.jr-person input { display:block; width:100%; font:700 30px/1.3 "STKaiti","SimSun",serif; letter-spacing:.04em; color:#fff; overflow:hidden; white-space:nowrap; text-overflow:ellipsis }
    .jr-person input { font-size:21px; border-color:#ffffff50; background:#12363260; padding:4px }
    .jr-person button { display:none }
    .jr-meter { display:grid; grid-template-columns:auto minmax(0,1fr) auto; align-items:center; column-gap:6px; row-gap:5px; line-height:18px }
    .jr-meter>svg { color:var(--bar) }
    .jr-meters { display:grid; gap:10px; grid-template-columns:minmax(0,1fr); max-height:156px; overflow:auto; scrollbar-width:thin; scrollbar-color:#a8d4ca77 transparent; overscroll-behavior:contain }
    .jr-meter>span { font-weight:550; overflow:hidden; white-space:nowrap; text-overflow:ellipsis }
    .jr-meter small { color:#c9dad8; font-size:13px; font-weight:400 }
    .jr-meter>i,.jr-meter>i span { display:block; border-radius:8px; height:7px }
    .jr-meter>i { grid-column:1/-1; background:#e7fcff27 }
    .jr-meter>i span { background:var(--bar) }
    .jr-triad { display:grid; grid-template-columns:repeat(3,1fr); border-top:1px solid #cee6db35; padding-top:13px; margin-top:6px }
    .jr-triad>:is(div,button) { display:flex; flex-direction:column; gap:4px; align-items:center; line-height:1.28; min-width:0 }
    .jr-triad>button:hover { background:#ffffff16; border-radius:5px }
    .jr-triad> * + * { border-left:1px solid #ffffff25 }
    .jr-triad span { display:flex; gap:5px; align-items:center; color:#c4dcda; font-size:13px }
    .jr-triad b { font-size:19px; font-weight:600; color:#fff; overflow-wrap:anywhere }
    .jr-vitals { flex:1; padding:22px 24px; display:flex; flex-direction:column; gap:15px }
    .jr-label { display:flex; align-items:center; justify-content:space-between; gap:5px }
    .jr-label span { display:flex; align-items:center; gap:5px; color:#67837e; font-size:13px }
    .jr-axes,.sheet-radar-card { display:grid; place-items:center; flex:1; min-height:200px; width:100%; align-self:center }
    .jr-axes { color:var(--jr-dim); text-align:center }
    .sheet-radar-card { border:0; padding:0; margin:0; background:transparent; border-radius:0; box-shadow:none }
    .sheet-radar-head { display:none }
    .sheet-radar-svg { width:100%; height:auto; max-width:min(292px,100cqh - 530px); overflow:visible }
    .sheet-radar-ring,.sheet-radar-spoke { stroke:#adcdc4; stroke-width:.9px }
    .sheet-radar-poly { stroke:#057e6f; fill:#47b8a451 }
    .sheet-radar-dot { fill:#08786b; stroke:#fff; stroke-width:1.8 }
    .sheet-radar-label { font-size:14px; font-weight:500; fill:#526f6a }
    .sheet-radar-value { font-size:17px; font-weight:650; fill:#1d3d36 }
    .sheet-radar-value tspan { font-size:12px; font-weight:550; fill:#087368 }
    .sheet-radar-vertex.interactive:is(:hover,:focus-visible) text { fill:#008977; font-weight:700 }
    .jr-bottom { border-top:1px solid var(--jr-line); padding-top:15px; display:grid; gap:10px }
    .jr-saves { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:9px }
    .jr-saves button { height:49px; background:white; border-radius:7px; border:1px solid var(--jr-line); font-size:14px; color:var(--jr-ink) }
    .jr-saves button:hover { background:var(--jr-foam) }
    .jr-saves b { color:var(--jr-green); font-size:18px }
    .sheet-hero-variants,.entity-form-selector { width:100%; display:flex; gap:6px; align-items:center }
    .entity-form-selector span,.sheet-hero-variants>[data-sheet-action=cycle-form] { display:none }
    .entity-form-selector select { flex:1; min-width:0; padding:8px; height:40px }
  }
  & .jc-table {
    display:flex; flex-direction:column; height:100%; min-height:min(305px,60cqh); gap:19px; min-width:0;
    .jc-tools { display:flex; align-items:center; gap:10px; flex:none; position:relative; z-index:4 }
    .jc-filters { display:flex; border-radius:8px; padding:3px; background:#eff4f1; margin-right:auto; overflow:auto; scrollbar-width:thin }
    .jc-filters button { font-size:14px; font-weight:550; color:var(--jr-dim); height:33px; padding:0 13px; border-radius:6px; white-space:nowrap; flex:none }
    .jc-filters button:hover { color:var(--jr-green) }
    .jc-filters button[aria-pressed=true] { color:#00695f; background:#fff; box-shadow:0 1px 3px #164d451a,0 0 0 1px var(--jr-line) }
    .jc-filters small { font-size:12px; font-weight:500 }
    .jc-find,.jc-options>summary { display:flex; align-items:center; color:#58736f; gap:8px; border-radius:7px; border:1px solid #cfdfd8; padding:0 12px; height:39px }
    .jc-find { width:min(220px,19cqw); min-width:115px; background:#fff; flex:none }
    .jc-find:focus-within,.jc-options>summary:hover { border-color:#62a99e }
    .jc-find input { padding:0; border:0; background:none; width:100%; font-size:14px; outline:none; box-shadow:none }
    .jc-find input::placeholder { color:#728984 }
    .jc-find kbd { font-size:12px; padding:0 5px; border:1px solid var(--jr-line); background:#f6f8f6; border-radius:4px }
    .jc-options>summary { justify-content:center; width:39px; padding:0 }
    .jc-options>div { position:absolute; top:calc(100% + 6px); right:0; background:#fff; width:208px; display:grid; gap:12px;
      border-radius:10px; border:1px solid var(--jr-line); padding:14px; box-shadow:0 6px 18px #132b2720; max-height:44cqh; overflow:auto }
    .jc-options label { display:flex; align-items:center; gap:8px; flex-wrap:wrap }
    .jc-options select { width:100% }
    .jc-options label input { margin:0; accent-color:var(--jr-green) }
    .jc-options button,.jc-detail button,.jc-empty button { padding:5px 9px; border-radius:5px; color:#006f64; border:1px solid #bddbd1; background:white; font-size:13px; font-weight:550 }
    .jc-scroll { overflow:auto; flex:1; border-radius:8px 8px 0 0; overscroll-behavior:contain; scrollbar-width:thin; scroll-padding-top:40px }
    .jc-row { display:grid; grid-template-columns:minmax(180px,2.15fr) 1.1fr .9fr .86fr .9fr .95fr 1.22fr; padding:0; gap:0;
      min-height:51px; align-items:center; font-weight:500; font-size:15px; border:0; border-bottom:1px solid #e1ebe7; background:white; border-radius:0 }
    &.jc-pool .jc-row { grid-template-columns:minmax(175px,2fr) 1fr .8fr .8fr 1.33fr 1fr 1.18fr }
    .jc-row>div { display:flex; align-items:center; justify-content:center; min-width:0; padding:4px 3px; font-variant-numeric:tabular-nums }
    .jc-row>div.jc-who { justify-content:start; gap:7px; padding-left:9px }
    .jc-head { position:sticky; top:0; z-index:2; min-height:40px; background:#eff4f1; font-size:14px; font-weight:500; color:#4d6864 }
    .jc-head .jc-who>button { margin-left:13px }
    .jc-row:not(.jc-head) { cursor:pointer }
    .jc-row:not(.jc-head):hover { background:#f5faf8 }
    .jc-row.is-current:not(.jc-head) { background:#eaf5ef; box-shadow:inset 3px 0 var(--jr-green) }
    .jc-row .jc-star { flex:none; width:24px; height:30px; color:#9bb4ac }
    .jc-row .jc-star:is(:hover,[aria-pressed=true]) svg { color:#d8982a; fill:#eaae44 }
    .jc-row .jc-name { min-width:0; gap:10px; display:flex; justify-content:start; line-height:1.45; text-align:left }
    .jc-name :is(.cb-art,img) { flex:none; width:27px; height:27px; border-radius:6px; object-fit:cover }
    .jc-ink { overflow-wrap:anywhere; min-width:0 }
    .is-current .jc-name,.jc-name:hover { color:#006d62; font-weight:650 }
    .jc-tag>span { max-width:100%; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; padding:2px 9px; font-size:14px; border-radius:5px; background:#eff4f1; color:#45645e }
    .is-current .jc-tag>span { background:#d8eee5; color:#055e56 }
    .jc-class .jc-flag,.jc-class input { width:17px; height:17px; display:grid; place-items:center; border:1px solid #bcd1c8; border-radius:4px; background:#fff; margin:0; accent-color:var(--jr-green) }
    .jc-class .jc-flag[data-checked=true] { background:var(--jr-green); border-color:var(--jr-green); color:white }
    .jc-row input[type=number],.jc-row input[type=text] { width:min(66px,92%); padding:3px; text-align:center; height:32px; font-size:14px }
    .jc-row input[type=text] { width:100% }
    .jc-special { font-size:13px; color:#506a66; overflow-wrap:anywhere; text-align:center }
    .jc-row:not(.jc-head) .jc-sum button { color:#123d37; min-height:32px; min-width:36px; font-weight:700; font-size:17px }
    .jc-row:has(.jc-locked) .jc-sum button { color:#79918a }
    .jc-row.is-current .jc-sum button { color:#00776b }
    .jc-test .jc-roll { border:1px solid #b4dcd1; color:#057568; font-size:14px; height:31px; width:77px; border-radius:6px; background:white; font-weight:550 }
    .is-current .jc-test .jc-roll,.jc-test .jc-roll:hover { background:#08766a; color:#fff; border-color:#08766a }
    .jc-test .jc-locked { font-size:13px; color:#6e8780; gap:5px; white-space:nowrap }
    .jc-empty { padding:30px; display:flex; flex-wrap:wrap; align-items:center; justify-content:center; gap:10px; color:var(--jr-dim) }
    .jc-footer { flex:none; border-radius:8px; background:#f1f7f3; padding:0 16px; max-height:min(38%,240px); overflow:auto; overscroll-behavior:contain; font-size:14px; color:#425f59 }
    .jc-base { display:flex; gap:9px; align-items:center; justify-content:space-between; min-height:53px; padding:7px 0 }
    .jc-base button { color:var(--jr-green); font-size:14px; flex:none; font-weight:550; white-space:nowrap }
    .jc-base .jc-equation { color:#49635d; gap:10px; flex:0 1 auto; justify-content:start; min-width:0; flex-wrap:wrap; text-align:left; font-weight:400; white-space:normal }
    .jc-equation b { font-weight:650; overflow-wrap:anywhere }
    .jc-equation strong,.jc-equation svg { color:var(--jr-green) }
    .jc-terms { display:flex; flex-wrap:wrap; gap:10px; padding-left:13px; border-left:1px solid #c2dacf }
    .jc-terms i { font-style:normal; color:#66948d }
    .jc-detail { border-bottom:1px solid #d2e4db; display:grid; gap:7px; padding:10px 0; font-size:13px }
    .jc-detail>div { display:flex; align-items:center; gap:7px 16px; flex-wrap:wrap }
    .jc-detail p { margin:0; color:#6c6042 }
    .jc-detail .jc-muted { color:#708780 }
    .jc-detail button:last-child { margin-left:auto }
    .jc-detail .jc-danger { color:#a34e45; border-color:#e5cac8 }
  }
  @container journal (height < 800px) {
    & .jr-top { height:52px }
    & .jr-side {
      .jr-banner { padding:14px 19px; gap:8px }
      .jr-person { min-height:63px; margin:0; gap:12px }
      .jr-person .sheet-hero-avatar-wrap { width:63px; height:63px }
      .jr-person strong { font-size:26px }
      .jr-triad { margin:0; padding-top:10px }
      .jr-vitals { padding:14px 18px; gap:6px }
      .jr-bottom { padding-top:10px; gap:5px }
      .sheet-radar-svg { max-width:clamp(196px,100cqh - 426px,278px) }
      .jr-saves button { height:40px }
    }
    & > .entity-sheet-tabs { height:52px }
    & > .entity-sheet-body:has(.jc-table) { padding-block:14px }
    & .jc-table { gap:12px }
    & .jc-table .jc-row:not(.jc-head) { min-height:44px }
    & .jc-table .jc-base { min-height:43px }
  }
  @container journal (width < 1180px) {
    & .jr-side {
      .jr-banner,.jr-vitals { padding-inline:16px }
      .jr-label span { font-size:12px }
      .jr-saves { gap:5px }
      .jr-saves button { font-size:13px; gap:3px }
      .jr-saves b { font-size:16px }
    }
    & > .entity-sheet-tabs { margin-inline:16px }
    & .entity-sheet-tab { padding-inline:8px; font-size:14px }
    & > .entity-sheet-body:has(.jc-table) { padding-inline:16px }
    & .jc-table .jc-filters button { padding-inline:9px }
    & .jc-table .jc-row { font-size:14px }
    & .jc-table .jc-tag span { font-size:13px }
  }
  @container journal (width < 1010px) {
    & > :is(.entity-sheet-tabs,.entity-sheet-body,.sheet-token-drawer,.entity-classification,.sheet-approval-bar) { grid-column:1/-1 }
    & .jr-top>button[data-journal-profile] { display:inline-flex }
    & .jr-top>button[data-journal-bars] { width:31px; flex:none; padding:0 }
    & .jr-top>button[data-journal-bars] span { display:none }
    & .jr-side { display:none }
    &.is-profile .jr-side { display:flex; grid-column:1/-1; width:min(345px,100%); box-shadow:12px 0 42px #071f2240; z-index:9 }
    & .jr-side .jr-person button { display:grid; margin-left:auto; width:32px; height:32px; flex:none }
    & .jr-top { padding-inline:14px; gap:7px }
    & .jc-table .jc-find { width:min(220px,24cqw) }
  }
  @container journal (width < 740px) {
    & .jr-top { gap:5px; height:50px; padding-inline:10px }
    & .jr-top>button:is([data-sheet-mode-toggle],.jr-major,[data-journal-profile]) { padding:0 8px }
    & .jr-top>:is(.jr-perm,button[data-journal-size],button[data-journal-pin],i) { display:none }
    & .jr-top h2 { font-size:16px }
    & > .entity-sheet-tabs { margin-inline:10px; height:49px }
    & .entity-sheet-tab { font-size:14px; padding:0 9px }
    & > .entity-sheet-body:has(.jc-table) { padding:11px }
    & .jc-table {
      gap:10px;
      .jc-tools { display:grid; grid-template-columns:1fr auto; gap:7px }
      .jc-filters { grid-column:1/-1; margin-right:0; width:100% }
      .jc-filters button { flex:1 0 auto; padding-inline:8px; height:30px; font-size:13px }
      .jc-find,.jc-options>summary { width:100%; height:33px }
      .jc-options>summary { width:35px }
      .jc-row,.jc-row:not(.jc-head) { grid-template-columns:minmax(135px,2fr) .9fr .75fr .65fr .75fr .95fr 1.1fr }
      &.jc-pool .jc-row { grid-template-columns:minmax(128px,2fr) .8fr .68fr .76fr .98fr .96fr 1.1fr }
      .jc-row>div.jc-who { padding-left:4px; gap:3px }
      .jc-test .jc-roll { width:62px; font-size:13px; gap:3px }
      .jc-head { font-size:13px }
      .jc-row .jc-name { gap:5px }
      .jc-footer { padding-inline:10px }
      .jc-terms { gap:4px }
      .jc-link span { display:none }
    }
  }
  @container journal (width < 570px) {
    & .jr-top { gap:4px; padding-inline:8px }
    & .jr-top>button:is(.jr-major,[data-sheet-mode-toggle]) span { display:none }
    & .jr-top .jr-rule { font-size:11px; padding:2px 4px }
    & .jr-top>svg { display:none }
    & .jc-table {
      .jc-row,.jc-row:not(.jc-head),&.jc-pool .jc-row { grid-template-columns:minmax(100px,1fr) 42px 42px 55px 66px }
      .jc-row>div:is(.jc-tag,.jc-extra,.jc-special) { display:none }
      &.jc-pool .jc-row>div.jc-extra { display:flex }
      .jc-row:not(.jc-head) { min-height:47px }
      .jc-row .jc-name { font-size:13px }
      .jc-row .jc-sum button { font-size:14px }
      .jc-row .jc-name :is(img,.cb-art) { height:22px; width:22px }
      .jc-head .jc-who button { margin-left:5px }
      .jc-base .jc-equation { gap:5px; font-size:13px }
      .jc-terms { order:5; width:100%; border:0; padding:0; gap:2px; font-size:12px }
      .jc-detail { font-size:12px }
      .jc-footer { max-height:37% }
      .jc-tools { gap:5px }
      .jc-filters button { padding-inline:6px }
    }
    &[data-sheet-interaction-mode=edit] .jc-table {
      .jc-row,.jc-row:not(.jc-head),&.jc-pool .jc-row { grid-template-columns:minmax(94px,1fr) 44px 52px 48px 60px }
      .jc-row :is(input[type=number],input[type=text]) { width:100%; font-size:13px }
      .jc-row input[type=number]::-webkit-inner-spin-button { appearance:none }
      .jc-row:not(.jc-head)>div.jc-extra,.jc-row:not(.jc-head)>div.jc-special { display:flex; grid-column:1/-1; grid-row:2; padding:0 8px 5px; gap:6px; justify-content:end }
      &.jc-pool .jc-row:not(.jc-head)>div.jc-extra { grid-column:auto; grid-row:auto; padding:4px 3px }
      &:not(.jc-pool) .jc-row .jc-extra::before { content:'杂项' }
      &:not(.jc-pool) .jc-row .jc-extra input { width:67px }
      &.jc-pool .jc-row .jc-special::before { content:'专业'; flex:none }
    }
  }
  @container journal (width < 345px) {
    & .jr-top>button[data-journal-profile] span { display:none }
    & .jc-table .jc-row .jc-name :is(.cb-art,img,.icon-badge) { display:none }
    & .jc-table .jc-row .jc-star { width:19px }
    & .jc-table .jc-row>div.jc-who { padding-left:2px }
    & .jc-table .jc-row,.jc-table .jc-row:not(.jc-head),.jc-table.jc-pool .jc-row { grid-template-columns:minmax(85px,1fr) 34px 38px 48px 61px }
    &[data-sheet-interaction-mode=edit] .jc-table {
      .jc-row,.jc-row:not(.jc-head),&.jc-pool .jc-row { grid-template-columns:minmax(76px,1fr) 38px 42px 46px 58px }
    }
    & .jc-table.jc-pool .jc-filters button { padding-inline:3px; font-size:12px; gap:3px }
    & .jc-table .jc-test button svg { display:none }
    & .jc-table .jc-head { font-size:12px }
  }
}`;

export function installJournalStyle(doc) {
  if (doc.getElementById('rpgmap-journal-style')) return;
  const style=doc.createElement('style');
  style.id='rpgmap-journal-style';
  style.textContent=journalStyle;
  doc.head.append(style);
}
