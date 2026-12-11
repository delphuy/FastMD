import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const bundled = await build({
  stdin: { resolveDir: process.cwd(), loader: 'ts', contents: `
    import { createPinia, setActivePinia } from 'pinia';
    import { useFleetingStore } from './src/stores/fleetingStore';
    setActivePinia(createPinia());
    const store = useFleetingStore();
    store.loaded = true;
    globalThis.writes = [];
    let release;
    globalThis.save = async notes => {
      globalThis.writes.push(notes.map(n => n.text));
      if (globalThis.writes.length === 1) await new Promise(r => { release = r; });
    };
    const a = store.add('甲');
    await new Promise(r => setTimeout(r, 0));
    const b = store.add('乙');
    await new Promise(r => setTimeout(r, 0));
    if (globalThis.writes.length !== 1) throw Error('闪念写入必须串行');
    release(); await Promise.all([a, b]);
    if (globalThis.writes[1].join(',') !== '乙,甲') throw Error('连续闪念不能丢失');
    globalThis.save = async () => { throw Error('磁盘不可写'); };
    try { await store.add('丙'); throw Error('预期保存失败'); } catch (e) { if (e.message !== '磁盘不可写') throw e; }
    if (store.notes.map(n => n.text).join(',') !== '乙,甲') throw Error('失败后不得影响已有闪念');
  ` },
  bundle: true, platform: 'node', format: 'esm', write: false,
  plugins: [{ name: 'fleeting-api', setup(b) {
    b.onResolve({ filter: /\.\.\/api\/fleetingApi$/ }, () => ({ path: 'api', namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const getFleetingNotes = async () => []; export const saveFleetingNotes = notes => globalThis.save(notes);' }));
  } }],
});
const dir = await mkdtemp(join(tmpdir(), 'fastmd-note-test-'));
try {
  const file = join(dir, 'test.mjs');
  await writeFile(file, bundled.outputFiles[0].text);
  const result = spawnSync(process.execPath, [file], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || String(result.error));
} finally { await rm(join(dir, 'test.mjs'), { force: true }); await rmdir(dir); }
console.log('闪念并发和失败回归检查通过');
