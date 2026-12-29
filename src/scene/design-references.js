// Derived editions are immutable. A new scene made from one (with or
// without an opening preset) starts its own empty history on that edition.
export const sceneEdition = ref => ref?.id?.startsWith('editor-') &&
  /^design-[0-9a-f]{32}$/.test(ref.version);

export function designDependencies(world) {
  const scenes=(world?.scenes||[]).filter(s=>s.mapDesign||sceneEdition(s.mapPackage));
  // A preset can be the last owner of the original publication after its
  // scene is removed. Keep it with revisions of this map only. Unrelated
  // maps retain the normal installation contract.
  const mapIds=new Set(scenes.map(s=>s.mapPackage?.id));
  const library=world?.environmentPresets||[];
  for(const p of library)if(sceneEdition(p.data?.map))mapIds.add(p.data.map.id);
  const presets=library.filter(p=>p.data?.map && mapIds.has(p.data.map.id));
  return {scenes,presets};
}

// Bind the export to the exact revisions saved by the browser, including
// presets still in use after the scene they came from has been removed.
export function designExportKey(world) {
  const {scenes,presets}=designDependencies(world);
  return [...scenes.map(s=>[s.id,s.mapPackage.fingerprint,s.mapDesign?.history.map(h=>h.id)]),
    ...presets.map(p=>[p.id,p.data.map.fingerprint])];
}
