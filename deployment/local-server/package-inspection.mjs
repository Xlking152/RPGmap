import { inspectMapArchive } from '../../src/packages/map-archive.js';
import { inspectRulesetArchive } from './ruleset-manifest.mjs';

function previewCards(pack) {
  const { packId, revision, compatibility } = pack;
  const count = pack.cards.length, categoryCount = pack.categories?.length || 0;
  const title = pack.title || packId;
  const parts = ['随包规则卡', title + ' ' + revision, count + ' 张', categoryCount + ' 个目录', '玩家可见'];
  if (compatibility?.resources?.length) parts.push('依赖资源 ' + compatibility.resources.length + ' 项');
  if (compatibility?.extensions?.length) parts.push('依赖扩展 ' + compatibility.extensions.length + ' 个');
  return { packId, revision, count, title, categoryCount, visibility: 'players', summary: parts.join(' · '),
    ...(compatibility && { compatibility }) };
}

// Inspection validates static contents only. A ruleset entry must not execute
// until the user accepts the installation of its trusted contract package.
export function inspectContentPackage(kind, bytes) {
  const inspected = kind === 'map' ? inspectMapArchive(bytes) : inspectRulesetArchive(bytes);
  const { manifest, files, fingerprint } = inspected;
  return {
    kind, title: String(manifest.title || manifest.name || manifest.id).slice(0, 200),
    id: manifest.id, version: manifest.version, format: manifest.format,
    compatibility: { formatVersion: manifest.formatVersion,
      ...(kind === 'map' ? { mapPackageApiVersion: manifest.mapPackageApiVersion } : { rulesetApiVersion: manifest.apiVersion }),
      ...(manifest.compatibility === undefined ? {} : { authorDeclaration: manifest.compatibility }),
    },
    filesCount: files.size, archiveBytes: bytes.length, fingerprint,
    ...(kind === 'ruleset' && {
      dependencies: inspected.dependencies, resources: inspected.resources,
      ui: manifest.ui ?? null, migrations: inspected.migrations,
    }),
    ...(inspected.cardPacks?.length && { cardPacks: inspected.cardPacks.map(previewCards) }),
  };
}
