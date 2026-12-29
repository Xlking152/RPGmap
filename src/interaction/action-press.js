// A long touch exposes the accessible label while pressed. Ignore the
// compatibility click on release, including a native <summary> toggle.
export function guardMapPress(root) {
  let start,pressed,timer;
  const release=()=>{
    clearTimeout(timer);
    pressed?.removeAttribute('data-held');
    pressed=null;
  };
  root.addEventListener('pointerdown',e=>{
    release();
    start=e.pointerType==='touch'?e.timeStamp:undefined;
    if(start!=null){
      pressed=e.target?.closest('button,summary');
      if(pressed)timer=setTimeout(()=>pressed.setAttribute('data-held',''),450);
    }
  },true);
  root.addEventListener('pointerup',release,true);
  root.addEventListener('pointercancel',release,true);
  root.addEventListener('contextmenu',e=>{
    if(start!=null)e.preventDefault();
  },true);
  root.addEventListener('click',e=>{
    if(e.detail && e.timeStamp-start>=450){
      e.preventDefault();
      e.stopImmediatePropagation();
    }
    start=undefined;
  },true);
}
