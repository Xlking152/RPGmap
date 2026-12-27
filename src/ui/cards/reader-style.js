// Kept with the lazy reader so the map and compact card lists do not install its styles.
export const readerStyle = `
dialog.rc-book{
  --rb-teal:var(--play-green);--rb-deep:var(--play-deep);--rb-ink:var(--play-ink);--rb-slate:var(--play-muted);--rb-line:var(--play-line);
  --rb-ivory:#fffefa;--rb-wash:#f8faf7;--rb-serif:"Noto Serif SC","Source Han Serif SC","Songti SC","SimSun",serif;
  --rb-pad:38px;--rb-gutter:40px;--rb-scale:1;
  box-sizing:border-box;position:fixed;inset:0;max-height:none;max-width:none;
  width:min(1138px,calc(100vw - 40px));height:min(835px,calc(100dvh - 48px));
  margin:auto;padding:0;border:1px solid #cfdad4;border-radius:16px;overflow:hidden;
  background:white;color:var(--rb-ink);color-scheme:light;
  box-shadow:var(--play-shadow);outline:none;
  font:450 16px/1.48 var(--play-font);
  font-variant-numeric:tabular-nums;text-rendering:optimizeLegibility;overflow-wrap:anywhere;
  grid-template-rows:62px 134px 55px minmax(0,1fr) 77px;
}
dialog.rc-book[open]{display:grid}
dialog.rc-book::backdrop{background:var(--play-shade);backdrop-filter:var(--play-blur)}
dialog.rc-book.rb-float{z-index:15000;box-shadow:0 12px 44px #102f2750,0 0 0 1px #93bab0}
dialog.rc-book.rb-moved{inset:var(--rb-y) auto auto var(--rb-x);margin:0}
dialog.rc-book.rb-max{width:100vw;height:100dvh;border-radius:0;border:0}
.rc-book *{box-sizing:border-box;scrollbar-width:thin;scrollbar-color:#c0cfc7 transparent;min-width:0}
.rc-book :is(h1,h2,h3,h4,p,dl,dt,dd,figure,ol){margin:0;padding:0}
.rc-book h2,.rc-book h3{color:inherit;font-size:18px;font-weight:660;line-height:1.45}
.rc-book h4{font-size:15px;font-weight:640}
.rc-book :is(button,select){cursor:pointer;font:inherit;line-height:1.35;color:inherit;background:none;box-shadow:none;min-height:0;max-width:100%;letter-spacing:normal}
.rc-book button{display:inline-flex;align-items:center;justify-content:center;gap:8px;margin:0;padding:0;border:0;border-radius:7px;white-space:nowrap}
.rc-book button:hover:not(:disabled){background:#eaf3ee;color:var(--rb-teal)}
.rc-book button:disabled{opacity:.42;cursor:default}
.rc-book :focus-visible{outline:2px solid #159785;outline-offset:-2px}
.rc-book .ui-icon{display:block;flex:none;stroke-width:1.7}
.rc-book .rb-tool{height:34px;width:34px}
.rb-title,.rb-tools,.rb-hero,.rb-names,.rb-descriptors,.rb-mode,.rb-tabs,.rb-footer,.rb-actions,.rb-owner,.rb-pill,.rb-book,.rb-subtitle{display:flex;align-items:center}
.rb-title{padding:0 17px 0 24px;gap:10px;cursor:move;touch-action:none;user-select:none;background:var(--play-paper);border-bottom:1px solid var(--rb-line)}
.rb-title>.ui-icon{color:var(--rb-teal)}
.rb-title h2{font-size:19px;letter-spacing:.45px;white-space:nowrap}
.rb-title>.rb-pill{margin-left:2px}
.rb-pill{width:fit-content;max-width:100%;gap:5px;border-radius:5px;padding:3px 8px;min-height:25px;line-height:1.4;font-size:13px;font-weight:560;background:#eef3ef;color:var(--rb-slate)}
.rb-tools{gap:4px;margin-left:auto;color:var(--rb-slate)}
.rb-tools>span{display:flex}
.rb-tools>i{height:19px;border-left:1px solid var(--rb-line);margin:0 9px}
.rb-tools button[aria-pressed=true]{color:var(--rb-teal);background:#e3f2ec}
.rb-tools [data-rb=star][aria-pressed=true]{color:#dd9826;background:transparent}
.rb-tools [data-rb=star][aria-pressed=true] svg{fill:#efaa3c}
.rb-hero{gap:24px;padding:0 36px;background:linear-gradient(112deg,#fffcf6 0%,#fff 47%,#f7faf6)}
.rb-art{display:grid;flex:none;width:94px;aspect-ratio:1;overflow:hidden;border-radius:14px;box-shadow:0 2px 7px #6d4b2f30,0 0 0 2px #fffaf2,0 0 0 3px #c8aa77}
.rb-art>:is(img,span){width:100%;height:100%;max-width:100%;object-fit:cover}
.rb-meta{flex:1}
.rb-names{gap:15px}
.rb-names h1{font:750 35px/1.45 var(--rb-serif);letter-spacing:1.6px}
.rb-names em{font:italic 22px/1.4 Georgia,serif;color:#806a50;margin-top:8px}
.rb-names>*,.rb-book span,.rb-owner b,.rb-owner small,.rb-title .rb-pill,.rb-descriptors>.rb-pill{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.rb-descriptors{gap:8px;color:var(--rb-slate);font-size:14px;margin-top:6px}
.rb-descriptors>.rb-pill{display:flex;white-space:nowrap;flex-shrink:0;max-width:25%}
.rb-level{background:#f1eaf7;color:#76509b}
.rb-heat{background:#fcebe6;color:#bd4926}
.rb-book{gap:8px;height:16px;margin-left:4px;border-left:1px solid var(--rb-line);padding-left:12px}
.rb-mode,.rc-book .rb-state{flex:none;gap:7px;color:var(--rb-teal);font-size:15px;font-weight:590}
.rc-book .rb-muted{color:var(--rb-slate)}
.rb-tabs{padding:0 34px;gap:39px;border-block:1px solid var(--rb-line);user-select:none}
.rc-book .rb-tabs button{position:relative;height:100%;padding-inline:4px;color:var(--rb-slate);font-weight:560;border-radius:0}
.rc-book .rb-tabs [aria-selected=true]{color:var(--rb-teal);font-weight:650}
.rb-tabs [aria-selected=true]::after{content:'';position:absolute;inset:auto 0 -1px;background:currentColor;height:3px;border-radius:3px 3px 0 0}
.rb-page{min-height:0;overflow:auto;overscroll-behavior:contain;position:relative}
.rb-footer{padding:0 30px;gap:17px;background:var(--play-paper);border-top:1px solid var(--rb-line)}
.rb-owner{gap:11px;font-size:15px}
.rb-owner>span,.rb-piece{display:grid;place-items:center;width:39px;aspect-ratio:1;border-radius:50%;overflow:hidden;background:#dfeee6;color:var(--rb-deep);font-weight:630;flex:none}
.rb-owner img,.rb-piece img{width:100%;height:100%;object-fit:cover}
.rb-owner small{color:var(--rb-slate);font-size:13px}
.rc-book .rb-state{padding:5px 0 5px 17px;position:relative}
.rb-state::before{content:'';position:absolute;left:0;top:5px;bottom:5px;border-left:1px solid var(--rb-line)}
.rb-actions{margin-left:auto;gap:14px;flex:none}
.rc-book :is(.rb-outline,.rb-main),.rb-related button{background:white;border:1px solid #d1ded7;font-weight:550;color:#314848;box-shadow:0 1px 2px #182f2510;padding:0 20px;min-height:44px}
.rc-book .rb-main{color:white;font-weight:620;background:var(--rb-teal);border-color:var(--rb-teal)}
.rc-book .rb-main:hover:not(:disabled){color:white;background:var(--rb-deep)}
.rb-toast:not(:empty){position:absolute;bottom:84px;left:50%;transform:translateX(-50%);color:white;background:#183e38;font-size:14px;padding:9px 18px;border-radius:8px;box-shadow:0 4px 16px #16312b30;pointer-events:none;z-index:3}
.rb-note{display:flex;gap:10px;align-items:center;padding:12px 14px;border-radius:7px;font-size:14px;color:#416155;background:#eef5f2;white-space:pre-line}
.rb-note.rb-warn{color:#8b5825;background:#fcf4df}
.rb-origin{display:grid;height:100%;grid-template-columns:minmax(0,1fr) 321px;grid-template-rows:auto minmax(0,1fr) auto auto;background:linear-gradient(115deg,#fdfbf5,#fffefa 75%)}
.rb-origin>.rc-face{display:contents}
.rb-paper-title{grid-column:1;grid-row:1;padding:23px var(--rb-pad) 15px;display:flex;align-items:center;color:#4d4636;gap:5px}
.rb-paper-title>span:first-child{color:#ab773b;margin-right:5px;font:22px/1 Georgia,serif}
.rb-paper-title h3{font:720 19px/1.45 var(--rb-serif);letter-spacing:.9px}
.rb-paper-title i{display:block;height:1px;flex:1;margin:0 15px;background:linear-gradient(90deg,#d4c6a8,#e7e1d3)}
.rb-paper-title .rb-tool{width:24px;height:24px;color:#846c4e}
.rb-paper-title .rb-tool svg{width:14px}
.rb-sample{font:17px Georgia;color:#776044}
.rb-scroll{grid-column:1;grid-row:2/4;min-height:0;overflow:auto;margin:0 calc(var(--rb-pad) - 17px) 13px var(--rb-pad);padding-right:17px;overscroll-behavior:contain}
.rb-prose{font:500 var(--rb-serif-size,18px)/1.9 var(--rb-serif);text-align:justify;letter-spacing:.32px;color:#353931;white-space:pre-wrap;user-select:text}
.rb-prose>span{display:block}
.rb-prose .rb-domain{display:inline-block;padding:0 5px 0 8px;margin-right:7px;vertical-align:.1em;font-size:.8em;line-height:1.65;background:#f6efdf;color:#866033;border:1px solid #e8d7b7;border-radius:5px}
.rb-prose span+span,.rb-prose+.rb-prose,.rb-prose+.rb-note{margin-top:12px}
.rb-supplement{margin-top:20px}
.rb-scroll h4{margin-bottom:10px;color:#625640}
.rb-reference{display:flex;align-items:center;gap:9px;color:#716b58;font-size:13px;border-top:1px solid #e3ddcc;padding-top:12px;margin:0 var(--rb-pad) 18px;grid-column:1;grid-row:4;align-self:end}
.rb-reference>div{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.rb-reference i{color:#ada48b;margin-inline:9px;font-style:normal}
.rb-reference small{margin-left:12px;color:#7f7969;font-size:12px}
.rb-reference button{color:#27685b;gap:3px;flex:none;margin-left:auto;flex-direction:row-reverse;padding:2px 0}
.rb-reference .ui-icon{width:15px}
.rb-aside,.rb-related{grid-column:2;border-left:1px solid #e4e8df;background:var(--rb-wash);padding-inline:27px;overflow:auto}
.rb-aside{grid-row:1/3;padding-top:28px;min-height:0;margin-bottom:0}
.rb-origin .rb-aside h3{margin:0 0 9px;font-size:18px}
.rb-origin .rb-aside dl{gap:0}
.rb-origin .rb-aside dl>div,.rb-summary dl>div{min-height:43px;padding:6px 0;border-bottom:1px solid #e1e8e2;display:flex;align-items:center;gap:10px;justify-content:space-between;font-size:14px}
.rb-origin .rb-aside dt,.rb-summary dt{display:flex;align-items:center;gap:8px;font-size:14px;color:var(--rb-slate);font-weight:450;flex:none}
.rb-aside svg{color:#557a71}
.rb-aside dd,.rb-summary dd{font-weight:550;text-align:right;white-space:pre-line}
.rb-related{grid-row:3/5;padding-block:16px 20px}
.rb-related h4{margin-bottom:10px}
.rb-related>div{display:flex;gap:10px;flex-wrap:wrap}
.rb-related button{font-size:13.5px;color:#236d60;min-height:33px;padding:0 11px;border-radius:6px}

.rb-effects{display:grid;grid-template-columns:minmax(0,44%) minmax(0,1fr);gap:var(--rb-gutter);align-items:center;min-height:100%;padding:22px var(--rb-gutter)}
.rc-book .rb-chart,.rb-summary{background:#f4f7f3;border:1px solid var(--rb-line);border-radius:10px;padding:24px}
.rb-chart>div{position:relative;background:linear-gradient(#71908720 1px,transparent 1px),linear-gradient(90deg,#71908720 1px,transparent 1px),#fcfdfb;background-size:7.264% 9.804%;background-position:50% 50%;border:1px solid #d9e4dc;border-radius:6px;overflow:hidden}
.rb-chart>div>svg{width:100%;display:block}
.rb-chart figcaption{display:flex;align-items:center;justify-content:space-between;margin-top:15px}
.rb-chart figcaption span{color:var(--rb-slate);font-size:14px}
.rb-piece{width:9.3%;position:absolute;transform:translate(-50%,-50%);box-shadow:0 0 0 2px #ca6540,0 1px 3px #0002;background:#f9e8d7;color:#994a23}
.rb-piece.rb-start{box-shadow:0 0 0 2px #0e7560;background:#dfeee6;color:var(--rb-deep)}
.rb-sequence h3,.rb-summary h3{margin-bottom:20px}
.rb-summary dd{max-width:65%}
.rb-sequence li{display:flex;gap:13px;min-height:78px;position:relative;padding-bottom:15px}
.rb-sequence li>span{display:grid;place-items:center;background:#e6f4ed;border:1px solid #c9e7da;color:var(--rb-teal);font:600 16px "Segoe UI",sans-serif;height:30px;width:30px;border-radius:50%;flex:none}
.rb-sequence li:not(:last-child)::before{content:"";width:1px;position:absolute;left:15px;top:34px;bottom:4px;background:#d5e7dd}
.rb-sequence b{font-size:16px;font-weight:620}
.rb-sequence p{color:var(--rb-slate);font-size:15px;white-space:pre-line;margin-top:3px}
.rb-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;text-align:center;padding:30px;min-height:100%;color:var(--rb-slate)}
.rb-empty>.ui-icon{color:var(--rb-teal)}
.rb-empty p{line-height:1.8}
.rb-apply{padding:31px var(--rb-gutter) 20px}
.rb-subtitle{gap:16px;flex-wrap:wrap;justify-content:space-between}
.rb-subtitle h3{margin-right:auto}
.rb-subtitle .rb-pill{padding:5px 10px;gap:6px}
.rb-calc{color:var(--rb-teal);background:#e7f4ed}
.rb-choice{display:flex;align-items:center;gap:8px;font-size:14px}
.rb-choice select{max-width:235px;border-radius:6px;border:1px solid #d2ddd8;min-height:34px;padding:4px 10px;background:white}
.rb-apply>.rb-note{margin:15px 0}
.rb-metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:17px;margin:23px 0 20px}
.rb-metrics>div{border:1px solid var(--rb-line);border-radius:10px;background:linear-gradient(135deg,#f9fbf8,#f3f8f5);display:flex;flex-direction:column;gap:3px;padding:19px 23px}
.rb-metrics span{font-size:15px;font-weight:580;display:flex;align-items:center;gap:8px}
.rb-metrics b{font:650 32px/1.43 "Segoe UI","Microsoft YaHei",sans-serif;color:var(--rb-teal)}
.rb-metrics .ui-icon{color:#438a7b}
.rb-metrics>div.rb-offense :is(b,svg){color:#b95129}
.rb-metrics small{font-size:14px;color:var(--rb-slate)}
.rb-ledger>div{display:grid;grid-template-columns:minmax(115px,1fr) minmax(0,1.85fr) minmax(0,1fr);align-items:center;gap:10px;min-height:59px;padding:10px 0;border-bottom:1px solid var(--rb-line)}
.rb-ledger dt{display:flex;align-items:center;gap:15px;color:var(--rb-slate)}
.rb-ledger .ui-icon{color:var(--rb-teal)}
.rb-ledger dd{font-weight:550;white-space:pre-line}
.rb-ledger dd:last-child{font-weight:480;text-align:right;color:var(--rb-deep);font-size:14px}
.rb-ledger dd:has(+dd:empty){grid-column:2/-1}
.rb-ledger dd:empty{display:none}
.rb-ledger:has(>div:nth-child(5))>div{min-height:48px;padding-block:7px}
.rb-settings{display:grid;grid-template-columns:285px minmax(0,1fr);height:100%}
.rb-settings>aside{background:#f7faf6;border-right:1px solid var(--rb-line);padding:30px 23px;overflow:auto}
.rb-settings aside h3{margin:0 0 20px 11px}
.rb-settings nav{display:grid;gap:7px}
.rb-settings button{padding:12px 14px;justify-content:flex-start;gap:12px;color:var(--rb-slate);font-size:16px}
.rb-settings button[aria-pressed=true]{background:#e2f1ea;color:var(--rb-teal);font-weight:620}
.rb-settings section{padding:31px var(--rb-gutter);overflow:auto}
.rb-settings .rb-fields{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:19px 22px;margin:25px 0}
.rb-fields dt{margin-bottom:7px;color:var(--rb-slate);font-size:14px}
.rb-fields dd{display:flex;align-items:center;min-height:43px;padding:9px 15px;border-radius:7px;border:1px solid #d2ddd8;font-size:15px;background:white;gap:8px;white-space:pre-wrap;user-select:text}
@media(max-height:879px),(max-width:970px) {
 dialog.rc-book{--rb-pad:25px;--rb-gutter:26px;grid-template-rows:47px 96px 46px minmax(0,1fr) 60px;height:min(835px,calc(100dvh - 24px))}
 .rb-title h2{font-size:17px}
 .rb-hero{padding-inline:28px;gap:20px}
 .rb-art{width:68px;border-radius:10px}
 .rb-names h1{font-size:27px}
 .rb-names em{font-size:19px;margin:2px 0 0}
 .rb-descriptors{margin-top:2px}
 .rb-tabs{padding:0 24px;gap:28px}
 .rb-footer{padding-inline:24px}
 .rb-owner>span{width:34px}
 .rc-book :is(.rb-outline,.rb-main){font-size:15px;min-height:38px}
 .rb-origin{grid-template-columns:minmax(0,1fr) 292px}
 .rb-paper-title{padding-block:16px 10px}
 .rb-reference{margin-bottom:12px;padding-top:8px}
 .rb-aside,.rb-related{padding-inline:20px}
 .rb-aside{padding-top:16px}
 .rb-origin .rb-aside dl>div{min-height:36px;padding:5px 0}
 .rb-related{padding-block:10px 15px}
 .rb-related h4{margin-bottom:7px}
 .rb-effects{padding-block:18px}
 .rc-book .rb-chart{padding:17px}
 .rb-sequence h3{margin-bottom:13px}
 .rb-sequence li{min-height:69px}
 .rb-apply,.rb-settings section{padding-block:20px}
 .rb-metrics{margin:15px 0 10px;gap:12px}
 .rb-metrics>div{padding:12px 17px}
 .rb-ledger>div{min-height:49px}
 .rb-ledger:has(>div:nth-child(5))>div{min-height:42px}
 .rb-settings{grid-template-columns:222px minmax(0,1fr)}
 .rb-settings>aside{padding:22px 13px}
 .rb-settings .rb-fields{gap:13px 17px;margin:15px 0}
 .rb-fields dd{min-height:38px;padding:6px 12px}
 .rb-note{padding:10px 13px}
}
@media(max-width:780px) {
 dialog.rc-book{width:calc(100vw - 12px);height:calc(100dvh - 12px);--rb-pad:18px;--rb-gutter:18px;grid-template-rows:45px 92px 44px minmax(0,1fr) auto;border-radius:12px}
 .rb-title{padding:0 8px 0 14px;gap:6px}
 .rb-title h2{font-size:16px}
 .rb-tools{gap:1px}
 .rb-tools>i{margin:0 4px}
 .rc-book .rb-tool{width:30px;height:30px}
 .rb-hero{padding-inline:18px;gap:14px}
 .rb-art{width:62px}
 .rb-names{gap:9px}
 .rb-names h1{font-size:24px}
 .rb-names em{font-size:17px}
 .rb-descriptors{gap:5px}
 .rb-descriptors .rb-pill{font-size:12px;padding:2px 5px;min-height:22px}
 .rb-tabs{padding:0 8px;gap:0;justify-content:space-around}
 .rc-book .rb-tabs button{font-size:14px;gap:4px}
 .rb-origin,.rb-effects,.rb-settings{display:flex;flex-direction:column;align-items:stretch;height:auto;min-height:100%}
 .rb-origin>.rc-face{display:contents}
 .rb-scroll{overflow:visible;margin:0 var(--rb-pad) 14px;padding-right:0;flex:1}
 .rb-reference{align-self:stretch;order:1}
 .rb-aside,.rb-related{order:2;border:0;overflow:visible}
 .rb-aside{border-top:1px solid var(--rb-line)}
 .rb-footer{padding:9px 13px;gap:8px;flex-wrap:wrap;min-height:58px}
 .rb-actions{gap:7px}
 .rc-book :is(.rb-outline,.rb-main){padding:0 11px;min-height:37px;font-size:14px;gap:5px}
 .rc-book .rb-chart{max-width:435px;width:100%;align-self:center;padding:14px}
 .rb-settings>aside{padding:9px 12px;flex:none;border:0}
 .rb-settings aside h3{display:none}
 .rb-settings nav{display:flex;flex-wrap:wrap;gap:3px}
 .rb-settings button{padding:8px;font-size:14px;gap:5px}
 .rb-settings section{overflow:visible}
 .rb-settings .rb-fields{gap:12px}
 .rb-metrics{grid-template-columns:repeat(auto-fit,minmax(142px,1fr))}
 .rb-subtitle{gap:9px}
 .rb-metrics b{font-size:26px}
 .rb-ledger>div{font-size:14px;grid-template-columns:97px minmax(0,1fr) auto}
 .rb-ledger dt{gap:7px}
 .rb-ledger dd:last-child{max-width:115px}
}
@media(max-width:560px) {
 .rb-title .rb-pill,.rb-mode,.rb-descriptors .rb-book,.rb-tabs .ui-icon,.rb-tools>i{display:none}
 .rb-title>.ui-icon{width:18px}
 .rb-tools .rb-tool{width:29px}
 .rb-names h1{font-size:22px;letter-spacing:.4px}
 .rb-meta{overflow:hidden}
 .rb-descriptors>.rb-pill{max-width:38%}
 .rb-reference small{display:block;overflow:hidden;text-overflow:ellipsis}
 .rb-owner{font-size:14px}
 .rb-owner>span{width:29px}
 .rb-footer{gap:5px 10px}
 .rb-footer .rb-owner{max-width:59%}
 .rb-owner small{display:none}
 .rb-footer .rb-actions{width:100%;margin:auto;justify-content:flex-end}
 .rb-actions button{flex:1;padding-inline:5px}
 .rb-actions .ui-icon{display:none}
 .rb-actions button:first-child:nth-last-child(3){flex:.6}
 .rb-state{font-size:13px}
 .rb-chart figcaption{font-size:14px}
 .rb-metrics{display:flex;flex-direction:column;gap:8px}
 .rb-metrics>div{display:grid;grid-template-columns:1fr auto;align-items:center;padding:10px 14px}
 .rb-metrics small{grid-column:1/-1}
 .rb-ledger>div{grid-template-columns:96px 1fr;gap:4px}
 .rb-ledger dd:last-child{grid-column:2;text-align:left;max-width:none}
 .rb-subtitle .rb-pill{font-size:12px}
 .rb-settings .rb-fields{grid-template-columns:1fr}
 .rb-toast:not(:empty){width:max-content;max-width:92%;bottom:100px}
}
@media(max-height:570px) {
 dialog.rc-book{grid-template-rows:39px 62px 38px minmax(0,1fr) auto}
 .rb-hero{gap:12px;padding-inline:18px}.rb-art{width:43px;border-radius:7px}
 .rb-names h1{font-size:20px}.rb-names em{font-size:15px}
 .rb-descriptors .rb-pill{min-height:18px;padding-block:0;font-size:12px}
 .rb-origin{height:auto;min-height:100%;grid-template-rows:auto 1fr auto auto}
 .rb-footer{padding-block:5px}
 .rb-settings{height:auto;min-height:100%}
}
`;
