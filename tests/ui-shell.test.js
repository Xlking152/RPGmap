import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const runtimeSource = readFileSync(new URL('../src/engine/runtime.js', import.meta.url), 'utf8');
const hostedMainSource = readFileSync(new URL('../src/hosted-main.js', import.meta.url), 'utf8');
const hostedRuntimeSource = readFileSync(new URL('../src/runtime/hosted-map-runtime.js', import.meta.url), 'utf8');
const mapRuntimeSource = readFileSync(new URL('../src/runtime/map-runtime-base.js', import.meta.url), 'utf8');
const builtinsSource = readFileSync(new URL('../src/map-package/builtins.js', import.meta.url), 'utf8');
const installedPackagesSource = readFileSync(new URL('../src/adapters/installed-packages.js', import.meta.url), 'utf8');
const rulesetBuiltinsSource = readFileSync(new URL('../src/ruleset/builtins.js', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const designTokens = readFileSync(new URL('../src/ui/design-tokens.css', import.meta.url), 'utf8');
const workbenchStyles = readFileSync(new URL('../src/ui/workbench.css', import.meta.url), 'utf8');
const appShellSource = readFileSync(new URL('../src/ui/app-shell-v2.js', import.meta.url), 'utf8');
const entityUiSource = readFileSync(new URL('../src/entities/ui-live.js', import.meta.url), 'utf8');
const actorSheetPartsSource = readFileSync(new URL('../src/entities/sheet/parts.js', import.meta.url), 'utf8');
const tokenControllerSource = readFileSync(new URL('../src/entities/token-controller.js', import.meta.url), 'utf8');
const markerSource = readFileSync(new URL('../src/marker/system.js', import.meta.url), 'utf8');
const sceneRenderer = readFileSync(new URL('../src/render/scene-renderer.js', import.meta.url), 'utf8');
const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const indexSource = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const viteSource = readFileSync(new URL('../vite.config.js', import.meta.url), 'utf8');
const packageSource = readFileSync(new URL('../scripts/build-desktop-runtime.mjs', import.meta.url), 'utf8');
const packageVerifierSource = readFileSync(new URL('../scripts/verify-desktop-package.mjs', import.meta.url), 'utf8');
const browserSmokeSource = readFileSync(new URL('../scripts/browser-smoke.mjs', import.meta.url), 'utf8');

test('application entry boots the Character-free World/Scene Token runtime', () => {
  assert.match(hostedMainSource, /await import\('\.\/runtime\/hosted-map-runtime\.js'\)/);
  assert.match(hostedRuntimeSource, /startMapRuntimeBase/);
  assert.match(hostedRuntimeSource, /createWorldSystem:\s*createHostedWorldSystem/);
  assert.match(mapRuntimeSource, /createRpgMapRuntime/);
  assert.match(mapRuntimeSource, /createWorldSystem\(\{ worldId, worldName \}\)/);
  assert.match(mapRuntimeSource, /createSceneManagerSystem\(/);
  assert.match(mapRuntimeSource, /createTokenRuntimeSystem\(\)/);
  assert.match(mapRuntimeSource, /createTokenRendererSystem\(\)/);
  assert.match(mapRuntimeSource, /createSceneAreaSystem\(\)/);
  assert.doesNotMatch(`${hostedMainSource}\n${hostedRuntimeSource}\n${mapRuntimeSource}`, /engine\/app\.js|character-retirement|createCanonicalPanelOwnershipSystem|createCharacterRetirementSystem/);
  assert.doesNotMatch(runtimeSource, /characterPane|selectCharacter|placeCharacter|repositionCharacter|deleteCharacter|character:create|character:move|character:delete/);
});

test('application chrome uses one shared neutral and river palette', () => {
  assert.match(designTokens, /--ui-accent: #087e85;/);
  assert.match(designTokens, /--ui-ink: #222c33;/);
  assert.match(designTokens, /--ui-radius: 6px;/);
  assert.match(designTokens, /--ui-danger: #b94143;/);
  assert.match(workbenchStyles, /--accent: var\(--ui-accent\);/);
  assert.match(workbenchStyles, /--accent-2: var\(--ui-accent\);/);
  assert.doesNotMatch(styles, /--accent\s*:/);
  assert.match(styles, /\.section \{[\s\S]*?border-bottom: 1px solid var\(--line\);/);
  assert.doesNotMatch(styles, /linear-gradient/i);
  assert.equal(packageJson.dependencies.lucide, '1.30.0');
  assert.match(indexSource, new RegExp(`application-version" content="${packageJson.version.replaceAll('.', '\\.')}"`));
  assert.match(indexSource, new RegExp(`RPGmap ${packageJson.version.replaceAll('.', '\\.')}<`));
});

test('production registry loads the installed map catalogue and keeps the runtime lazy without suppressing chunk warnings', () => {
  assert.match(hostedMainSource, /await registerInstalledMapPackages\(mapPackageRegistry\)/);
  assert.doesNotMatch(hostedMainSource, /registerBuiltInMapPackages|map-package\/builtins|reference\/maps|maps\/lanzhou/);
  assert.match(installedPackagesSource, /\/api\/packages\/maps/);
  assert.match(installedPackagesSource, /registry\.registerLoader/);
  assert.match(installedPackagesSource, /map\.fingerprint !== entry\.fingerprint/);
  assert.match(hostedMainSource, /import\('\.\/app\/desktop-setup\.js'\)/);
  assert.match(hostedMainSource, /globalThis\.location\.replace\('\/setup'\)/);
  assert.match(hostedMainSource, /listBuiltInRulesets/);
  assert.match(hostedMainSource, /await import\('\.\/runtime\/hosted-map-runtime\.js'\)/);
  assert.match(mapRuntimeSource, /mapPackageRegistry\.load/);
  assert.match(mapRuntimeSource, /resolveRulesetReference/);
  assert.doesNotMatch(hostedMainSource, /leaflet|styles\.css|createRpgMapRuntime/);
  assert.doesNotMatch(hostedMainSource, /ruleset\/index\.js|rulesets\/infinite-horror/);
  assert.match(rulesetBuiltinsSource, /await import\('\.\/index\.js'\)/);
  assert.match(builtinsSource, /await import\('\.\/default-map\.js'\)/);
  assert.match(viteSource, /codeSplitting/);
  assert.match(viteSource, /modulePreload: false/);
  assert.match(viteSource, /map-runtime-core/);
  assert.match(viteSource, /lazy-runtime-tools/);
  assert.doesNotMatch(viteSource, /chunkSizeWarningLimit/);
  assert.match(viteSource, /manifest: true/);
  assert.match(packageSource, /worldSchema: 4/);
  assert.match(packageVerifierSource, /JSON\.stringify\(present\) !== JSON\.stringify\(Object\.keys\(manifest\.files\)\.sort\(\)\)/);
  assert.match(packageVerifierSource, /sha256\(bytes\) !== record\.sha256/);
  assert.match(browserSmokeSource, /value\.rulesetId === 'infinite-horror'/);
  assert.match(browserSmokeSource, /manifest\[key\]\?\.name === 'map-runtime-core'/);
  assert.doesNotMatch(browserSmokeSource, /assets\\\/ruleset-/);
});

test('modern shell owns Actor/current panels and Token-first tools without legacy proxies', () => {
  assert.match(appShellSource, /api\.uiPanels\?\.actors/);
  assert.match(appShellSource, /api\.uiPanels\?\.get\?\.\('current'\)/);
  assert.match(appShellSource, /api\.movementUi\?\.begin\?\.\(token\.id/);
  assert.match(appShellSource, /openTokenElevationEditor\?\.\(token\.id, event\)/);
  assert.doesNotMatch(appShellSource, /legacyAction|legacyProxy|data-panel="characters"|selectCharacter|character:move|character:delete|characterPane/);
});

test('Token placement owns the map click directly through the canonical live Entity controller', () => {
  assert.match(entityUiSource, /mapElement\.addEventListener\('click', tokenController\.handleMapClick, true\)/);
  assert.match(entityUiSource, /tokenController\.beginPlacement\(actorId, \{ actorLink: shared \}\)/);
  assert.match(tokenControllerSource, /createActorTokenAtPoint\(api, actorId, point, pendingPlacementOptions\)/);
  assert.match(entityUiSource, /data-entity-share checked/);
  assert.match(tokenControllerSource, /relocateActorTokenAtPoint\(api, target, point\)/);
  assert.doesNotMatch(entityUiSource, /api\.placeCharacter|placePendingTokenAtMapClick|api\.setTool\('character-place'\)/);
  assert.doesNotMatch(tokenControllerSource, /api\.placeCharacter|api\.repositionCharacter|character:create|character:move|state\.characters/);
});

test('restricted audience records open a dedicated LIMITED summary instead of the full sheet', () => {
  assert.match(entityUiSource, /data-sheet-mode="limited"/);
  assert.match(entityUiSource, /actorSheet\.renderLimited/);
  assert.match(actorSheetPartsSource, /GM 尚未公开更多资料/);
  assert.doesNotMatch(entityUiSource, /无权读取该 Actor 模板卡/);
  assert.doesNotMatch(entityUiSource, /无权读取该 Token 的角色卡/);
  assert.match(entityUiSource, /api\.entities\.openToken\(token\.id\)/);
  assert.match(markerSource, /actor\.audienceRestricted === true \? '公开摘要' : '模板卡'/);
  assert.match(appShellSource, /overview\.restricted \? '公开摘要' : '打开角色卡'/);
});

test('destruction presentation uses an independent ruins layer without random geometry', () => {
  assert.match(sceneRenderer, /data-layer': 'scene-ruins'/);
  assert.doesNotMatch(sceneRenderer, /appendBuildingDebris|appendBridgeRuin|appendWallBreach|irregularDamagePolygon|polygonDifference|feGaussianBlur/);
});
