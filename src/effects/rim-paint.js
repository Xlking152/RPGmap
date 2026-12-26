// All detail is cosmetic. Draw into small, reusable transparent surfaces, never
// into a map texture or a scene event. Pixel coordinates are local to the cut.
export function createRimPaint(doc) {
  const TAU = Math.PI * 2,
    frames = 24,
    cell = 80;
  const atlas = new Map(),
    brushes = new Map();
  const rand = (seed) => () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  const color = (rgb, a) => 'rgba(' + rgb + ',' + Math.min(1, Math.max(0, a)) + ')';
  const ink = '40,24,16',
    bone = '255,237,194',
    core = '255,253,232';
  const palette = {
    fire: ['255,52,4', '255,166,39'],
    lightning: ['51,137,255', '150,228,255'],
    force: ['151,48,255', '235,172,255'],
    cold: ['105,183,236', '226,251,255'],
    acid: ['118,159,22', '217,248,72'],
    bludgeoning: ['123,92,69', '186,148,104'],
  };
  function poly(ctx, pts, fill) {
    ctx.beginPath();
    ctx.moveTo(...pts[0]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(...pts[i]);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  }
  function trace(ctx, pts, stroke, width) {
    ctx.beginPath();
    ctx.moveTo(...pts[0]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(...pts[i]);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke();
  }
  function light(ctx, x, y, r, rgb, opacity, sy = 1) {
    if (!brushes.has(rgb)) {
      const stamp = doc.createElement('canvas');
      stamp.width = stamp.height = 48;
      const brush = stamp.getContext('2d', { willReadFrequently: true });
      const grad = brush.createRadialGradient(24, 24, 0, 24, 24, 24);
      for (const [step, a] of [
        [0, 1],
        [0.33, 0.56],
        [0.69, 0.14],
        [1, 0],
      ])
        grad.addColorStop(step, color(rgb, a));
      brush.fillStyle = grad;
      brush.fillRect(0, 0, 48, 48);
      brushes.set(rgb, stamp);
    }
    const alpha = ctx.globalAlpha;
    ctx.globalAlpha = alpha * Math.max(0, Math.min(1, opacity));
    ctx.drawImage(brushes.get(rgb), x - r, y - r * sy, r * 2, r * 2 * sy);
    ctx.globalAlpha = alpha;
  }
  // Uniform distance sampling works for circles, cones and irregular footprints.
  function sample(vertices, seed, scale) {
    const rnd = rand(seed),
      path = vertices.slice();
    if (path[0][0] === path.at(-1)[0] && path[0][1] === path.at(-1)[1]) path.pop();
    let area = 0,
      total = 0;
    const vals = path.map(([x, y], i) => {
      const [b, c] = path[(i + 1) % path.length],
        d = Math.hypot(b - x, c - y);
      area += x * c - y * b;
      total += d;
      return { x, y, dx: b - x, dy: c - y, d, end: total };
    });
    if (!(total > 0) || !area) return null;
    const n = Math.min(420, Math.max(12, Math.ceil(total / (2.8 * scale)))),
      points = [];
    for (let i = 0, k = 0; i < n; i++) {
      const pos = (total * i) / n;
      while (k < vals.length - 1 && pos >= vals[k].end) k++;
      const { x, y, dx, dy, d, end } = vals[k],
        u = 1 - (end - pos) / d;
      const s = Math.sign(area) / d,
        theta = (i / n) * TAU;
      const swell =
        Math.sin(theta * 17 + seed) * 1.6 + Math.cos(theta * 39 + 2) * 1.15 + Math.sin(theta * 9 - 0.4) * 1.2;
      const depth = scale * (swell + (rnd() - 0.5) * 5);
      const heft =
        0.95 + 0.24 * Math.sin(theta * 13 + 0.74) + 0.26 * Math.sin(theta * 23 + 4) + 0.34 * (rnd() - 0.4);
      const nx = dy * s,
        ny = -dx * s;
      const px = x + u * dx,
        py = y + u * dy;
      points.push({
        nx,
        ny,
        depth,
        heft,
        pos,
        angle: Math.atan2(dy, dx),
        at: (shift = 0, along = 0) => [
          px + nx * (depth + scale * shift) - ny * along * scale,
          py + ny * (depth + scale * shift) + nx * along * scale,
        ],
      });
    }
    return { points, total, scale };
  }
  function staticEdge(ctx, ring, pit, seed) {
    const rnd = rand(seed),
      { points: p, scale: k } = ring,
      n = p.length;
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    // Several opaque chips crossing the cut stop a hard circular seam showing
    // through. Keep a very narrow eroded strip outside of the true polygon.
    for (let i = 0; i < n; i += 2) {
      const a = p[i],
        [x, y] = a.at(-0.8);
      light(ctx, x, y, (8 + 6 * rnd()) * k, ink, (pit ? 0.57 : 0.33) * a.heft);
      if (i % 4 === 0) light(ctx, ...a.at(4), 13 * k, '125,91,56', 0.14);
    }
    function strip(out, inside, tone, alpha) {
      const band = p.map((a) => a.at(out * a.heft + rnd() * 1.4));
      const lip = p.map((a) => a.at(inside * a.heft - rnd() * 1.9));
      poly(ctx, band.concat([band[0], lip[0]], lip.reverse()), color(tone, alpha));
    }
    strip(1.8, pit ? -10 : -2.8, ink, pit ? 0.46 : 0.33);
    if (pit) strip(-0.3, -5, '38,24,19', 0.7);
    for (let i = 0; i < n; i++) {
      const a = p[i],
        l = -a.nx * 0.4 - a.ny * 0.74;
      if (rnd() < 0.16) {
        const steps = 2 + Math.floor(rnd() * 4);
        const crack = [a.at()],
          len = 3 + rnd() * 10;
        for (let f = 1; f <= steps; f++) crack.push(a.at(1 + len * (f / steps), f * 1.1 + (rnd() - 0.5) * 4));
        trace(ctx, crack, color(ink, 0.4), k * (0.32 + rnd() * 0.77));
      }
      if (rnd() < 0.6)
        trace(
          ctx,
          [a.at(0.1), p[(i + 1) % n].at(-0.7), p[(i + 2) % n].at(0.4)],
          color(l > 0 ? bone : ink, 0.12 + rnd() * 0.29),
          k * (0.4 + 1.1 * rnd()),
        );
      const density = pit ? 3 : 2;
      for (let j = 0; j < density; j++) {
        const weight = rnd() ** 2,
          dist = (rnd() - 0.5) * (j === 0 ? 6 : 23);
        const [x, y] = a.at(dist, (rnd() - 0.5) * 6);
        const size = (0.4 + weight * (pit ? 5.1 : 3.9)) * k * a.heft * (j === 0 ? 1 : 0.64);
        const theta = rnd() * TAU;
        const stone = Array.from({ length: 5 }, (_, v) => {
          const b = theta + (v * TAU) / 5,
            r = (0.58 + 0.63 * rnd()) * size;
          return [x + Math.cos(b) * r, y + Math.sin(b) * r * 0.8];
        });
        const grey = rnd() * (pit ? 85 : 75) + (pit ? 54 : 75);
        const tone = [grey * 1.16, grey * 0.95, grey * 0.74].map(Math.round).join(',');
        const op = 0.5 + 0.45 * rnd();
        if (size > 1)
          poly(
            ctx,
            stone.map(([x, y]) => [x + 0.8 * k, y + 1.3 * k]),
            color(ink, 0.74 * op),
          );
        poly(ctx, stone, color(tone, op));
        if (size > 1.1) {
          let idx = 0;
          for (let m = 1; m < 5; m++) if (stone[m][0] + stone[m][1] < stone[idx][0] + stone[idx][1]) idx = m;
          poly(
            ctx,
            [stone[(idx + 4) % 5], stone[idx], stone[(idx + 1) % 5], [x, y]],
            color(bone, 0.1 + 0.38 * rnd()),
          );
          poly(
            ctx,
            [stone[(idx + 1) % 5], stone[(idx + 2) % 5], stone[(idx + 3) % 5], [x, y]],
            color(ink, 0.22 + rnd() * 0.38),
          );
        }
      }
    }
    ctx.restore();
  }
  function anchorList(ring, kind, seed) {
    const rnd = rand(seed),
      { total, points, scale: k } = ring;
    const groups = Math.min(
      5,
      Math.max(1, Math.round(total / (k * (kind === 'fire' ? 212 : kind === 'lightning' ? 280 : 242)))),
    );
    const anchors = [];
    for (let i = 0; i < groups; i++) {
      const u = (i + 0.05 + 0.9 * rnd()) / groups;
      const count = total < 150 * k ? 1 : kind === 'fire' ? 3 : 2;
      const clusterSize = 0.62 + 0.53 * rnd();
      for (let j = 0; j < count; j++) {
        const offset = j === 0 ? 0 : (j % 2 === 1 ? 1 : -1) * (13 + rnd() * 20) * (kind === 'fire' ? 1 : 1.48);
        const f = u + (offset * k) / total;
        const a = points[Math.floor((f - Math.floor(f)) * points.length)];
        const [x, y] = a.at(-1 - rnd() * (j ? 10 : 5));
        const size =
          k *
          clusterSize *
          (kind === 'fire' ? 51 + rnd() * 29 : kind === 'lightning' ? 87 + rnd() * 39 : 60 + rnd() * 28) *
          (j ? 0.32 + 0.43 * rnd() : 1);
        anchors.push({
          x,
          y,
          size,
          angle: kind === 'fire' ? (rnd() - 0.5) * 0.37 : a.angle + (rnd() - 0.5) * 0.38,
          phase: Math.floor(rnd() * frames),
          kind,
          alpha: j ? 0.51 + 0.32 * rnd() : 0.86 + 0.14 * rnd(),
          flip: rnd() > 0.5 ? -1 : 1,
        });
      }
    }
    return anchors;
  }
  function scars(ctx, ring, kind, seed) {
    const rnd = rand(seed + 817),
      { scale: k, points } = ring;
    const [main, bright] = palette[kind];
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const anchors = anchorList(ring, kind, seed);
    for (const a of anchors) {
      light(ctx, a.x, a.y, Math.min(43 * k, a.size * 0.77), main, 0.38 * a.alpha, 0.88);
    }
    for (let i = 0; i < points.length; i += 2) {
      const a = points[i];
      const [x, y] = a.at(-3);
      const power = Math.max(...anchors.map((h) => 1 - Math.hypot(x - h.x, y - h.y) / h.size / 0.92));
      if (power < 0.1 && rnd() > 0.2) continue;
      const alpha = 0.24 + 0.68 * Math.max(0.05, power);
      const [x0, y0] = a.at(-0.5 - rnd() * 9);
      light(ctx, x0, y0, k * (2 + rnd() * 9), main, 0.78 * alpha);
      if (rnd() < 0.6)
        trace(
          ctx,
          [
            [x0, y0],
            [x0 + k * (rnd() - 0.5) * 5, y0 - k * rnd() * 2],
          ],
          color(bright, alpha),
          k * (0.44 + rnd() * 1.24),
        );
      if (rnd() < 0.13 + power * 0.1) {
        const inward = rnd() > 0.24;
        const f = inward ? -1 : 1;
        const dist = (rnd() * 0.62 + 0.38) * (inward ? (kind === 'fire' ? 21 : 49) : 12);
        const crack = [a.at(-1)],
          slope = rnd() - 0.5;
        for (let j = 1; j <= 6; j++)
          crack.push(a.at((f * dist * j) / 6, (dist * slope * j) / 6 + (rnd() - 0.5) * 7));
        trace(ctx, crack, color(ink, 0.6), k * 2.5);
        trace(ctx, crack, color(main, alpha * 0.53), k * 3.4);
        trace(ctx, crack, color(bright, alpha), k * 0.99);
      }
    }
    ctx.restore();
  }
  function embers(c, phase) {
    const rnd = rand(7263);
    const wind = 0.7 * Math.sin(phase * 2) + 0.3 * Math.sin(phase * 3 + 0.7);
    const pulse = 0.85 + 0.09 * Math.cos(phase * 4) + 0.06 * Math.cos(phase * 7);
    light(c, 40, 44, 39, '255,69,3', 0.55 * pulse, 0.72);
    light(c, 40, 44, 22, '255,121,9', 0.67 * pulse, 0.58);
    for (let i = 0; i < 8; i++) {
      const f = (rnd() + phase / TAU) % 1;
      const ox = 28 + rnd() * 26;
      const x = ox + Math.sin(f * 3 + i) * 3 + wind * 4 * f,
        y = 46 - f * (27 + rnd() * 18);
      const a = Math.sin(f * Math.PI);
      light(c, x, y, 2.9, '255,100,6', 0.68 * a);
      trace(
        c,
        [
          [x, y],
          [x - 0.2, y + 1.7],
        ],
        color('255,222,137', a),
        0.85 + rnd() * 0.56,
      );
    }
    for (let i = 0; i < 5; i++) {
      const dist = (i - 2) / 2,
        ox = 40 + dist * 16 + (rnd() - 0.5) * 5,
        oy = 44 + (rnd() - 0.5) * 10;
      const ph = phase * (i % 2 ? 3 : 4) + i * 1.73;
      const size = (1 - 0.48 * Math.abs(dist)) * (0.82 + 0.18 * Math.cos(ph) + 0.16 * Math.sin(phase * 5 + i));
      const h = size * (21 + rnd() * 14),
        w = size * (5.9 + rnd() * 5.1),
        drift = (6.2 * Math.sin(ph) + 7 * wind) * size;
      const plume = (factor, off, body, tip) => {
        const height = h * factor,
          dx = drift * factor;
        const grad = c.createLinearGradient(ox, oy + 3, ox, oy - height);
        grad.addColorStop(0, color(body, 0.08));
        grad.addColorStop(0.19, color(body, 0.93));
        grad.addColorStop(0.46, color(tip, 0.8));
        grad.addColorStop(0.87, color(tip, 0.62));
        grad.addColorStop(1, color(tip, 0.06));
        const x = ox + off * size;
        const bend = (4 + Math.cos(phase * 4 + off) * 5) * factor;
        c.beginPath();
        c.moveTo(x - w * factor, oy);
        c.bezierCurveTo(
          x - w * factor,
          oy - height * 0.46,
          x - bend - w * factor * 0.49,
          oy - height * 0.49,
          x + dx * 0.4 - w * factor * 0.35,
          oy - height * 0.74,
        );
        c.quadraticCurveTo(x + dx * 0.62 + 2, oy - height * 0.83, x + dx, oy - height);
        c.bezierCurveTo(
          x + dx + 1,
          oy - height * 0.67,
          x - bend + 3,
          oy - height * 0.53,
          x + w * factor * 0.72,
          oy - height * 0.36,
        );
        c.quadraticCurveTo(x + w * factor, oy - height * 0.14, x + w * factor * 0.3, oy);
        c.closePath();
        c.fillStyle = grad;
        c.fill();
      };
      light(c, ox, oy - h * 0.26, 15 * size, '255,47,0', 0.63);
      plume(1, 0, '247,83,2', '255,59,3');
      plume(0.74, 1.1, '255,181,1', '255,109,1');
      plume(0.43, 0.58, '255,240,123', '255,198,22');
      light(c, ox, oy - 3, 4.4 * size, '255,251,139', 0.97, 0.73);
    }
  }
  function electricity(c, phase) {
    const t = phase / TAU;
    const rnd = rand(301 + Math.floor(t * 5));
    const wave = (0.5 + 0.5 * Math.cos(phase - 0.4)) ** 3;
    const amp = 0.3 + 0.66 * wave;
    c.globalAlpha = amp;
    light(c, 40, 40, 37, '14,94,255', 0.44, 0.38);
    for (let k = 0; k < 3; k++) {
      let x = k ? 24 + rnd() * 30 : 7,
        y = 39 + Math.sin(phase * 2) * 2;
      const start = [x, y],
        end = k ? x + (rnd() - 0.5) * 26 : 73,
        delta = k ? (k === 1 ? -1 : 1) * (9 + rnd() * 11) : 2;
      const len = k ? 6 : 15,
        points = [start];
      for (let i = 1; i < len; i++)
        points.push([
          x + ((end - x) * i) / len + (rnd() - 0.5) * 5,
          y + (delta * i) / len + (rnd() - 0.5) * 11 + Math.cos(phase * 3 + i) * 1.4,
        ]);
      points.push([end, y + delta]);
      const w = k ? 0.52 : 1;
      trace(c, points, 'rgba(40,80,254,.29)', 8 * w);
      trace(c, points, 'rgba(72,163,255,.62)', 4 * w);
      trace(c, points, 'rgba(128,244,255,.94)', 2.2 * w);
      trace(c, points, color(core, 0.95), 1.13 * w);
      light(c, end, y + delta, k ? 5 : 9, '73,196,255', 0.91);
      light(c, end, y + delta, 3, core, 0.95);
      if (!k) {
        light(c, x, y, 9, '69,161,255', 0.94);
        light(c, x, y, 3.4, core, 1);
      }
    }
  }
  function ether(c, phase) {
    const rnd = rand(813);
    const pulse = 0.73 + 0.26 * Math.cos(phase * 2);
    light(c, 40, 40, 37, '124,34,245', 0.61 * pulse, 0.65);
    for (let j = 0; j < 3; j++) {
      const a = phase + j * 2.094;
      const trail = [];
      for (let i = 0; i <= 20; i++) {
        const u = i / 20;
        const x = 10 + u * 60;
        const y =
          41 + Math.sin(u * TAU * 0.78 + a) * 7 * Math.sin(u * Math.PI) + 3 * Math.cos(u * 7 - phase * 2 + j * 3);
        trail.push([x, y]);
      }
      trace(c, trail, 'rgba(124,35,251,.28)', 6);
      const cut = 4 + Math.floor(Math.sin(a) * 4);
      trace(c, trail.slice(cut, cut + 10), 'rgba(200,132,254,.58)', 2);
      trace(c, trail.slice(cut + 2, cut + 7), 'rgba(253,235,254,.88)', 0.78);
    }
    for (let i = 0; i < 16; i++) {
      const u = (rnd() + phase / TAU) % 1;
      const x = 11 + u * 58,
        y = 41 - 20 * Math.sin(u * Math.PI) * Math.sin(phase + i * 13);
      const s = (1 + 0.65 * Math.sin(phase * 2 + i)) * Math.sin(u * Math.PI);
      light(c, x, y, 0.2 + 7 * s, '188,114,255', 0.88);
      poly(
        c,
        [
          [x - s, y],
          [x, y - s * 2.1],
          [x + s, y],
          [x, y + 2.1 * s],
        ],
        color(core, 0.9),
      );
    }
    light(c, 40, 40, 19, '193,127,255', pulse, 0.55);
    light(c, 40 + 13 * Math.sin(phase), 40, 7, core, 0.85 * pulse, 0.78);
  }
  function cold(c, phase) {
    const rnd = rand(2234);
    light(c, 40, 42, 38, '128,218,250', 0.55, 0.58);
    for (let i = 0; i < 9; i++) {
      const x = 14 + rnd() * 52,
        y = 32 + rnd() * 20,
        s = 3 + rnd() * 6;
      const a = 0.61 + 0.25 * Math.cos(phase * 2 + i);
      poly(
        c,
        [
          [x - s, y],
          [x, y - s * 1.7],
          [x + s * 0.66, y],
          [x, y + s],
        ],
        color('122,204,247', a),
      );
      poly(
        c,
        [
          [x - s, y],
          [x, y - s * 1.7],
          [x, y + s * 0.48],
        ],
        color('236,253,255', a),
      );
      light(c, x - 2, y - 3, 6, '211,243,255', a);
      light(c, x + 3 * Math.cos(phase + i), y - 8 + Math.sin(phase + i) * 5, 14, '210,237,249', 0.17, 0.67);
    }
  }
  function acid(c, phase) {
    const rnd = rand(5132);
    light(c, 40, 43, 38, '144,203,8', 0.61, 0.48);
    for (let i = 0; i < 11; i++) {
      const t = (rnd() + phase / TAU) % 1,
        x = 13 + rnd() * 54,
        y = 45 + rnd() * 11 - 22 * t;
      const r = (2 + 4 * rnd()) * Math.sin(t * Math.PI);
      light(c, x, y, 2 * r, '217,246,38', 0.6);
      c.beginPath();
      c.arc(x, y, r, 0, TAU);
      c.strokeStyle = color('192,231,56', 0.78 * Math.sin(t * Math.PI));
      c.lineWidth = 1.1;
      c.stroke();
      light(c, x - r * 0.5, y - r * 0.5, r * 0.61, core, 0.93);
    }
  }
  function dust(c, phase) {
    const rnd = rand(106);
    for (let i = 0; i < 12; i++) {
      const t = (rnd() + phase / TAU) % 1;
      const x = 16 + rnd() * 35 + 13 * t,
        y = 45 + rnd() * 11 - 20 * t;
      const a = Math.sin(t * Math.PI);
      light(c, x, y, 6 + 16 * t, '190,163,132', 0.19 * a, 0.73);
      trace(
        c,
        [
          [x, y],
          [x + 1.1, y - 0.9],
        ],
        color('241,214,168', a * 0.72),
        1.1,
      );
    }
  }

  const painters = { fire: embers, lightning: electricity, force: ether, acid, cold, bludgeoning: dust };
  // Decode no external animations. Generate only frames actually used, including
  // a single frozen texture per kind when motion has been disabled from startup.
  function sprite(kind, t) {
    const key = kind + '-' + t;
    if (!atlas.has(key)) {
      const s = doc.createElement('canvas');
      s.width = s.height = cell;
      const c = s.getContext('2d', { willReadFrequently: true });
      c.lineCap = 'round';
      c.lineJoin = 'round';
      painters[kind](c, (TAU * t) / frames);
      atlas.set(key, s);
    }
    return atlas.get(key);
  }
  function draw(ctx, anchors, index) {
    for (const { x, y, size, angle, phase, kind, alpha, flip } of anchors) {
      const t = index == null ? 2 : (index + phase) % frames;
      ctx.save();
      ctx.translate(x, y);
      if (angle) ctx.rotate(angle);
      ctx.scale(flip, 1);
      ctx.globalAlpha = alpha;
      ctx.drawImage(sprite(kind, t), -size / 2, -size / 2, size, size);
      ctx.restore();
    }
  }
  return { sample, staticEdge, scars, anchorList, draw, frames };
}
