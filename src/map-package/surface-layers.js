// Archive bytes and saved events keep their original layer names. Adapt only
// the runtime view of our standard tactical boards, never third-party archives.
const legacyBoards = new Set([
  'frontier-tavern-inn', 'forest-ambush-bridge', 'ancient-ruins-camp', 'cave-entrance-dungeon',
  'harbor-warehouse', 'mountain-pass-fort', 'underground-temple',
]);

const surfaceLayers = Object.freeze(['L0', 'L1', 'L2', 'L3', 'L4', 'L5']);
export const surfaceDestructionRules = Object.freeze({
  layers: surfaceLayers, progressive: true, destructionVersion: 2, firstPitDepthMeters: 0,
});
export function surfaceLayerPlan() {
  return [...surfaceLayers, 'labels'].map((id, i) => ({
    id, role: ['base', 'terrain', 'terrain', 'liquid', 'structure', 'special', 'labels'][i], sourceLayers: [id],
  }));
}

// The image keeps its crown-sized footprint. Only the trunk participates in
// navigation and vision. Map distances in the authoring format are metres.
export function treeTrunk(center, diameterMeters = 0.6, metersPerUnit = 1) {
  if (!(Number.isFinite(diameterMeters) && diameterMeters > 0)) throw new TypeError('Invalid tree trunkDiameterMeters');
  const radius = diameterMeters / (2 * metersPerUnit);
  return Array.from({ length: 16 }, (_, i) => {
    const angle = Math.PI * i / 8;
    return [center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle)];
  });
}

export function applySurfaceLayers(map) {
  if (!legacyBoards.has(map.id) || !['1.0.0', '1.0.1'].includes(map.version) || map.surfaceLayerVersion === 2
    || map.destructionRules?.layers?.join?.(',') !== 'L0,L1,L2,L3,L4'
    || !Array.isArray(map.features)) return map;
  const features = map.features.map(feature => {
    if (feature?.layer !== 'L4') return feature;
    if (feature.category === 'tree' || (feature.category === 'vegetation' && feature.assetId === 'L4-04C')) {
      if (!Array.isArray(feature.center) || feature.center.length !== 2 || !feature.center.every(Number.isFinite)) return feature;
      const polygon = treeTrunk(feature.center, 0.6, map.metersPerUnit || 1);
      return { ...feature, category: 'tree', capabilities: { ...feature.capabilities,
        navigation: { ...feature.capabilities?.navigation, blocks: true, blockingHeightMeters: 3, blockingPolygon: polygon },
        vision: { occluder: true, blockingHeightMeters: 3, polygon },
      } };
    }
    // Existing maps use "obstacle" for both the tavern bar and actual
    // structural obstacles. Only the bar, undergrowth and debris are props.
    if (!['prop', 'vegetation'].includes(feature.category)
      && !['cf-l4-tavern-bar-counter', 'L4-04F', 'L4-02E', 'L4-02D'].includes(feature.assetId)) return feature;
    return { ...feature, layer: 'L5', capabilities: { ...feature.capabilities,
      navigation: { blocks: false }, vision: null,
    } };
  });
  return { ...map, surfaceLayerVersion: 2, layerPlan: surfaceLayerPlan(), features,
    ...(Array.isArray(map.portals) ? { portals: map.portals.map(p => p?.id === 'portal-tavern-stairs-up'
      ? { ...p, stair: true } : p) } : {}),
    destructionRules: surfaceDestructionRules };
}
