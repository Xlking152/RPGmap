import { createHash } from 'node:crypto';

// Compare installed bytes to the authoring index without running the package builder.
export function checkIcons({ index, rules, issue }) {
  const icons = new Map(), used = new Set(), alternatives = new Set(), expected = new Map();
  const { resources, legacyKeys = {} } = index;
  for (const icon of index.icons) {
    if (icons.has(icon.iconId)) issue('error', 'duplicate-icon', icon.iconId);
    icons.set(icon.iconId, icon);
  }
  function bind(key, target, legacy) {
    const [rule, category, item, ...extra] = key.split('/');
    const row = resources[target];
    if (!rule || !category || !item || extra.length || !target?.startsWith(rule + '/') || !row) {
      return issue('error', 'invalid-icon-key', key);
    }
    if (!expected.has(rule)) expected.set(rule, new Map());
    const bindings = expected.get(rule);
    const ref = 'icon.' + category + '.' + item;
    if (bindings.has(ref)) return issue('error', 'duplicate-icon-key', key);
    bindings.set(ref, { key, iconId: row.iconId, legacy });
    if (!icons.has(row.iconId)) issue('error', 'unknown-icon', key);
    used.add(row.iconId);
    // Alternate art participates in the picker, not the default image payload.
    for (const id of row.alternatives || []) alternatives.add(id);
  }
  for (const key of Object.keys(resources)) bind(key, key, false);
  for (const [key, target] of Object.entries(legacyKeys)) bind(key, target, true);
  for (const id of alternatives) if (!icons.has(id)) issue('error', 'unknown-alternate', id);
  const unbound = [...icons.keys()].filter(id => !used.has(id) && !alternatives.has(id));
  for (const id of unbound) issue('review', 'unbound-icon', id);

  const packages = [], installed = new Set();
  for (const { manifest: { id }, resources: actual, files } of rules) {
    if (installed.has(id)) issue('error', 'duplicate-icon-rule', id);
    installed.add(id);
    const bindings = expected.get(id) || new Map();
    const images = new Map();
    let legacy = 0, matched = 0, verified = 0;
    for (const [ref, row] of bindings) {
      if (row.legacy) legacy++;
      const path = 'assets/icons/' + row.iconId + '.webp';
      if (actual[ref] !== path) issue('error', 'icon-binding', row.key);
      else matched++;
      images.set(path, icons.get(row.iconId));
    }
    // Each image is hashed once per package, even for shared and legacy keys.
    for (const [path, icon] of images) {
      if (!files.has(path)) issue('error', 'missing-icon', id + '/' + path);
      else if (createHash('sha256').update(files.get(path)).digest('hex') !== icon?.sha256) {
        issue('error', 'icon-hash', id + '/' + path);
      } else verified++;
    }
    for (const ref of Object.keys(actual)) {
      if (ref.startsWith('icon.') && !bindings.has(ref)) issue('error', 'extra-icon-key', id + '/' + ref);
    }
    for (const path of files.keys()) {
      if (path.startsWith('assets/icons/') && path !== 'assets/icons/crest-license.json' && !images.has(path)) {
        issue('error', 'extra-icon-file', id + '/' + path);
      }
    }
    packages.push({ id, keys: bindings.size, legacy, matched, images: images.size, verified });
  }
  for (const id of expected.keys()) if (!installed.has(id)) issue('error', 'missing-icon-rule', id);
  return { indexed: icons.size, unbound: unbound.length, packages };
}
