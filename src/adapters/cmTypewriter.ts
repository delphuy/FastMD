/**
 * CM6 视口扩展：打字机模式——光标所在行始终保持在编辑器视口垂直居中，
 * 打字时内容自然上滚（视口滚动自动补偿），文字不往下跑。
 *
 * 注入通路与 cmFocusLine.ts 相同：md-editor-v3 经 mdRendererConfig.ts 的全局
 * codeMirrorExtensions 钩子挂入；CodeEditorEngine 自建 Editor 时直接进 extensions
 * 数组。两引擎共用同一份实现与同一个模块级开关。
 * 富文本 .mh（wangEditor）与只读预览标签不适用、不消费该设置（对齐专注模式口径）。
 *
 * 文档末尾的行靠 contentDOM 上的 .mk-typewriter-pad（padding-bottom: 50vh，
 * 样式在 global.css）垫出滚动空间，末行才可能滚到视口中心；类在插件每次
 * update 时幂等 toggle，开关关闭即随下一次事务移除。
 */
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import type { Extension } from '@codemirror/state';

/** 模块级只存纯配置布尔（坑 3：三引擎 v-show 常驻并存，严禁存 EditorView 单例）。
 *  两引擎共用同一份实现，同一时刻只有一个 CM 引擎在场，后挂载者重写同值无害 */
let typewriterEnabled = false;

/** 「刚开启，等一次居中」挂起标志：setTypewriterMode 关→开时置位，由宿主引擎
 *  补发的空事务（或任意后续事务）在 update 里消费——开关打开瞬间即居中一次，
 *  不需要用户再敲一个字。首挂已开场景同理：引擎的 loadLanguage reconfigure
 *  事务会自然消费掉它 */
let pendingCenter = false;

/** 引擎在设置变更与挂载时写入（扩展构造期即读取，故首挂也生效）。
 *  变更后由宿主引擎补发空事务 view.dispatch({}) 刷新（空事务不产生文档变更） */
export function setTypewriterMode(enabled: boolean): void {
  const wasEnabled = typewriterEnabled;
  typewriterEnabled = enabled;
  // 只在关→开的边沿挂起一次居中；重复写 true（另一引擎挂载时 watch immediate）
  // 不重复触发，避免两引擎抢滚
  if (enabled && !wasEnabled) pendingCenter = true;
}

/** 把光标所在行滚到视口垂直居中。
 *  取 scrollTop 直写而不是 EditorView.scrollIntoView(pos, { y: 'center' })：
 *  后者是事务 effect，会派生新事务，与「事务驱动补偿」的守卫形成潜在循环链
 *  （本文件另一处 scrollIntoView 的调用方——大纲跳转/搜索命中——派生的事务
 *  又会进来触发补偿，互相追赶）；scrollTop 直写不产生事务，补偿后的滚动只
 *  触发一次 viewportChanged，而守卫明确不消费该信号，链条到此为止 */
function centerCursorLine(view: EditorView): void {
  const head = view.state.selection.main.head;
  const block = view.lineBlockAt(head);
  const target = block.top + block.height / 2 - view.scrollDOM.clientHeight / 2;
  view.scrollDOM.scrollTop = Math.max(0, target);
}

export const typewriterExtension: Extension = ViewPlugin.fromClass(
  class {
    constructor(view: EditorView) {
      this.syncPad(view);
      if (typewriterEnabled) {
        if (view.scrollDOM.clientHeight > 0) centerCursorLine(view);
        // 隐藏期挂载（v-show 尚未展开，视口 0 高）：此刻滚动没有任何意义，
        // 推迟到首个事务再居中
        else pendingCenter = true;
      }
    }

    update(u: ViewUpdate) {
      this.syncPad(u.view);
      // 守卫：只由光标/文档变化（或刚开启的挂起居中）驱动补偿；
      // 刻意不含 viewportChanged 与 transactions.length——滚动本身会触发
      // viewportChanged，算进来就是滚动→补偿→滚动的死循环；只算事务则会
      // 追上大纲跳转等 scrollIntoView effect 派生的事务，与其互相覆盖
      if (!typewriterEnabled) return;
      if (pendingCenter || u.selectionSet || u.docChanged) {
        pendingCenter = false;
        centerCursorLine(u.view);
      }
    }

    /** 末尾留白类幂等切换：开→挂 .mk-typewriter-pad（垫出末行居中空间），关→移除。
     *  contentDOM 随视图销毁重建，无需在 destroy 里清理 */
    private syncPad(view: EditorView) {
      view.contentDOM.classList.toggle('mk-typewriter-pad', typewriterEnabled);
    }
  },
);
