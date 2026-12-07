import { defineStore } from 'pinia';
import type { EditorMode } from '../api/types';
import { countChars } from '../utils/common';
import { collapsibleOutlineLines, extractOutline } from '../utils/outline';

export interface OutlineItem {
  index: number;
  text: string;
  level: number;
  line: number;
}

/** 从富文本 HTML（.mh / wangEditor）提取标题大纲 */
export function extractHtmlOutline(html: string): OutlineItem[] {
  const items: OutlineItem[] = [];
  if (!html) return items;
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach((el) => {
      const text = (el.textContent ?? '').trim();
      if (!text) return;
      items.push({ index: items.length, text, level: Number(el.tagName.slice(1)), line: items.length + 1 });
    });
  } catch {
    /* 解析失败返回空大纲，不致命 */
  }
  return items;
}

export const useEditorStore = defineStore('editor', {
  state: () => ({
    mode: 'split' as EditorMode,
    outline: [] as OutlineItem[],
    /** 当前阅读位置对应的标题序号（-1 = 未定位）。滚动联动写入，大纲面板与右缘浮标共用 */
    activeHeading: -1,
    cursorLine: 1,
    cursorCol: 1,
    wordCount: 0,
    lineCount: 0,
    /** 保存中标记（状态栏展示） */
    saving: false,
    /** 内容区页面全屏（F11 那一套）：代码引擎与预览类标签共用，状态放这里才能让
     *  预览工具条的「全屏」按钮与 F11 读同一份；md/.mh 的全屏状态仍在各自引擎内部 */
    pageFull: false,
    /** 预览区实时 HTML（导出/打印用） */
    previewHtml: '',
    /** 锁定阅读：激活标签 readLocked 的镜像（真源是 DocumentTab，由 Workbench watch 同步）。
     *  放这里是为了让 StatusBar 等不依赖 tabs 的组件直接读 */
    readLocked: false,
    /** 全局轻提示 */
    toast: { seq: 0, text: '', kind: 'info' as 'info' | 'error' | 'success' },
    /** 大纲树折叠的标题行号集合（功能组2-8 标题折叠）。内存级状态：不进 settings.json，
     *  切文档/关标签即清空；只驱动大纲面板与右缘浮标的树形收拢，与正文折叠不深同步
     *  （正文侧 CM/预览折叠各自管理，见 cmHeadingFold.ts / previewHeadingFold.ts） */
    collapsedHeadings: new Set<number>(),
    /** 草稿找回横幅控制（功能组3-12 草稿与异常恢复）：本次启动 hydrateSession
     *  从会话快照带回的未保存草稿标签数；>0 时 Workbench 显示找回横幅，用户点
     *  「知道了」后归零收起。内存级状态：不进 settings.json，不参与 session.json
     *  持久化（横幅只是一次性的恢复提示，草稿本体仍走既有 800ms 防抖快照链路） */
    restoredDraftCount: 0,
  }),
  actions: {
    setMode(m: EditorMode) {
      this.mode = m;
    },
    syncFromContent(content: string) {
      this.outline = extractOutline(content);
      this.activeHeading = -1; // 换文档/重算大纲后旧序号无意义，等下一次量测回填
      this.wordCount = countChars(content);
      // 与编辑器（CodeMirror）口径一致：空文档也是 1 行（编辑区显示一个可定位的空行）
      this.lineCount = content.split('\n').length;
    },
    /** 富文本（.mh）口径：HTML 内提取大纲 + 纯文本字数（无行概念，行数保持 1） */
    syncFromHtml(html: string) {
      this.outline = extractHtmlOutline(html);
      this.activeHeading = -1;
      const text = html
        .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&[a-z#0-9]+;/gi, ' ');
      this.wordCount = countChars(text.replace(/\s+/g, ''));
      this.lineCount = 1;
    },
    setCursor(line: number, col: number) {
      this.cursorLine = line;
      this.cursorCol = col;
    },
    /** 折叠/展开大纲树单个标题（行号口径与 OutlineItem.line 一致） */
    toggleHeadingCollapsed(line: number) {
      if (this.collapsedHeadings.has(line)) this.collapsedHeadings.delete(line);
      else this.collapsedHeadings.add(line);
    },
    /** 全部折叠：收拢所有「有子标题」的节点（叶子节点折了也无可见变化，不进集合） */
    collapseAllHeadings() {
      this.collapsedHeadings = new Set(collapsibleOutlineLines(this.outline));
    },
    /** 全部展开：清空折叠集合（大纲按钮「全部展开」与切文档/关标签的复位都走这里） */
    expandAllHeadings() {
      this.collapsedHeadings = new Set();
    },
    showToast(text: string, kind: 'info' | 'error' | 'success' = 'info') {
      this.toast = { seq: this.toast.seq + 1, text, kind };
    },
  },
});
