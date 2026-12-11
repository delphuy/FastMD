import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(new URL('../src/utils/mdTable.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { compactBlock, parseTable, splitCells } = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);

const original = compactBlock(['', '标题'], [['a|b', '原有\\|转义 | 新管道']], ['center', 'right']);
const parsed = parseTable(original, 2, 4);
assert.deepEqual(parsed.header, ['', '标题'], '空表头也应可重新编辑');
assert.deepEqual(parsed.rows, [['a\\|b', '原有\\|转义 \\| 新管道']], '管道符及已有转义不得改变列结构');
assert.deepEqual(parsed.align, ['center', 'right'], '保存表格时应保留对齐方式');
assert.deepEqual(splitCells('| x\\\\| y |'), ['x\\\\', 'y'], '偶数个反斜线之后的管道符是列分隔符');
assert.equal(parseTable(['前置 | 文本', ...original], 3, 1).startLine, 1, '前一行含管道符时仍应定位正确表头');
assert.deepEqual(splitCells(compactBlock(['a||b'], [], ['none'])[0]), ['a\\|\\|b'], '连续管道符均应转义');
console.log('表格弹窗的数据往返与特殊字符检查通过');
