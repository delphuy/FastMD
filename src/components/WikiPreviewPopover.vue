<script setup lang="ts">
/**
 * ★ Wiki 链接悬停预览浮层（功能组2-10 · 坑 15）：
 * 指针在 `[[链接]]` 上停留约 250ms 后由引擎上报载荷（编辑窗格 / 预览区两条链
 * 同源），Workbench 按「目标在授权工作区内」决定是否读取，并把前 2000 字符的
 * 轻量渲染结果（renderWikiSummary，全转义产物）作为 preview 传入。
 *
 * - 定位：与 ParagraphSourcePopover 同法——先隐形渲染 → 量尺寸 → 视口钳制 → 显示。
 * - 续命：指针滑入浮窗 emit('keep')，上层取消延迟收起；滑出 emit('close') 重新计时。
 * - 断链 / 未授权 / 加载中 三态只出提示行，不发任何文件读取请求。
 * - 内容区 v-html 的产物由 renderWikiSummary 全量转义后手工生成（只含本应用
 *   生成的标签），不经任何外部 HTML。
 */
import { nextTick, onBeforeUnmount, ref, computed, watch } from 'vue';
import { useI18n } from '../i18n';
import type { WikiHoverPayload, WikiPreviewState } from '../adapters/IMarkdownEngine';

const props = defineProps<{
  /** 引擎悬停载荷：null = 收起（隐藏不卸载，量尺寸需要常驻布局） */
  payload: WikiHoverPayload | null;
  /** Workbench 就绪的预览内容态：null = 尚未开始处理（与 loading 同视觉） */
  preview: WikiPreviewState | null;
}>();
const emit = defineEmits<{
  /** 指针进入浮窗：上层取消延迟收起 */
  (e: 'keep'): void;
  /** 指针离开浮窗：上层重新起延迟收起计时 */
  (e: 'close'): void;
}>();

const { t } = useI18n();
const popRef = ref<HTMLElement | null>(null);
/** 显隐与坐标全走 style：隐形（visibility:hidden）保留布局，量出真实宽高再钳制显示 */
const popStyle = ref<{ left: string; top: string; visibility: 'hidden' | 'visible' }>({
  left: '0px',
  top: '0px',
  visibility: 'hidden',
});
let rafId = 0;

/** 视口钳制定位：触发点下方 8px 起放，左右/下缘各留 8px 安全边；放不下贴底上移 */
function place(p: WikiHoverPayload): void {
  const node = popRef.value;
  if (!node) return;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const w = node.offsetWidth;
  const h = node.offsetHeight;
  const left = Math.min(Math.max(8, p.x), vw - w - 8);
  let top = p.y + 8;
  if (top + h > vh - 8) top = Math.max(8, vh - h - 8);
  popStyle.value = { left: `${Math.round(left)}px`, top: `${Math.round(top)}px`, visibility: 'visible' };
}

// 载荷到达/撤离：先隐形等 DOM 更新，rAF 等一帧布局算完再量尺寸定位
watch(
  () => props.payload,
  async (p) => {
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

/** 非就绪态的提示行文案（断链态由点击侧的新建对话框兜底，浮层只说明） */
const note = computed(() => {
  switch (props.preview?.kind) {
    case 'broken':
      return t('workbench.wiki.broken');
    case 'denied':
      return t('workbench.wiki.denied');
    default:
      return t('workbench.wiki.loading');
  }
});

onBeforeUnmount(() => {
  if (rafId) cancelAnimationFrame(rafId);
});
</script>

<template>
  <div
    ref="popRef"
    class="mk-wiki-popover"
    :style="popStyle"
    @pointerenter="emit('keep')"
    @pointerleave="emit('close')"
  >
    <div class="mk-wiki-pop-head">
      <span class="mk-wiki-pop-title">{{ payload?.display }}</span>
      <span v-if="payload?.broken" class="mk-wiki-pop-badge">{{ t('workbench.wiki.badgeBroken') }}</span>
    </div>
    <div v-if="preview?.kind === 'ok'" class="mk-wiki-pop-body" v-html="preview.html"></div>
    <div v-else class="mk-wiki-pop-body mk-wiki-pop-note">{{ note }}</div>
    <div v-if="preview?.kind === 'ok' && preview.truncated" class="mk-wiki-pop-trunc">
      {{ t('workbench.wiki.truncated') }}
    </div>
  </div>
</template>
