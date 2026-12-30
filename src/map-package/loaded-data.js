// Only use on private JSON from a map loader. Public authoring inputs and
// adapters can be mutable and must retain the normal geometry checks.
export function freezeLoadedData(value) {
  if (!value || typeof value !== 'object') return value;
  Object.values(value).forEach(freezeLoadedData);
  return Object.freeze(value);
}
