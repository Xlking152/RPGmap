export const LANZHOU_EXPORT_PRESETS = Object.freeze({
  '1.1.5': Object.freeze({
    version: '1.1.5', published: true, snapshot: null, sourceMapVersion: '1.1.0',
    fingerprint: '6b4c7c7fe7bf2a09fcb4d2ab147c3046f70c1b5ec47ae07f3b8ff07f324a78b3',
  }),
  '1.2.0': Object.freeze({
    version: '1.2.0', published: true, snapshot: null, sourceMapVersion: '1.2.0',
    fingerprint: '82096099e2cdff3c1104b65cb3ccbc980eeacf1bef71431778d4f084deb18e43',
  }),
});

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

export function resolveLanzhouExportPreset(version = '1.2.0') {
  if (!Object.hasOwn(LANZHOU_EXPORT_PRESETS, version)) fail('map_export_version_unknown', `Unsupported Lanzhou export version: ${version}`);
  return LANZHOU_EXPORT_PRESETS[version];
}

export function verifyLanzhouExportReceipt(inspected, preset) {
  if (inspected.manifest.id !== 'northern-song-lanzhou-1104' || inspected.manifest.version !== preset.version) {
    fail('map_export_identity_mismatch', 'The map content does not match the selected export version');
  }
  if (inspected.fingerprint !== preset.fingerprint) {
    fail(preset.published ? 'map_release_fingerprint_mismatch' : 'map_candidate_fingerprint_mismatch',
      `Lanzhou ${preset.version} content differs from its frozen receipt (${inspected.fingerprint}); refusing to redefine this version`);
  }
  return inspected;
}
