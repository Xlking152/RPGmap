import { bindCardDialog } from './context.js';

export function readerWindow(node,api,signal) {
  const doc=node.ownerDocument, win=doc.defaultView;
  const title=node.querySelector('.rb-title');
  let drag;
  function move(left,top) {
    const x=Math.max(0,Math.min(left,win.innerWidth-node.offsetWidth));
    const y=Math.max(0,Math.min(top,win.innerHeight-node.offsetHeight));
    node.style.setProperty('--rb-x',Math.round(x)+'px');
    node.style.setProperty('--rb-y',Math.round(y)+'px');
    node.classList.add('rb-moved');
  }
  function reset() {
    node.classList.remove('rb-moved');
    node.style.removeProperty('--rb-x');
    node.style.removeProperty('--rb-y');
  }
  title.addEventListener('pointerdown',e=>{
    if (!e.isPrimary || e.button!==0 || e.target.closest('button') || node.classList.contains('rb-max')) return;
    const box=node.getBoundingClientRect();
    drag={x:e.clientX-box.left,y:e.clientY-box.top};
    title.setPointerCapture(e.pointerId);
  });
  title.addEventListener('pointermove',e=>{
    if (drag && title.hasPointerCapture(e.pointerId)) move(e.clientX-drag.x,e.clientY-drag.y);
  });
  title.addEventListener('lostpointercapture',()=>{drag=null;});
  title.addEventListener('dblclick',e=>{if (!e.target.closest('button')) reset();});
  win.addEventListener('resize',()=>{
    if (!node.classList.contains('rb-moved')) return;
    const {left,top}=node.getBoundingClientRect();
    move(left,top);
  },{signal});
  bindCardDialog(node,api);
  doc.body.append(node);
  node.showModal();
  return button=>{
    const pin=button.dataset.rb==='float';
    const value=node.classList.toggle(pin?'rb-float':'rb-max');
    if (pin) {
      node.close();
      if (value) node.show();
      else node.showModal();
    } else reset();
    button.setAttribute('aria-pressed',String(value));
    button.title=pin ? (value?'恢复独立阅读':'浮动窗口，可同时操作地图') : (value?'还原窗口':'最大化');
    button.setAttribute('aria-label',button.title);
    button.focus({preventScroll:true});
  };
}
