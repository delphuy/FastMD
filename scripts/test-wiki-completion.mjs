import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const bundled = await build({
  stdin: { resolveDir: process.cwd(), loader: 'ts', contents: `
    import { EditorState } from '@codemirror/state';
    import { autocompletion, CompletionContext } from '@codemirror/autocomplete';
    import { wikiLinkCmExtension, wikiCompletionSource } from './src/adapters/cmWikiLink';
    import { setWikiRenderContext } from './src/utils/wikiLink';
    const builtin = () => null;
    const state = EditorState.create({ doc: '[[测试', extensions: [autocompletion({ override: [builtin, wikiCompletionSource] }), wikiLinkCmExtension] });
    if (state.doc.toString() !== '[[测试') throw Error('Markdown 编辑器应能加载包含 Wiki 扩展的文档');
    setWikiRenderContext({ files: ['/notes/测试文档.md'] });
    const result = wikiCompletionSource(new CompletionContext(state, state.doc.length, false));
    if (!result?.options.some(option => option.label === '测试文档')) throw Error('Wiki 链接补全应保留工作区文件候选');
  ` },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const dir = await mkdtemp(join(tmpdir(), 'fastmd-wiki-test-'));
try {
  const file = join(dir, 'test.mjs');
  await writeFile(file, bundled.outputFiles[0].text);
  const result = spawnSync(process.execPath, [file], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || String(result.error));
} finally { await rm(join(dir, 'test.mjs'), { force: true }); await rmdir(dir); }
console.log('Markdown 补全配置回归检查通过');
