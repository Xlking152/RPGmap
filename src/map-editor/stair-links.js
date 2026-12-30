// Both faces form one appearance. A pin on either side also protects the
// other side, even when the pinned picture still equals the public one.
export function fixedStairs(project) {
  const fixed=new Set();
  for (const i of project.instances || []) {
    if (!i.linked || i.pinned) {
      for (const id of Object.values(i.mapping)) fixed.add(id);
    } else {
      for (const [key,fields] of Object.entries(i.pins || {}))
        if (fields.includes('texture') || fields.includes('alternate')) fixed.add(i.mapping[key]);
    }
  }
  for (const o of project.objects) if (o.kind==='stair' && o.locked) fixed.add(o.id);
  return fixed;
}

// A comparison key for the editor preview only. It never authenticates a
// published package. Those have an independent, complete archive receipt.
export function stairKey(o,i) {
  return JSON.stringify([o.id,o.buildingId,o.start,o.end,o.width,o.rise,o.returnGap,o.floorId,o.disabled,
    o.texture,o.alternate,i.id,i.blueprintId,i.version,i.turn,i.angle,i.mirror]);
}
