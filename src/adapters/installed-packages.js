import { freezeLoadedData } from '../map-package/loaded-data.js';

/** Browser adapter for verified server packages. No authoring inputs are bundled. */
export async function registerInstalledMapPackages(registry, fetchImpl = globalThis.fetch) {
  const response = await fetchImpl('/api/packages/maps', { cache: 'no-store' });
  if (!response.ok) throw new Error('map_catalog_unavailable');
  const catalog = await response.json();
  const entries = (catalog.maps || []).flatMap(item => item.kind === 'region-bundle'
    ? item.scenes.map(scene => ({ id: scene.id, title: scene.name, version: item.version, fingerprint: item.fingerprint }))
    : [item]);
  const original = new URLSearchParams(globalThis.location?.search).get('mapArt') === 'original';
  for (const entry of entries) registry.registerLoader({ ...entry, source: 'installed', load: async () => {
    const url = `/api/packages/maps/${encodeURIComponent(entry.id)}/${encodeURIComponent(entry.version)}`;
    const loaded = await fetchImpl(url + (original ? '?mapArt=original' : ''), { cache: 'no-store' });
    if (!loaded.ok) throw Object.assign(new Error('map_package_not_found'), { code: 'map_package_not_found' });
    const map = await loaded.json();
    if (map.fingerprint !== entry.fingerprint) throw new Error('map_package_fingerprint_changed');
    // The prepared features retain nested geometry from this response. Let
    // vision validate and reuse it without serializing the whole town per step.
    freezeLoadedData(map.features);
    if (entry.previewUrl === url + '/files/preview.webp') map.previewUrl = entry.previewUrl;
    return map;
  } });
  return catalog.maps || [];
}

const verifiedPackages = new WeakSet();
const validPart = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(value);
const validAsset = path => typeof path === 'string' && path.startsWith('assets/') && path.length <= 240
  && !/[\\\x00-\x1f\x7f:%?#]/.test(path) && path.split('/').every(part => part && !/[. ]$/.test(part));

function invalidPackage(code) {
  throw Object.assign(new Error(`无法加载世界规则，请在管理页检查规则包版本、指纹和依赖（${code}）。`), { code });
}

export async function loadInstalledRulesetReference(reference, {
  fetchImpl = globalThis.fetch, importModule = url => import(/* @vite-ignore */ url),
} = {}) {
  const { id, version, fingerprint } = reference || {};
  if (!validPart(id) || !validPart(version)) invalidPackage('world_ruleset_missing');
  const { rulesetRegistry, registeredPf1eRuleset, registeredInfiniteHorrorRuleset, RULESET_API_VERSION } = await import('../ruleset/index.js');
  const known = rulesetRegistry.get(id, version);
  if (known && (known === registeredPf1eRuleset || known === registeredInfiniteHorrorRuleset)) {
    if (fingerprint != null) invalidPackage('ruleset_package_fingerprint_mismatch');
    return known;
  }

  // The server exposes only verified packages with a complete dependency chain.
  // Recheck availability before reusing a module, even on a warm browser tab.
  const base = `/api/packages/rulesets/${id}/${version}`;
  const response = await fetchImpl(base, { cache: 'no-store' });
  if (!response.ok) invalidPackage('ruleset_package_not_found');
  const info = await response.json();
  if (info?.id !== id || info.version !== version || info.apiVersion !== RULESET_API_VERSION) invalidPackage('ruleset_reference_mismatch');
  if (info.missingDependencies?.length) invalidPackage('ruleset_dependency_missing');
  if (typeof info.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(info.fingerprint) || (fingerprint != null && fingerprint !== info.fingerprint)) {
    invalidPackage('ruleset_package_fingerprint_mismatch');
  }
  const resources = info.resources ?? {};
  if (typeof resources !== 'object' || Array.isArray(resources) || !Object.values(resources).every(validAsset)
    || (info.ui != null && !validAsset(info.ui))) invalidPackage('ruleset_package_resource_invalid');
  function checkedCache(cached) {
    if (!verifiedPackages.has(cached) || cached.metadata.packageFingerprint !== info.fingerprint) invalidPackage('ruleset_package_fingerprint_mismatch');
    return cached;
  }
  const cached = rulesetRegistry.get(id, version);
  if (cached) return checkedCache(cached);
  // The hash must be in the directory, not a query on entry.mjs. Relative
  // imports and URLs constructed from import.meta.url inherit this directory.
  const assetBase = `${base}/content/${info.fingerprint}/files/`;
  const module = await importModule(assetBase + 'entry.mjs');
  const raw = module.default ?? module.ruleset ?? module;
  if (raw.id !== id || raw.version !== version || Number(raw.apiVersion ?? RULESET_API_VERSION) !== info.apiVersion) {
    invalidPackage('ruleset_package_identity_mismatch');
  }
  const { inheritRuleProfile } = await import('../ruleset/execution-profile.js');
  const pending = rulesetRegistry.get(id, version);
  if (pending) return checkedCache(pending);
  const ruleset = rulesetRegistry.register({
    ...raw, ui: info.uiConfig ?? raw.ui,
    metadata: { ...raw.metadata, packageFingerprint: info.fingerprint, resources: Object.freeze({ ...resources }), assetBase,
      entryUrl: assetBase + 'entry.mjs', bundled: info.bundled === true, builtIn: info.bundled === true },
  });
  if (info.bundled === true) {
    inheritRuleProfile(raw, ruleset);
  }
  verifiedPackages.add(ruleset);
  return ruleset;
}
