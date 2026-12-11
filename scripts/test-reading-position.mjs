import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const bundled = await build({
  stdin: { resolveDir: process.cwd(), loader: 'ts', contents: `
    import { createPinia, setActivePinia } from 'pinia';
    import { useTabsStore } from './src/stores/tabsStore';
    import { useReadingPosition } from './src/composables/useReadingPosition';
    setActivePinia(createPinia());
    const tabs = useTabsStore();
    const tab = tabs.openFile({ path: 'C:/test.md', content: '正文', encoding: 'utf-8', hadBom: false, isUtf8: true, hadDecodeErrors: false }, 'edit');
    globalThis.savedPositions = [];
    let ratio = null;
    const engine = { captureReadingRatio: () => ratio };
    const reading = useReadingPosition({ engineOf: () => engine, activeEngine: () => engine, isEnabled: () => true });
    await reading.loadCache();
    reading.onTabSwitchAway(tab);
    if (globalThis.savedPositions.length) throw Error('引擎未就绪不得覆盖原阅读位置');
    ratio = 0;
    reading.onTabSwitchAway(tab);
    if (globalThis.savedPositions.length !== 1 || globalThis.savedPositions[0]['C:/test.md'].ratio !== 0) throw Error('回到文首必须覆盖旧的阅读位置');
  ` },
  bundle: true, platform: 'node', format: 'esm', write: false,
  plugins: [{ name: 'apis', setup(b) {
    b.onResolve({ filter: /\.\.\/api\/(fileApi|readingPosApi)$/ }, a => ({ path: a.path, namespace: 'stub' }));
    b.onLoad({ filter: /fileApi$/, namespace: 'stub' }, () => ({ contents: 'export const probeTextFile = async () => false; export const readFile = async () => null;' }));
    b.onLoad({ filter: /readingPosApi$/, namespace: 'stub' }, () => ({ contents: `
      export const getReadingPositions = async () => ({ 'C:/test.md': { ratio: 0.8, line: 1, atMs: 1 } });
      export const setReadingPositions = async m => { globalThis.savedPositions.push(m); };
    ` }));
  } }],
});
const dir = await mkdtemp(join(tmpdir(), 'fastmd-position-test-'));
try {
  const file = join(dir, 'test.mjs');
  await writeFile(file, bundled.outputFiles[0].text);
  const result = spawnSync(process.execPath, [file], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || String(result.error));
} finally { await rm(join(dir, 'test.mjs'), { force: true }); await rmdir(dir); }
console.log('阅读位置回到文首回归检查通过');
