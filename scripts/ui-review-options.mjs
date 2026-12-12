import { parseArgs } from 'node:util';

const artPackages = Object.freeze({ '1.1.1': 'art-map-slice', '1.1.2': 'art-map-slice-v2' });
const cityPackages = Object.freeze({
  '1.1.2': 'city-2d-package',
  '1.1.3': 'city-2d-package-113',
  '1.1.4': 'city-2d-package-114',
  '1.1.5': 'city-2d-package-115',
});

export function readUiReviewOptions(args, { defaultArtReview = false } = {}) {
  const { values } = parseArgs({ args, options: {
    'art-review': { type: 'boolean' }, 'art-version': { type: 'string' }, interactive: { type: 'boolean' },
    northgate: { type: 'string' }, city: { type: 'string' }, run: { type: 'string' },
  } });
  if (values.run !== undefined && (!values.city || !/^[a-z0-9]{1,24}$/.test(values.run))) {
    throw new Error('Use a short alphanumeric run name for an isolated city room');
  }
  if (values.city !== undefined) {
    const mapVersion = values['art-version'] ?? '1.1.2';
    if (!['check', 'play', 'workbench'].includes(values.city) || values.northgate !== undefined || !Object.hasOwn(cityPackages, mapVersion) || values['art-review'])
      throw new Error('Unknown or conflicting full-city room options');
    if (mapVersion !== '1.1.2' && !values.run) throw new Error('The city candidate requires an isolated --run name');
    return { artReview: true, mapVersion, interactive: values.interactive === true,
      sessionName: ['city', values.city, values.run].filter(Boolean).join('-'), archiveDirectory: cityPackages[mapVersion] };
  }
  const phase = values.northgate;
  if (phase !== undefined && !['before', 'after', 'play', 'tactics'].includes(phase)) throw new Error('Unknown northgate room');
  const artReview = Boolean(phase) || defaultArtReview || values['art-review'] === true || values['art-version'] !== undefined;
  const mapVersion = artReview ? values['art-version'] ?? (phase ? '1.1.2' : '1.1.1') : '1.1.0';
  if (artReview && !Object.hasOwn(artPackages, mapVersion)) throw new Error('Unknown isolated art-review version');
  if (phase && mapVersion !== '1.1.2') throw new Error('The north gate room requires the 1.1.2 map');
  return {
    artReview, mapVersion, interactive: values.interactive === true,
    sessionName: phase ? `northgate-${phase}` : !artReview ? 'ui-local-session' : mapVersion === '1.1.1' ? 'ui-art-session' : `ui-art-session-${mapVersion}`,
    archiveDirectory: artReview ? artPackages[mapVersion] : null,
  };
}
