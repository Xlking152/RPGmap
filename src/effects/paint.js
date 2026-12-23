const tau = Math.PI * 2;
const colors = {
  fire: ['#ff4314','#ffcb53'], ice: ['#1885ee','#86faff'], bolt: ['#4640ff','#8aeaff'],
  arcane: ['#8932ef','#efabff'], heal: ['#06965b','#89ffb9'],
  slash: ['#ed482d','#fff0ac'], impact: ['#d07832','#ffdc95'],
};

// Equal angular coverage even with very few sparks. Reuse the same launch
// vectors every frame so trajectories stay continuous across dropped frames.
const sparks = Array.from({ length:16 }, (_,i) => {
  const angle = i * 2.39996;
  const speed = .7 + (i * 7 % 11) / 11;
  return [speed*Math.cos(angle), speed*Math.sin(angle), i%3];
});

export function createPainter(doc, ctx) {
  const sprites = new Map();
  function glow(kind, x,y, radius) {
    if (!sprites.has(kind)) {
      const canvas = doc.createElement('canvas');
      canvas.width = canvas.height = 96;
      // Keep only this tiny, repeatedly sampled sprite CPU-backed. Preparing
      // its first gradient on the GPU can stall the first hit in Chromium.
      const c = canvas.getContext('2d', { willReadFrequently:true });
      const gradient = c.createRadialGradient(48,48,0,48,48,48);
      gradient.addColorStop(0, '#ffffef');
      gradient.addColorStop(.16, colors[kind][1]+'df');
      gradient.addColorStop(.42, colors[kind][0]+'99');
      gradient.addColorStop(1, colors[kind][0]+'00');
      c.fillStyle = gradient;
      c.fillRect(0,0,96,96);
      sprites.set(kind, canvas);
    }
    ctx.drawImage(sprites.get(kind), x-radius,y-radius,radius*2,radius*2);
  }
  function line(tone, width) {
    ctx.strokeStyle = tone;
    ctx.lineWidth = width;
    ctx.stroke();
  }
  function circle(r, tone, width, start=0, angle=tau) {
    ctx.beginPath();
    ctx.arc(0,0,r,start,start+angle);
    line(tone, width);
  }
  function ray(x,y) {
    ctx.moveTo(0,0);
    ctx.lineTo(x,y);
  }
  function bolt(x,y, time) {
    ctx.beginPath();
    ctx.moveTo(x,y);
    const phase = Math.floor(time / 45);
    for (let i=1; i<12; i++) {
      const u = 1-i/12;
      const a = x*u + Math.cos(i*5+phase)*10, b = y*u + Math.sin(i*3+phase)*12;
      ctx.lineTo(a,b);
      if (i%3 === 0) {
        ctx.lineTo(a+16,b-6);
        ctx.lineTo(a+21,b-25);
        ctx.moveTo(a,b);
      }
    }
    ctx.lineTo(0,0);
    line('#4840ed72', 10);
    line('#67aaff', 3.5);
    line('#faffff', 1.6);
  }

  return function paint({ kind, point, from, ring, crit }, project, time, count) {
    const end = project(point);
    const [dark, light] = colors[kind];
    const travel = from ? (kind === 'bolt' ? 90 : 290) : 0;
    const p = Math.max(0,(time-travel)/(920-travel));
    const fade = 1-p*p;
    const advance = 1-(1-p)**3;
    const r = (crit ? 46 : 34)*(.38+.78*advance);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (ring) {
      ctx.beginPath();
      for (const vertex of ring) {
        const pos = project(vertex);
        ctx.lineTo(pos.x,pos.y);
      }
      ctx.closePath();
      ctx.globalAlpha = .24 * (1-p);
      ctx.fillStyle = dark;
      ctx.fill();
      ctx.globalAlpha = fade;
      line(dark+'7f', 8);
      line(light, 1.8);
    }
    ctx.translate(end.x,end.y);
    if (from && time < travel+180) {
      const start = project(from);
      const dx = start.x-end.x, dy = start.y-end.y;
      if (kind === 'bolt') {
        ctx.globalAlpha = Math.min(1,(travel+180-time)/125);
        bolt(dx,dy,time);
      } else {
        const arc = Math.min(55,Math.hypot(dx,dy)*.16);
        for (let i=8; i>=0; i--) {
          const u = (time-i*14)/travel;
          if (u<0 || u>1) continue;
          ctx.globalAlpha = 1-i/10;
          glow(kind, dx*(1-u),dy*(1-u)-4*arc*u*(1-u), i ? 14-i : 24);
        }
      }
    }
    if (time<travel) { ctx.restore(); return; }
    ctx.globalAlpha = fade;
    glow(kind,0,0,r*1.6);
    if (kind === 'arcane' || kind === 'heal') {
      ctx.rotate(p*2);
      circle(r,light,1.6);
      for (let i=0; i<6; i++) {
        ctx.rotate(tau/6);
        circle(r*.76,'#fff',1.6,.1,.73);
        ctx.fillStyle = light;
        ctx.fillRect(r-2,-2,4,4);
      }
      if (kind === 'arcane') {
        ctx.beginPath();
        for (let i=0; i<6; i++) {
          const a = i*tau/5*2;
          ctx.lineTo(r*Math.cos(a),r*Math.sin(a));
        }
        line(light,1.3);
      }
    } else if (kind === 'slash') {
      ctx.rotate(-.6);
      ctx.scale(1.9, .82);
      circle(r,dark+'8f',9,3+p*2,2.3);
      circle(r,'#fff',3,3+p*2,2.3);
      circle(r*.82,light,1.5,2.8+p*2,2.1);
      ctx.scale(1/1.9,1/.82);
    } else if (kind === 'ice' || kind === 'fire') {
      const frost = kind === 'ice';
      ctx.rotate(p*(frost ? .3 : 2.2));
      for (let i=0; i<6; i++) {
        ctx.rotate(tau/6);
        const length = r * (i%2 ? 1.25 : .94);
        ctx.beginPath();
        ctx.moveTo(0,-3);
        if (frost) {
          ctx.lineTo(6,-r*.65);
          ctx.lineTo(0,-length);
          ctx.lineTo(-6,-r*.65);
        } else {
          ctx.bezierCurveTo(13,-r*.6,0,-r,12,-length);
          ctx.quadraticCurveTo(-18,-r*.65,0,-3);
        }
        ctx.closePath();
        ctx.fillStyle = i%2 ? dark+'af' : light+'bb';
        ctx.fill();
        line(light,1.4);
      }
    } else {
      circle(r,light,2.2*(1-p)+.1);
      circle(r*.75,dark,1.2);
    }
    ctx.restore();
    ctx.save();
    ctx.translate(end.x,end.y);
    ctx.globalAlpha = 1-advance;
    glow(kind,0,0,47);
    const floating = kind === 'heal' || kind === 'fire';
    for (let i=0; i<count; i++) {
      const [vx,vy,weight] = sparks[i];
      const x = vx*(10+38*advance);
      const y = vy*(10+32*advance) + (floating ? -62*p : 37*p*p);
      const size = (2+weight)*fade;
      ctx.globalAlpha = fade;
      ctx.translate(x,y);
      ctx.beginPath();
      if (kind === 'heal') {
        ctx.moveTo(-size,0); ctx.lineTo(size,0);
        ctx.moveTo(0,-size); ctx.lineTo(0,size);
      } else {
        ray(-vx*size*2,-vy*size*2);
      }
      line(dark,.5+size);
      line(weight ? light : '#fff',.5+size*.5);
      ctx.translate(-x,-y);
    }
    ctx.restore();
  };
}
