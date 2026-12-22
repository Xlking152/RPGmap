export { applyAreaHandleDrag, areaHandlePoints } from './area-handle-geometry.js';
export { createSceneAreaHandleSystem } from './area-handles.js';
export { createSceneAreaSystem } from './areas.js';
export { createSceneManagerSystem } from './manager.js';
export {
  listScenePortals,
  findScenePortal,
  validatePortalUse,
  planFloorPortalTransfer,
  isTemplateInstanceScene,
  isTemplateInstanceDirty,
  buildLazyTemplateInstanceScene,
  planTemplateInstanceExit,
} from '../engine/portals.js';
