// Keep the row number independent of paint order, which can change when a
// house is replaced. Number *all* buildings, including unchanged neighbours.
export function buildingAddresses(...projects) {
  const buildings=new Map();
  for (const layer of projects) {
    const known=new Set(buildings.keys());
    for (const o of layer.objects) {
      const key=o.buildingId;
      if (!key || known.has(key))continue;
      const lot=buildings.get(key)||{x:Infinity,y:Infinity};
      for (const point of o.points||[o.start,o.end,o.at]) if (Array.isArray(point)) {
        lot.x=Math.min(lot.x,point[0]);lot.y=Math.min(lot.y,point[1]);
      }
      buildings.set(key,lot);
    }
  }
  const numbers=new Map([...buildings].sort(([,a],[,b])=>a.y-b.y || a.x-b.x).map(([id],i)=>[id,i+1]));
  // An emptied lot still has a replacement target in the editor. Put it after
  // the visible buildings, whose numbers must agree with the campaign.
  for (const p of projects) for (const i of p.instances||[]) for (const id of i.buildingIds)
    if (!numbers.has(id)) numbers.set(id,numbers.size+1);
  return numbers;
}
