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
    import { flushSessionSnapshot, resumeSessionSnapshot } from './src/utils/sessionSnapshot';
    setActivePinia(createPinia());
    const tabs = useTabsStore(); const tab = tabs.newUntitled('', 'edit');
    globalThis.writes = []; let release;
    globalThis.saveSession = async snap => {
      globalThis.writes.push(snap);
      if (globalThis.writes.length === 1) await new Promise(r => { release = r; });
    };
    tabs.markDirty(tab.id, '旧草稿');
    const first = flushSessionSnapshot();
    await new Promise(r => setTimeout(r, 0));
    const last = flushSessionSnapshot({ dropDirty: true });
    await new Promise(r => setTimeout(r, 0));
    if (globalThis.writes.length !== 1) throw Error('会话快照写入必须串行');
    release(); await Promise.all([first, last]);
    if (globalThis.writes[1] !== null) throw Error('退出丢弃草稿时最终快照应清空');
    resumeSessionSnapshot();
    await new Promise(r => setTimeout(r, 0));
    globalThis.saveSession = async () => { throw Error('磁盘不可写'); };
    if (await flushSessionSnapshot({ dropDirty: true }) !== false) throw Error('退出快照写入失败必须向调用方报告');
  ` },
  bundle: true, platform: 'node', format: 'esm', write: false,
  plugins: [{ name: 'apis', setup(b) {
    b.onResolve({ filter: /\.\.\/api\/(sessionApi|fileApi|imageApi)$/ }, a => ({ path: a.path, namespace: 'stub' }));
    b.onLoad({ filter: /sessionApi$/, namespace: 'stub' }, () => ({ contents: 'export const getSession = async () => null; export const setSession = s => globalThis.saveSession(s);' }));
    b.onLoad({ filter: /fileApi$/, namespace: 'stub' }, () => ({ contents: 'export const probeTextFile = async () => false; export const readFile = async () => null;' }));
    b.onLoad({ filter: /imageApi$/, namespace: 'stub' }, () => ({ contents: 'export const allowAssetDir = async () => {};' }));
  } }],
});
const dir = await mkdtemp(join(tmpdir(), 'fastmd-session-test-'));
try {
  const file = join(dir, 'test.mjs');
  await writeFile(file, bundled.outputFiles[0].text);
  const result = spawnSync(process.execPath, [file], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || String(result.error));
} finally { await rm(join(dir, 'test.mjs'), { force: true }); await rmdir(dir); }
console.log('会话快照顺序回归检查通过');
