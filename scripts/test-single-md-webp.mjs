import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const bundled = await build({
  stdin: { resolveDir: process.cwd(), loader: 'ts', contents: `
    import { bundleMarkdownDetailed } from './src/convert/bundleSingleMd';
    const bytes = new Uint8Array([82,73,70,70,0,0,0,0,87,69,66,80]);
    globalThis.fetch = async () => new Response(bytes, { status: 200, headers: { 'content-type': 'image/webp' } });
    const result = await bundleMarkdownDetailed('![图片](a.webp)', 'C:/notes/test.md');
    if (result.embedded !== 1 || !result.md.includes('data:image/webp;base64,UklGRgAAAABXRUJQ')) throw Error('单文件导出必须保留 WebP 字节和 MIME');
  ` },
  bundle: true, platform: 'node', format: 'esm', write: false,
  plugins: [{ name: 'tauri-asset', setup(b) {
    b.onResolve({ filter: /^@tauri-apps\/api\/core$/ }, () => ({ path: 'asset', namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const convertFileSrc = p => "asset://localhost/" + p;' }));
  } }],
});
const dir = await mkdtemp(join(tmpdir(), 'fastmd-webp-test-'));
try {
  const file = join(dir, 'test.mjs');
  await writeFile(file, bundled.outputFiles[0].text);
  const result = spawnSync(process.execPath, [file], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || String(result.error));
} finally { await rm(join(dir, 'test.mjs'), { force: true }); await rmdir(dir); }
console.log('单文件 Markdown WebP 导出回归检查通过');
