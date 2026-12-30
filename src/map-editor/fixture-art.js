// Small map-space glyphs. The editor creates SVG elements and the validated
// package painter serialises exactly the same primitives.
export function fixtureMarkup(fixture,points,down,resolve) {
  let svg='';
  drawFixture(fixture,points,(tag,attrs)=>{
    svg+='<'+tag+' '+Object.entries(attrs).map(([k,v])=>k+'="'+v+'"').join(' ')+'/>';
  },down,resolve);
  return svg;
}

export function drawFixture(o,points,add,down=false,resolve) {
  if (o.texture && resolve) {
    const light = o.kind==='light';
    const href=resolve((light ? !o.lit : down) && o.alternate || o.texture);
    if (light) {
      const size=o.size || (o.preset==='campfire' ? .84 : .42);
      add('image',{href,x:o.at[0]-size/2,y:o.at[1]-size/2,width:size,height:size});
    } else {
      // Both views share an axis. The clear high landing is always the
      // right end in the source picture, even when viewed from upstairs.
      const [x,y]=o.start, dx=o.end[0]-x,dy=o.end[1]-y;
      add('image',{href,x:0,y:-o.width/2,width:Math.hypot(dx,dy),height:o.width,
        preserveAspectRatio:'none',transform:'translate('+x+' '+y+') rotate('+Math.atan2(dy,dx)*180/Math.PI+')'});
    }
    return;
  }
  if (o.kind==='light') {
    const [cx,cy] = o.at, r = o.preset==='campfire' ? .4 : .2;
    add('circle',{ cx,cy,r, fill:'#49382a',stroke:'#e4ce9a','stroke-width':.055 });
    add('path',{ d:'M'+(cx-r*.6)+' '+cy+'Q'+cx+' '+(cy-r*.45)+' '+cx+' '+(cy-r*1.3)+
      'Q'+(cx+r*1.4)+' '+(cy+r*.7)+' '+cx+' '+(cy+r*.65)+'Q'+(cx-r*.7)+' '+(cy+r*.6)+' '+(cx-r*.6)+' '+cy,
      fill:o.lit ? o.color : '#908678' });
    return;
  }
  if (down) {
    points = [points[1],points[0],points[3],points[2]];
    o = {...o,start:o.end,end:o.start};
  }
  add('polygon',{points:points.join(' '),fill:down ? '#604b3b' : o.disabled ? '#7d7b72' : '#a67f55',stroke:'none'});
  const [a,b,c,d] = points;
  add('path',{d:'M'+a+'L'+b+'M'+d+'L'+c,fill:'none',stroke:'#584531','stroke-width':.07});
  const at = (p,q,t) => p.map((v,i) => v+(q[i]-v)*t);
  const line = t => 'M'+at(a,b,t)+'L'+at(d,c,t);
  add('path',{d:Array.from({length:7},(_,i) => line((i+1)/8)).join(''),stroke:'#5a432e','stroke-width':.067});
  add('path',{d:Array.from({length:7},(_,i) => line((i+1)/8-.028)).join(''),stroke:down ? '#967457' : '#ebd3a1','stroke-width':.046});
  add('path',{d:'M'+at(o.start,o.end,.16)+'L'+at(o.start,o.end,.82)+'M'+at(at(a,b,.63),at(d,c,.63),.35)+
    'L'+at(o.start,o.end,.82)+'L'+at(at(a,b,.63),at(d,c,.63),.65),stroke:'#fff7d1',fill:'none','stroke-width':.085});
}
