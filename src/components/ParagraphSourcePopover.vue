<script setup lang="ts">
/**
 * ★ 段落源码浮窗（功能组1-4 · 坑 7 裁决 2）：
 * 阅读态 / 分栏预览侧悬停段落块时，引擎按 data-line 与下一块的锚点切出该段
 * 原始 Markdown（[startLine, endLine)），以 fixed 浮窗展示 + 一键复制；
 * 可编辑时提供「跳到该段编辑」直进编辑态并按行定位。
 *
 * - 定位：载荷坐标是块底左角（屏幕系）。先隐形渲染 → 量尺寸 → 视口钳制 → 显示。
 *   下缘放不下时整体贴底上移而非真翻转——y 是块底缘，翻到上方只会盖住正文本身，
 *   钳制后浮窗至多与块底部轻微重叠，不损失可读性。
 * - 续命：指针滑入浮窗 emit('keep')，上层取消延迟收起；滑出 emit('close') 重新计时。
 * - 样式集中在 global.css（.mk-para-source-pop 一段）：行侧手柄 / 落点线是
 *   适配器裸 DOM（无组件可挂 scoped），三处段落操作样式放一处便于一起维护。
 */
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { Copy, CornerDownLeft } from '@lucide/vue';
import { useI18n } from '../i18n';
import type { ParaSourcePayload } from '../adapters/IMarkdownEngine';

const props = defineProps<{
  /** 引擎切片载荷：null = 收起（隐藏不卸载——量尺寸需要常驻布局，display:none 会量出 0） */
  payload: ParaSourcePayload | null;
  /** 可编辑（非锁定阅读）才给「跳到该段编辑」：锁定阅读允许看源码但不给跳编辑入口 */
  canEdit?: boolean;
}>();
const emit = defineEmits<{
  /** 指针进入浮窗：上层取消延迟收起（从块滑进浮窗的过渡期不掉线） */
  (e: 'keep'): void;
  /** 指针离开浮窗：上层重新起延迟收起计时 */
  (e: 'close'): void;
  /** 复制该段源码：剪贴板与轻提示在 Workbench（与「复制全文」同链路） */
  (e: 'copy', source: string): void;
  /** 跳到该段行号：模式切换与 scrollToLine 在 Workbench */
  (e: 'jump', line: number): void;
}>();

const { t } = useI18n();
const popRef = ref<HTMLElement | null>(null);
/** 显隐与坐标全走 style：隐形（visibility:hidden）保留布局，量出真实宽高再钳制显示 */
const popStyle = ref<{ left: string; top: string; visibility: 'hidden' | 'visible' }>({
  left: '0px',
  top: '0px',
  visibility: 'hidden',
});
/** 按钮点按后的「已复制」自反馈（1.6s 复位）；真正的剪贴板结果由 Workbench 轻提示兜底 */
const copied = ref(false);
let copiedTimer: number | undefined;
let rafId = 0;

/** 视口钳制定位：块底左角往下 6px 起放，左右/下缘各留 8px 安全边；放不下贴底上移 */
function place(p: ParaSourcePayload): void {
  const node = popRef.value;
  if (!node) return;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const w = node.offsetWidth;
  const h = node.offsetHeight;
  const left = Math.min(Math.max(8, p.x), vw - w - 8);
  let top = p.y + 6;
  if (top + h > vh - 8) top = Math.max(8, vh - h - 8);
  popStyle.value = { left: `${Math.round(left)}px`, top: `${Math.round(top)}px`, visibility: 'visible' };
}

// 载荷到达/撤离：先隐形等 DOM 更新，rAF 等一帧布局算完再量尺寸定位（FloatTip 同法）
watch(
  () => props.payload,
  async (p) => {
    copied.value = false;
    popStyle.value = { ...popStyle.value, visibility: 'hidden' };
    if (!p) return;
    await nextTick();
    if (props.payload !== p) return; // 等待期载荷又换了一轮：本次定位作废
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      if (props.payload === p) place(p);
    });
  },
);

function onCopy(): void {
  const src = props.payload?.source ?? '';
  if (!src) return;
  emit('copy', src);
  copied.value = true;
  if (copiedTimer !== undefined) clearTimeout(copiedTimer);
  copiedTimer = window.setTimeout(() => {
    copiedTimer = undefined;
    copied.value = false;
  }, 1600);
}
function onJump(): void {
  const line = props.payload?.startLine ?? 0;
  if (line > 0) emit('jump', line);
}

onBeforeUnmount(() => {
  if (copiedTimer !== undefined) clearTimeout(copiedTimer);
  if (rafId) cancelAnimationFrame(rafId);
});
</script>

<template>
  <div
    ref="popRef"
    class="mk-para-source-pop"
    :style="popStyle"
    @pointerenter="emit('keep')"
    @pointerleave="emit('close')"
  >
    <div class="mk-para-pop-head">
      <span class="mk-para-pop-title">{{ t('editor.paragraph.sourceTitle') }}</span>
      <span class="mk-para-pop-line">{{ t('editor.paragraph.sourceLine', { line: payload?.startLine ?? 0 }) }}</span>
      <button type="button" class="mk-para-pop-btn" :title="t('editor.paragraph.copySource')" @click="onCopy">
        <Copy class="mk-para-pop-ico" />
        <span>{{ copied ? t('editor.paragraph.copied') : t('editor.paragraph.copySource') }}</span>
      </button>
      <button
        v-if="canEdit"
        type="button"
        class="mk-para-pop-btn"
        :title="t('editor.paragraph.jumpEdit')"
        @click="onJump"
      >
        <CornerDownLeft class="mk-para-pop-ico" />
        <span>{{ t('editor.paragraph.jumpEdit') }}</span>
      </button>
    </div>
    <pre class="mk-para-pop-src">{{ payload?.source }}</pre>
  </div>
</template>
