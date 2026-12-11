import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const bundled = await build({
  stdin: {
    contents: `
      import { createPinia, setActivePinia } from 'pinia';
      import { useTabsStore } from './src/stores/tabsStore';
      import { queueDocumentSave } from './src/utils/documentSaveQueue';
      import { archiveFleetingNote } from './src/utils/archiveFleeting';
      import { bytesToEmbeddedImageUri } from './src/convert/docxAssets';
      import { captureScrollRatio } from './src/adapters/scrollRestore';
      import { restoreHistorySafely, resolveHistoryTarget } from './src/utils/restoreHistory';
      import { saveTabsForClose } from './src/utils/documentSaveQueue';
      setActivePinia(createPinia());
      const tabs = useTabsStore();
      const tab = tabs.newUntitled('', 'edit');
      tabs.markDirty(tab.id, '第一版');
      tabs.markDirty(tab.id, '第一版及后续输入');
      tabs.markSaved(tab.id, '第一版');
      if (!tab.isDirty || tab.savedContent !== '第一版') throw Error('保存期间的后续输入应保持未保存状态');
      tabs.markSaved(tab.id, tab.content);
      if (tab.isDirty) throw Error('保存当前内容后应标记为已保存');
      const template = tabs.newUntitled('模板正文', 'edit');
      tabs.markDirty(template.id, '修改');
      tabs.markDirty(template.id, '模板正文');
      if (!template.isDirty) throw Error('未保存的模板正文恢复原样后仍须提示保存');
      const events = [];
      let release;
      const first = queueDocumentSave(tab.id, async () => { events.push('旧开始'); await new Promise(r => { release = r; }); events.push('旧结束'); });
      await new Promise(r => setTimeout(r, 0));
      const second = queueDocumentSave(tab.id, async () => { events.push('新开始'); });
      await new Promise(r => setTimeout(r, 0));
      if (events.join(',') !== '旧开始') throw Error('同一文档的保存必须串行');
      release();
      await Promise.all([first, second]);
      if (events.join(',') !== '旧开始,旧结束,新开始') throw Error('保存顺序错误');
      const failed = queueDocumentSave(tab.id, async () => { throw Error('磁盘错误'); });
      const retry = queueDocumentSave(tab.id, async () => '重试成功');
      await failed.catch(() => {});
      if (await retry !== '重试成功') throw Error('失败的保存不得阻塞后续重试');
      let content = '原文'; let removed = false;
      const archive = (insert) => archiveFleetingNote('闪念', insert, () => content, async () => { removed = true; });
      if (await archive(null) || removed) throw Error('引擎未就绪时不能删除闪念');
      if (await archive(() => false) || removed) throw Error('插入未生效时不能删除闪念');
      if (await archive(() => { content += '其他输入'; return false; }) || removed) throw Error('其他输入不能冒充闪念插入成功');
      if (!(await archive(text => { content += text; return true; })) || !removed) throw Error('确认插入后才能删除闪念');
      const webp = new Uint8Array([82,73,70,70,0,0,0,0,87,69,66,80]);
      if (!bytesToEmbeddedImageUri(webp, 'png').startsWith('data:image/webp;base64,')) throw Error('WebP 必须标记为真实 MIME 类型');
      if (captureScrollRatio(() => null) !== null) throw Error('引擎未就绪不能当作文首');
      if (captureScrollRatio(() => ({ scrollHeight: 1000, clientHeight: 200, scrollTop: 0 })) !== 0) throw Error('文首应记录为零');
      let current = '恢复前'; let saved = false;
      const restore = (snapshot, save) => restoreHistorySafely('历史', () => current, v => { current = v; }, snapshot, save);
      if (await restore(async () => { throw Error('留档失败'); }, async () => true)) throw Error('留档失败不得恢复');
      if (current !== '恢复前') throw Error('留档失败不得更改正文');
      if (await restore(async () => { current = '留档时继续输入'; }, async () => true)) throw Error('留档期间修改不得被覆盖');
      if (!(await restore(async () => {}, async () => { saved = true; return true; })) || !saved || current !== '历史') throw Error('恢复后应保存指定文档');
      const historyTabs = [{ id: '甲', path: 'a.md' }, { id: '乙', path: 'b.md' }];
      if (resolveHistoryTarget(historyTabs, '甲', 'a.md') !== historyTabs[0]) throw Error('切换标签后仍应恢复到原文档');
      if (resolveHistoryTarget(historyTabs, '甲', 'b.md') !== null) throw Error('文档路径改变时不得恢复到其他文件');
      if (resolveHistoryTarget(historyTabs.slice(1), '甲', 'a.md') !== null) throw Error('原标签关闭后不得恢复到别的文档');
      let valid = true; current = '恢复前';
      if (await restoreHistorySafely('历史', () => current, v => { current = v; }, async () => { valid = false; }, async () => true, () => valid)) throw Error('留档期间关闭或改名必须中止恢复');
      if (current !== '恢复前') throw Error('目标失效后不得修改文档');
      const untitled = { isDirty: true, path: null };
      if (await saveTabsForClose([untitled], async () => false)) throw Error('取消另存不得关闭未命名文档');
      if (!untitled.isDirty) throw Error('取消另存不得丢弃草稿');
      if (await saveTabsForClose([untitled], async () => true)) throw Error('保存期间出现新输入不得关闭');
      if (!(await saveTabsForClose([untitled], async t => { t.isDirty = false; return true; }))) throw Error('成功保存后应允许关闭');
    `,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  plugins: [{
    name: 'stub-unused-file-api',
    setup(b) {
      b.onResolve({ filter: /\.\.\/api\/fileApi$/ }, () => ({ path: 'file-api', namespace: 'stub' }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const probeTextFile = () => {}; export const readFile = () => {};' }));
    },
  }],
});
const { spawnSync } = await import('node:child_process');
const dir = await mkdtemp(join(tmpdir(), 'fastmd-save-test-'));
try {
  const file = join(dir, 'test.mjs');
  await writeFile(file, bundled.outputFiles[0].text);
  const result = spawnSync(process.execPath, [file], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || String(result.error));
} finally {
  await rm(join(dir, 'test.mjs'), { force: true });
  await rmdir(dir);
}
console.log('保存状态回归检查通过');
