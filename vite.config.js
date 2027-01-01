import { defineConfig, parseSync } from 'vite';
import { fileURLToPath } from 'node:url';
import { readFileSync, readdirSync } from 'node:fs';
import { lucideSprite } from './scripts/lucide-sprite.mjs';
import { diceShaders } from './scripts/dice-shaders.mjs';
import { ruleBoundary } from './scripts/rule-boundary.mjs';
import { rulesCatalogues } from './scripts/rules-catalogues.mjs';
import { uiMessages } from './scripts/ui-messages.mjs';

const modulePath = relative => fileURLToPath(new URL(relative, import.meta.url)).replaceAll('\\', '/');

export function developmentWatchIgnored(root = modulePath('./')) {
  const base = String(root).replaceAll('\\', '/').replace(/\/$/, '');
  // Windows directory watchers can prevent the atomic staging rename used by
  // local package installs. Ignore only this project's generated directories.
  return ['output', 'artifact', 'release', 'releases', 'release-check', 'coverage',
    'test-results', 'playwright-report', '.playwright-cli', 'dist'].map(name => `${base}/${name}/**`);
}

function sharedRuntimeWorkers() {
  const entries = new Map([
    [modulePath('./src/app/world-validation-work.js'), {
      expression: "new URL('./world-validation-worker.js', import.meta.url)",
      id: modulePath('./src/app/world-validation-worker.js'), name: 'world-validation-worker',
    }],
    [modulePath('./src/vision/background.js'), {
      expression: "new URL('./worker.js', import.meta.url)",
      id: modulePath('./src/vision/worker.js'), name: 'worker',
    }],
  ]);
  const workerEntries = new Set([...entries.values()].map(entry => entry.id));
  const workerDependencies = new Set(), bootDependencies = new Set();
  return {
    workerEntries, workerDependencies, bootDependencies,
    plugin: {
      name: 'shared-runtime-workers',
      apply: 'build',
      enforce: 'pre',
      transform(code, id) {
        const entry = entries.get(id.replaceAll('\\', '/'));
        if (!entry) return;
        if (!code.includes(entry.expression)) throw new Error(`Missing Worker URL in ${id}`);
        // Emit module Workers in the application graph. Each Worker still has
        // its own realm; only the downloaded pure module files are shared.
        const reference = this.emitFile({ type: 'chunk', id: entry.id, name: entry.name });
        return { code: code.replace(entry.expression, `import.meta.ROLLUP_FILE_URL_${reference}`), map: null };
      },
      buildEnd(error) {
        if (error) return;
        const visit = (id, collection) => {
          if (collection.has(id)) return;
          collection.add(id);
          for (const dependency of this.getModuleInfo(id)?.importedIds || []) visit(dependency, collection);
        };
        visit(modulePath('./src/hosted-main.js'), bootDependencies);
        bootDependencies.delete(modulePath('./src/hosted-main.js'));
        for (const entry of workerEntries) visit(entry, workerDependencies);
        for (const entry of workerEntries) workerDependencies.delete(entry);
        for (const dependency of bootDependencies) workerDependencies.delete(dependency);
        for (const dependency of workerDependencies) {
          if (/\.css$|\/node_modules\/leaflet\//.test(dependency)) {
            throw new Error(`Worker computation must not import browser presentation: ${dependency}`);
          }
        }
      },
      generateBundle(_options, bundle) {
        // Rollup file URL references use preliminary names while rendering.
        // Vite 8.4 does not replace those names in importedAssets for Workers.
        const emitted = new Map(Object.values(bundle).filter(chunk => chunk.type === 'chunk')
          .map(chunk => [chunk.preliminaryFileName, chunk.fileName]));
        for (const chunk of Object.values(bundle)) {
          const assets = chunk.viteMetadata?.importedAssets;
          if (!assets) continue;
          for (const file of [...assets]) {
            const resolved = emitted.get(file);
            if (resolved && resolved !== file) { assets.delete(file); assets.add(resolved); }
          }
        }
      },
    },
  };
}

const runtimeWorkers = sharedRuntimeWorkers();

export function stripUnusedLeafletRasterCss({ sourceDirectory = modulePath('./src') } = {}) {
  let unused = [];
  const optionalControls = [
    { selector: /\.leaflet-popup(?:\b|-)/, used: /\.(?:bindPopup|openPopup|togglePopup|setPopupContent)\s*\(|\b(?:L\.)?(?:popup\s*\(|Popup\b)/ },
    { selector: /\.leaflet-control-layers(?:\b|-)/, used: /\bcontrol\.layers\s*\(|\bControl\.Layers\b/ },
    { selector: /\.leaflet-control-scale(?:\b|-)/, used: /\bcontrol\.scale\s*\(|\bControl\.Scale\b/ },
    { selector: /\.leaflet-control-attribution(?:\b|-)/, used: /\battributionControl\s*:\s*true\b|\bcontrol\.attribution\s*\(|\bControl\.Attribution\b/ },
  ];
  const applicationSource = directory => readdirSync(directory, { withFileTypes: true }).map(entry => {
    const file = `${directory}/${entry.name}`;
    return entry.isDirectory() ? applicationSource(file) : entry.name.endsWith('.js') ? readFileSync(file, 'utf8') : '';
  }).join('\n');
  function hasDefaultMarker(source) {
    // Keep the upstream default icon heuristic when a future marker does not
    // provide its own icon. Current RPGmap markers all use application icons.
    let used = false;
    const visit = node => {
      if (!node || typeof node !== 'object') return;
      if (['CallExpression', 'NewExpression'].includes(node.type)
        && node.callee?.type === 'MemberExpression'
        && ['L', 'leaflet'].includes(node.callee.object?.name)
        && ['marker', 'Marker'].includes(node.callee.property?.name)) {
        const options = node.arguments[1];
        if (options?.type !== 'ObjectExpression' || !options.properties.some(property => property.key?.name === 'icon')) used = true;
      }
      for (const value of Object.values(node)) {
        if (Array.isArray(value)) value.forEach(visit);
        else if (value && typeof value === 'object') visit(value);
      }
    };
    // Independent modules cannot be concatenated into one valid program.
    // The scanner reads each module separately below.
    visit(parseSync('application.js', source).program);
    return used;
  }
  const hasDefaultMarkerIn = directory => readdirSync(directory, { withFileTypes: true }).some(entry => {
    const file = `${directory}/${entry.name}`;
    return entry.isDirectory() ? hasDefaultMarkerIn(file) : entry.name.endsWith('.js') && hasDefaultMarker(readFileSync(file, 'utf8'));
  });
  return {
    name: 'strip-unused-leaflet-raster-css',
    apply: 'build',
    enforce: 'post',
    buildStart() {
      const source = applicationSource(sourceDirectory);
      unused = optionalControls.filter(control => !control.used.test(source));
      if (!hasDefaultMarkerIn(sourceDirectory)) unused.push({ selector: /\.leaflet-default-icon-path\b/ });
    },
    transform: {
      order: 'pre',
      handler(code, id) {
        if (!/\/node_modules\/leaflet\/dist\/leaflet\.css$/.test(id.replaceAll('\\', '/'))) return;
        // Work before CSS minification/hashing, so enabling a control also
        // changes the asset URL and cannot reuse an obsolete browser cache.
        return { code: code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/([^{}]+)\{([^{}]*)\}/g, (rule, selector, declarations) => {
          const retained = selector.split(',').filter(value => !unused.some(control => control.selector.test(value)));
          // Shared rules retain their Tooltip/base selectors. This only
          // removes controls that the application does not instantiate.
          return retained.length ? `${retained.join(',')}{${declarations}}` : '';
        }), map: null };
      },
    },
  };
}

export default defineConfig(({ command }) => ({
  base: './',
  publicDir: false,
  server: { watch: { ignored: developmentWatchIgnored() } },
  resolve: {
    alias: [
      { find: /^leaflet$/, replacement: modulePath(command === 'build'
        ? './src/adapters/leaflet-hosted-browser.js' : './src/adapters/leaflet-browser.js') },
      { find: /^polygon-clipping$/, replacement: modulePath('./node_modules/polygon-clipping/dist/polygon-clipping.esm.js') },
    ],
  },
  plugins: [command === 'build' && ruleBoundary(), runtimeWorkers.plugin, stripUnusedLeafletRasterCss(), lucideSprite(modulePath('./src/ui/')), diceShaders(), rulesCatalogues(), uiMessages()],
  worker: {
    plugins: () => command === 'build' ? [ruleBoundary()] : [],
    format: 'es',
    rollupOptions: { treeshake: { moduleSideEffects: false } },
  },
  // hosted-main always connects to a local or remote world host. A dropped
  // connection must not start a second combat settlement on the projection.
  define: command === 'build' ? { __RPGMAP_HOSTED__: 'true' } : {},
  build: {
    manifest: true,
    target: 'esnext',
    modulePreload: false,
    outDir: 'dist',
    emptyOutDir: true,
    cssCodeSplit: true,
    assetsInlineLimit: 4096,
    rollupOptions: {
      treeshake: {
        moduleSideEffects(id) {
          const moduleId = id.replaceAll('\\', '/');
          return moduleId.endsWith('.css') || moduleId.includes('/node_modules/leaflet/')
            || /\/src\/adapters\/leaflet-(?:hosted-browser|svg-renderer)\.js$/.test(moduleId);
        },
      },
      output: {
        assetFileNames: 'assets/[name]-[hash][extname]',
        chunkFileNames: 'assets/[name]-[hash].js',
        entryFileNames: 'assets/[name]-[hash].js',
        codeSplitting: {
          groups: [
            {
              // The editor, game and worker all use the same pure geometry
              // and surface helpers. Keep one dependency and no UI imports.
              name: 'map-geometry',
              test: /[\\/]src[\\/](?:engine[\\/](?:geometry|state-access|tactical-grid|damage-space|floors|support)|measurement[\\/]units|elevation[\\/]model|vision[\\/]lighting-model|scene[\\/]field-space)\.js$|[\\/]node_modules[\\/](?:polygon-clipping|splaytree|robust-predicates)[\\/]/,
              includeDependenciesRecursively: false,
            },
            {
              // Shared browser controls used by both the map and editor.
              name: 'map-field-tools',
              test: /[\\/]src[\\/](?:interaction[\\/](?:opening-art|opening-motion|action-press)|ui[\\/]floor-strip|scene[\\/]field-(?:config|editor)|render[\\/]map-art|effects[\\/](?:terrain-fields|rim-paint)|status[\\/]stable-hash)\.js$/,
              includeDependenciesRecursively: false,
            },
            {
              name: 'runtime-contracts',
              test: id => runtimeWorkers.bootDependencies.has(id.replaceAll('\\', '/')),
              includeDependenciesRecursively: false,
            },
            {
              name: 'worker-runtime-core',
              test: id => runtimeWorkers.workerDependencies.has(id.replaceAll('\\', '/')),
              includeDependenciesRecursively: false,
            },
            {
              name: 'desktop-setup',
              test: /[\\/]src[\\/]app[\\/]desktop-setup\.(?:js|css)$/,
              includeDependenciesRecursively: false,
            },
            {
              // Shared by the card reader, character sheet and library. A
              // single text catalogue avoids fetching each tiny panel.
              name: 'compendium-items',
              test: /[\\/]src[\\/]ui[\\/](?:compendium[\\/](?:view|directory|transfer|preferences|icon-captions)|cards[\\/](?:context|download|inputs|passive-preview))\.js$/,
              includeDependenciesRecursively: false,
            },
            {
              name: 'card-reader',
              test: /[\\/]src[\\/]ui[\\/]cards[\\/](?:detail|exchange|reader(?:-[a-z]+)?)\.js$/,
              includeDependenciesRecursively: false,
            },
            {
              name: 'map-editor',
              test: /[\\/]src[\\/](?:map-editor[\\/].+|map-package[\\/]polygon-validation)\.(?:js|css)$/,
              includeDependenciesRecursively: false,
            },
            {
              name: 'ui-icons',
              test: /[\\/]node_modules[\\/]lucide[\\/]|[\\/]src[\\/]ui[\\/](?:icons|icon-catalog)\.js$/,
              includeDependenciesRecursively: false,
            },
            {
              name: 'dice-3d-engine',
              test: /[\\/]node_modules[\\/](?:three|cannon-es)[\\/]|[\\/]src[\\/]ui[\\/]dice3d[\\/](?:engine|physics|geometry|texture-atlas|audio|editor-modal|glb-loader)\.js$/,
              includeDependenciesRecursively: false,
            },
            {
              name: 'rule-card-editor',
              test: /[\\/]src[\\/]ui[\\/](?:rule-card-dialog|active-card-form|cards[\\/](?:studio|fields|templates))\.js$/,
              includeDependenciesRecursively: false,
            },
            {
              // The map can request portal/floor controls on its first frame.
              // Keep their imports independent of sheets, audio and journals.
              name: 'lazy-runtime-tools',
              test: /[\\/]src[\\/](?:ui[\\/](?:lazy-runtime-tools|icon-picker|level-up-wizard|combat-hud|battle[\\/](?:(?:bar|slot|reaction)-editor|meters|view)|audio-engine|audio-panel|handouts-panel)|aura[\\/]engine|library[\\/]ui|journal[\\/](?:ui|markdown)|content[\\/]archive|entities[\\/](?:xlsx-importer|avatar|actor-operations|canonical-delete|token-controller|sheet-manager|sheet-renderer|sheet-policy|ui-live)|entities[\\/]sheet[\\/].+|token[\\/](?:placement|naming)|status[\\/](?:definition-editor|quick-hud))\.js$/,
              includeDependenciesRecursively: false,
            },
            {
              name: 'map-runtime-core',
              test(id) {
                const moduleId = id.replaceAll('\\', '/');
                if (runtimeWorkers.workerEntries.has(moduleId)
                  || runtimeWorkers.workerDependencies.has(moduleId)
                  || runtimeWorkers.bootDependencies.has(moduleId)) return false;
                if (/\/node_modules\/(?:three|cannon-es)\//.test(moduleId)
                  || /\/src\/ui\/dice3d\/(?:engine|physics|geometry|texture-atlas|audio|editor-modal|glb-loader)\.js$/.test(moduleId)) return false;
                if (/\/node_modules\/lucide\//.test(moduleId) || /\/src\/ui\/(?:icons|icon-catalog)\.js$/.test(moduleId)) return false;
                if (/\/src\/(?:map-editor\/|map-package\/polygon-validation\.js$)/.test(moduleId)) return false;
                if (/\/src\/(?:engine\/opening-frame|interaction\/(?:opening-art|action-press)|render\/map-art)\.js$/.test(moduleId)) return false;
                if (/\/node_modules\/(?:leaflet|polygon-clipping)\//.test(moduleId)) return true;
                if (!moduleId.includes('/src/') || moduleId.includes('/src/ui/rule-import/')) return false;
                // The battle deck uses character-sheet projections. Keep it behind
                // the tools entry, including shared drag targets and on-demand editors.
                // The JSON import dialog imports the entire rules card reader.
                // Only the explicit import action needs it.
                if (moduleId.endsWith('/src/actions/ui/json-import.js')) return false;
                // The map already loads these badge and turn helpers statically.
                // Avoid a second import back into the map from the badge renderer.
                if (/\/src\/ui\/(?:cards\/(?:illustrations|edition)|battle\/(?:dialog|turn-warning))\.js$/.test(moduleId)) return true;
                if (moduleId.includes('/src/ui/compendium/') || moduleId.includes('/src/ui/battle/')) return false;
                if (/\/src\/ui\/(?:rule-card-dialog|active-card-form|cards\/(?!controls\.)[^/]+)\.js$/.test(moduleId)) return false;
                if (/\/src\/adapters\/installed-packages\.js$/.test(moduleId) || /\/src\/app\/desktop-setup\.(?:js|css)$/.test(moduleId)) return false;
                if (/\/src\/(?:ui\/(?:lazy-runtime-tools|portal-controls|floor-controls|compendium-browser|mcp-endpoint|icon-picker|level-up-wizard|combat-hud|audio-engine|audio-panel|handouts-panel)|aura\/engine|library\/ui|journal\/(?:ui|markdown)|map-package\/default-map|multiplayer\/server-bootstrap|world\/(?:bootstrap|constants|package-upgrades))\.js$/.test(moduleId)) return false;
                if (/\/src\/entities\/(?:xlsx-importer|avatar|actor-operations|canonical-delete|token-controller|sheet-manager|sheet-renderer|sheet-policy|ui-live)\.js$/.test(moduleId)
                  || /\/src\/entities\/sheet\//.test(moduleId)
                  || /\/src\/token\/(?:placement|naming)\.js$/.test(moduleId)
                  || /\/src\/status\/(?:definition-editor|quick-hud)\.js$/.test(moduleId)) return false;
                // Registry validation also runs on the management page. Keeping its pure
                // helpers outside this lazy group avoids a static edge into the game runtime.
                return !/\/src\/(?:hosted-main|app\/storage-adapter|ruleset\/metadata|world\/(?:manager|setup)|vision\/occlusion-model|map-package\/(?:constants|contract|registry|builtins|ruins-assets))\.js$/.test(moduleId);
              },
              includeDependenciesRecursively: false,
            },
          ],
        }
      }
    }
  }
}));
