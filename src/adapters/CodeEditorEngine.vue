<script setup lang="ts">
/**
 * ★ 代码编辑引擎（CodeMirror 6 自建装配，2026-10-09）。
 * 实现 CommonEngineHandle 契约（IMarkdownEngine.ts）；Markdown 专属方法
 * （wrapSelection/setHeading/togglePageFullscreen/exportPdf）刻意不暴露。
 * 语言包按扩展名动态 import（不进首屏 chunk，D4）；亮暗主题经 Compartment 切换。
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { basicSetup } from 'codemirror';

import { mkFindExtension, setCmFind } from './findHighlight';
import type { FindOptions } from '../utils/mdReplace';
import { focusLineExtension, setFocusMode, setFocusScope } from './cmFocusLine';
import { typewriterExtension, setTypewriterMode } from './cmTypewriter';
import { captureScrollRatio, captureScrollTop, restoreScrollRatio, restoreScrollTop } from './scrollRestore';
import { smoothScrollTop } from '../utils/smoothScroll';
import { codeDarkTheme, codeLightTheme } from './codeTheme';
import { buildLanguageExtensions } from './codeLanguage';
import type { EditorCtxPayload } from './IMarkdownEngine';
import type { ThemeKind } from '../api/types';

const props = defineProps<{
  modelValue: string;
  theme: ThemeKind;
  /** 文档路径（null = 未保存新建）：同一组件实例切换文件时按新扩展名重载语言包 */
  path: string | null;
  /** 专注模式（设置-编辑器，与 md 引擎同一开关）：当前段落清晰、其余行淡出 */
  focusMode?: boolean;
  /** 专注粒度（设置-编辑器「专注粒度」，与 md 引擎同一档位）：
   *  paragraph = 整块清晰（默认）/ line = 仅光标所在行清晰 */
  focusScope?: 'paragraph' | 'line';
  /** 自动换行（设置 codeLineWrap，默认关）：开则长行折到下一视觉行，关则横向滚动。
   *  md 内核的换行由 md-editor-v3 恒开，这一档只管本引擎（长 URL / 长日志此前会被截断） */
  lineWrap?: boolean;
  /** 打字机模式（设置-编辑器，与 md 引擎同一开关）：光标行保持视口垂直居中 */
  typewriterMode?: boolean;
  /** 锁定阅读（坑 2 裁决）：激活标签的文档级防误触锁。锁定 = editable 关 + 文档变更事务
   *  一律丢弃（编辑器内打字/粘贴/撤销全静默失效）；外层已守门拦「假成功」提示，这里只做最后防线 */
  readLocked?: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', v: string): void;
  (e: 'save'): void;
  (e: 'cursor', pos: { line: number; col: number }): void;
  /** 编辑区右键：上层在同一坐标弹编辑菜单（刷新 / 全屏 / 专注模式 / 搜索·复制·粘贴代码） */
  (e: 'editorContext', pos: EditorCtxPayload): void;
}>();

const rootRef = ref<HTMLElement | null>(null);
let view: EditorView | null = null;

/** 语言加载请求序号（P1-3）：快速切文件时旧 loader 后返回不得 reconfigure，防语言包错配 */
let langSeq = 0;

const themeComp = new Compartment();
const langComp = new Compartment();
const wrapComp = new Compartment();
const lockComp = new Compartment();

/** 锁定阅读扩展（坑 2 裁决）：CM6 层双保险。
 *  ① editable.of(false)：DOM 不可编辑，用户输入（打字/粘贴/拖放）不再产生事务；
 *  ② transactionFilter：编程派发的文档变更（引擎 replaceDocText/replaceRange/insert、
 *    undo/redo 等）也一律丢弃——返回空数组即「事务被替换为零个 spec」→ 文档不变。
 *    注意 CM6 的 filter 签名只接受 TransactionSpec | TransactionSpec[]（不能返回 false）；
 *    非文档事务（选区/滚动/Compartment 重配）原样直通，锁定期间仍可选中复制。
 *  切标签的内容替换（modelValue watcher）带 filter:false 绕过本过滤器，不受锁影响 */
const readLockExt = [
  EditorView.editable.of(false),
  EditorState.transactionFilter.of((tr) => (tr.docChanged ? [] : tr)),
];

/** 语言查找键：取路径最后一段完整文件名（codeLanguage 先查文件名表再查扩展名表，
 *  Cargo.lock / Dockerfile / .editorconfig 等特殊全名才能命中） */
function extOf(p: string | null): string {
  if (!p) return '';
  return p.split(/[\\/]/).pop() ?? '';
}

/** 光标位置 → 状态栏 L:C 口径（与 MdEditorV3Engine 的 emit 一致） */
function emitCursor(): void {
  if (!view) return;
  const head = view.state.selection.main.head;
  const line = view.state.doc.lineAt(head);
  emit('cursor', { line: line.number, col: head - line.from + 1 });
}

async function loadLanguage(ext: string): Promise<void> {
  const mySeq = ++langSeq;
  const extensions = await buildLanguageExtensions(ext);
  if (mySeq !== langSeq) return; // 过期请求（已切走）：直接丢弃，不 reconfigure
  view?.dispatch({ effects: langComp.reconfigure(extensions) });
}

// 专注模式：开关写进 cmFocusLine 的模块级标志（构造期即读取，故首挂也生效）；
// 空事务只为触发 ViewPlugin 重算装饰，不改文档内容
watch(
  () => props.focusMode,
  (on) => {
    setFocusMode(!!on);
    view?.dispatch({});
  },
  { immediate: true },
);

// 专注粒度：与开关同一流转（写模块级配置 + 空事务重算）；缺省按 paragraph 兜底，
// 与 Rust 侧 default_focus_scope 同口径
watch(
  () => props.focusScope,
  (scope) => {
    setFocusScope(scope ?? 'paragraph');
    view?.dispatch({});
  },
  { immediate: true },
);

// 打字机模式：与专注开关同一流转（写模块级配置 + 空事务刷新）；插件在 update
// 里消费「刚开启」的挂起居中，开关打开即把当前行滚到视口中央
watch(
  () => props.typewriterMode,
  (on) => {
    setTypewriterMode(!!on);
    view?.dispatch({});
  },
  { immediate: true },
);

onMounted(() => {
  if (!rootRef.value) return;
  view = new EditorView({
    state: EditorState.create({
      doc: props.modelValue,
      extensions: [
        basicSetup,
        mkFindExtension,
        focusLineExtension,
        typewriterExtension,
        themeComp.of(props.theme === 'dark' ? codeDarkTheme : codeLightTheme),
        langComp.of([]),
        wrapComp.of(props.lineWrap ? EditorView.lineWrapping : []),
        lockComp.of(props.readLocked ? readLockExt : []),
        keymap.of([
          {
            key: 'Mod-s',
            run: () => {
              emit('save');
              return true;
            },
          },
        ]),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) emit('update:modelValue', u.state.doc.toString());
          if (u.selectionSet || u.focusChanged) emitCursor();
        }),
      ],
    }),
    parent: rootRef.value,
  });
  void loadLanguage(extOf(props.path));
});

// 同一实例切换文件：按新扩展名重载语言包
watch(
  () => props.path,
  (p) => {
    void loadLanguage(extOf(p));
  },
);

// 外部内容替换（切文件/会话恢复/另存）：仅在与当前 doc 不同时回写，避免光标跳回文档头。
// filter:false 让这次替换绕过锁定过滤器——锁定两个 code 标签之间互切时内容必须能换上
watch(
  () => props.modelValue,
  (v) => {
    if (!view || view.state.doc.toString() === v) return;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: v }, filter: false });
  },
);

// 锁定阅读翻转（Compartment 重配，不重建视图/内容）：外层 Workbench 传激活标签的锁状态
watch(
  () => props.readLocked,
  (on) => {
    view?.dispatch({ effects: lockComp.reconfigure(on ? readLockExt : []) });
  },
);

// 亮暗主题跟随设置（Compartment 重配，不重建视图）
watch(
  () => props.theme,
  (t) => {
    view?.dispatch({
      effects: themeComp.reconfigure(t === 'dark' ? codeDarkTheme : codeLightTheme),
    });
  },
);

// 自动换行开关：只重配 lineWrapping 一项，撤销栈、光标与滚动位置都不动
watch(
  () => props.lineWrap,
  (on) => {
    view?.dispatch({ effects: wrapComp.reconfigure(on ? EditorView.lineWrapping : []) });
  },
);

/** 滚动到指定行（1-based；headingIndex 为 Markdown 契约参数，代码引擎忽略） */
function scrollToLine(line: number, _headingIndex?: number): void {
  if (!view) return;
  const n = Math.min(Math.max(1, Math.round(line)), view.state.doc.lines);
  view.dispatch({
    effects: EditorView.scrollIntoView(view.state.doc.line(n).from, { y: 'center' }),
  });
}

function insert(text: string): boolean {
  if (!view || props.readLocked) return false;
  const before = view.state.doc.toString();
  view.dispatch(view.state.replaceSelection(text));
  view.focus();
  return view.state.doc.toString() !== before;
}

/** 右键「复制代码」的取文口径：选区优先，无选区取全文 */
function copyScopeText(): string {
  if (!view) return '';
  const sel = view.state.selection.main;
  return sel.empty ? view.state.doc.toString() : view.state.sliceDoc(sel.from, sel.to);
}

/** 右键：收掉浏览器原生菜单，把光标落到点击处再上报（与另外两个引擎同一套上层菜单）。
 *  点击落在已有选区内则保留选区——否则「复制代码」会把要复制的选区自己取消掉 */
function onContextMenu(e: MouseEvent): void {
  if (!view) return;
  e.preventDefault();
  const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
  if (pos != null) {
    const sel = view.state.selection.main;
    if (pos < sel.from || pos > sel.to) view.dispatch({ selection: { anchor: pos } });
  }
  view.focus();
  emit('editorContext', { x: e.clientX, y: e.clientY, inTable: false, wideAlignable: false, engine: 'code' });
}

/** 查找高亮：opts 见 IMarkdownEngine.highlight（正则/序号/选区的口径统一在 mdReplace） */
function highlight(keyword: string, opts?: Partial<FindOptions>): void {
  setCmFind(view, {
    keyword,
    caseSensitive: opts?.caseSensitive ?? false,
    isRegex: opts?.isRegex ?? false,
    matchIndex: opts?.matchIndex ?? -1, // -1 = 只画高亮不定位
    selectionRange: opts?.selectionRange ?? null,
  });
}

/** 替换一处（偏移以全文为基准，与 tab.content 同源）；先比对 expect 再动手 */
function replaceRange(from: number, to: number, replacement: string, expect: string): boolean {
  if (!view) return false;
  if (view.state.doc.sliceString(from, to) !== expect) return false;
  view.dispatch({
    changes: { from, to, insert: replacement },
    selection: { anchor: from + replacement.length },
    scrollIntoView: true,
  });
  view.focus();
  return true;
}

/** 整篇替换：单事务完成全部命中，一步撤销即可整体回退 */
function replaceDocText(nextText: string, baseText: string): boolean {
  if (!view) return false;
  if (view.state.doc.toString() !== baseText) return false;
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: nextText } });
  view.focus();
  return true;
}

function clearHighlight(): void {
  setCmFind(view, { keyword: '', caseSensitive: false, isRegex: false, selectionRange: null });
}

/** 「仅限选区」的选区快照源（坑5.4）：当前 CM 真实选区；空选区/未挂载 = null */
function getSelectionRange(): { from: number; to: number } | null {
  if (!view) return null;
  const sel = view.state.selection.main;
  return sel.empty ? null : { from: Math.min(sel.from, sel.to), to: Math.max(sel.from, sel.to) };
}

/** 按标签保存/恢复滚动位置（引擎常驻 v-show：隐藏会清 0，位置得由上层存） */
function captureScroll(): number {
  return captureScrollTop(() => view?.scrollDOM ?? null);
}

function restoreScroll(top: number): void {
  restoreScrollTop(() => view?.scrollDOM ?? null, top);
}

/* 跨会话阅读位置（功能组3-13，坑13）：比例口径的存取——重开文档时窗口大小、
 * 分栏状态、字号都可能已变，像素存档必然错位，比例在任意布局下都对得上同一相对位置 */
function captureReadingRatio(): number | null {
  return captureScrollRatio(() => view?.scrollDOM ?? null);
}

function restoreReadingRatio(ratio: number): void {
  restoreScrollRatio(() => view?.scrollDOM ?? null, ratio);
}

/** 换文档后回顶：restoreScrollTop 对 0 明确跳过（0 不算有效存档），这里直接写 */
function scrollToTop(): void {
  const host = view?.scrollDOM;
  if (host) host.scrollTop = 0;
}

/** 带缓动回顶（码猫双击 / 右键菜单） */
function smoothBackToTop(): void {
  smoothScrollTop(view?.scrollDOM ?? null);
}

/** 阅读进度 0~1（码猫用）：内容不足一屏返回 0 */
function readingProgress(): number {
  const host = view?.scrollDOM;
  if (!host) return 0;
  const max = host.scrollHeight - host.clientHeight;
  if (max <= 8) return 0;
  return Math.min(1, Math.max(0, host.scrollTop / max));
}

defineExpose({
  scrollToLine, insert, copyScopeText, highlight, clearHighlight, getSelectionRange,
  replaceRange, replaceDocText, captureScroll, restoreScroll,
  captureReadingRatio, restoreReadingRatio,
  scrollToTop, smoothBackToTop, readingProgress,
});

onBeforeUnmount(() => {
  view?.destroy();
  view = null;
});
</script>

<template>
  <!-- 选区/光标/当前行色**不再内联注入**：改由 global.css 的 --mk-cm-* token 提供
       （:root 为素白、:root[data-theme='dark'] 为石墨，其余配色在各自 palette 块里覆盖）。
       内联值会以元素级声明压死 palette 覆盖，8 套配色下选区不跟随配色——这正是要避免的 -->
  <div ref="rootRef" class="code-editor-engine" @contextmenu="onContextMenu"></div>
</template>

<style scoped>
.code-editor-engine {
  height: 100%;
  min-width: 0;
  overflow: hidden;
}
/* 行号槽与编辑区同底色（主题变量由 codeTheme 布局主题接管） */
.code-editor-engine :deep(.cm-editor) {
  height: 100%;
}
</style>
