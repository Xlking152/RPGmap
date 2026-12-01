import { parseArgs } from 'node:util';

const artPackages = Object.freeze({ '1.1.1': 'art-map-slice', '1.1.2': 'art-map-slice-v2' });

export function readUiReviewOptions(args, { defaultArtReview = false } = {}) {
  const { values } = parseArgs({ args, options: {
    'art-review': { type: 'boolean' }, 'art-version': { type: 'string' }, interactive: { type: 'boolean' },
    'map-25d': { type: 'boolean' }, northgate: { type: 'string' }, city: { type: 'string' },
  } });
  if (values.city !== undefined) {
    if (!['check', 'play', 'workbench'].includes(values.city) || values.northgate || values['art-version'] || values['map-25d'] || values['art-review'])
      throw new Error('Unknown or conflicting full-city room options');
    return { artReview: true, mapVersion: '1.2.0', interactive: values.interactive === true,
      sessionName: 'city-' + values.city, archiveDirectory: 'city-art-package' };
  }
  const phase = values.northgate;
  if (phase !== undefined && !['before', 'after', 'play', 'tactics'].includes(phase)) throw new Error('Unknown northgate room');
  const map25d = values['map-25d'] === true || Boolean(phase);
  const artReview = map25d || defaultArtReview || values['art-review'] === true || values['art-version'] !== undefined;
  const mapVersion = artReview ? values['art-version'] ?? (map25d ? '1.1.2' : '1.1.1') : '1.1.0';
  if (artReview && !Object.hasOwn(artPackages, mapVersion)) throw new Error('Unknown isolated art-review version');
  if (map25d && mapVersion !== '1.1.2') throw new Error('The 2.5D sample requires the 1.1.2 map');
  return {
    artReview, mapVersion, interactive: values.interactive === true,
    sessionName: phase ? `northgate-${phase}` : map25d ? 'lanzhou-25d-room' : !artReview ? 'ui-local-session' : mapVersion === '1.1.1' ? 'ui-art-session' : `ui-art-session-${mapVersion}`,
    archiveDirectory: artReview ? artPackages[mapVersion] : null,
  };
}
