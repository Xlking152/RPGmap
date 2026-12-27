export function ruleIconUrl(ruleset, icon) {
  const { assetBase, packageFingerprint, resources } = ruleset?.metadata || {};
  const id = String(icon ?? '').replace(/^resource:/, '');
  if (!resources || !Object.hasOwn(resources, id) || !/^[a-f0-9]{64}$/.test(packageFingerprint)) return '';
  const base = `/api/packages/rulesets/${ruleset.id}/${ruleset.version}/content/${packageFingerprint}/files/`;
  const file = resources[id];
  if (base !== assetBase || typeof file !== 'string' || !/^assets\/[^\\:]+\.(svg|png|webp|gif|jpe?g)$/i.test(file)) return '';
  const parts = file.split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) return '';
  return base + parts.map(encodeURIComponent).join('/');
}

// Store only a catalogue key. The selected ruleset resolves the current
// package fingerprint at display time, even after a package upgrade.
export function templatePortraitUrl(actor, ruleset) {
  const key = actor?.prototypeToken?.portraitIcon;
  if (actor?.audienceRestricted || typeof key !== 'string' || !/^icon\.(actors|monsters)\./.test(key)) return '';
  return ruleIconUrl(ruleset, key);
}
