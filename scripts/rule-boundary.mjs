// Keep the source registry available to synchronous Node tooling. All runtime
// bundles start empty. Fail the build if another static edge bypasses this cut.
export function ruleBoundary({ distribution = [], owner = null } = {}) {
  return {
    name: 'rpgmap-runtime-rule-boundary', enforce: 'pre',
    load(id) {
      const file = id.replaceAll('\\', '/');
      if (file.endsWith('/src/ruleset/source-defaults.js')) {
        return 'export const developmentRules = [], developmentGlyphs = "", distribution = ' + JSON.stringify(distribution) + ';';
      }
      if (file.endsWith('/deployment/local-server/source-rules.mjs')) return 'export const developmentArchive = null;';
      const concrete = /\/src\/rulesets\/([^/]+)\//.exec(file);
      if (concrete && concrete[1] !== owner) this.error('运行模块不能直接依赖其他规则实现 ' + file);
    },
  };
}
