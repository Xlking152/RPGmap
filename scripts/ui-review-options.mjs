import { parseArgs } from 'node:util';

const artPackages = Object.freeze({ '1.1.1': 'art-map-slice', '1.1.2': 'art-map-slice-v2' });

export function readUiReviewOptions(args, { defaultArtReview = false } = {}) {
  const { values } = parseArgs({ args, options: {
    'art-review': { type: 'boolean' }, 'art-version': { type: 'string' }, interactive: { type: 'boolean' },
    'map-25d': { type: 'boolean' },
  } });
  const map25d = values['map-25d'] === true;
  const artReview = map25d || defaultArtReview || values['art-review'] === true || values['art-version'] !== undefined;
  const mapVersion = artReview ? values['art-version'] ?? (map25d ? '1.1.2' : '1.1.1') : '1.1.0';
  if (artReview && !Object.hasOwn(artPackages, mapVersion)) throw new Error('Unknown isolated art-review version');
  if (map25d && mapVersion !== '1.1.2') throw new Error('The 2.5D sample requires the 1.1.2 map');
  return {
    artReview, mapVersion, interactive: values.interactive === true,
    sessionName: map25d ? 'lanzhou-25d-room' : !artReview ? 'ui-local-session' : mapVersion === '1.1.1' ? 'ui-art-session' : `ui-art-session-${mapVersion}`,
    archiveDirectory: artReview ? artPackages[mapVersion] : null,
  };
}
