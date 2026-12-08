<script setup lang="ts">
/**
 * ★ 图片灯箱（功能组5-20，AGENTS.md §1.3 第 20 项）。
 *
 * 预览区 / 阅读态图片点击唤起的全屏查看层：查看、缩放（滚轮 + 按钮）、拖拽平移，
 * 以及四类正文级操作——压缩、替换、本地转 Base64、Base64 转本地。
 * 算法与 IPC 编排全部在 mdImageOps（utils 层），本组件只负责交互态与 toast 映射：
 * - 打开时由引擎注入 rawSrc（data-raw-src 优先）、展示地址、data-line 与 replaceSrc 回调；
 * - 操作成功后以 outcome.src 续写 curSrc（连续压缩/互转都以新引用为 oldSrc，不会拿旧引用扑空）；
 * - 展示地址优先用 outcome.display（原地覆盖压缩走 object URL，绕开 asset:// 缓存）；
 * - 不适用的操作不置 disabled（点了要弹原因），只用 .off 视觉弱化——置灰 + toast 双满足。
 * z-index 取 --mk-z-menu（10110）：低于 toast（10120），操作结果轻提示能压在遮罩上。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Braces, FileDown, Minimize2, Minus, Plus, Replace, Scan, X } from '@lucide/vue';

import { clampZoom, stepZoom } from './preview/zoomRange';
import {
  base64ToLocalAction,
  classifyImageSrc,
  compressImageAction,
  localToBase64Action,
  planCompressRoute,
  replaceImageAction,
  type ImageActionCtx,
  type ImageActionOutcome,
  type ImageFailReason,
} from '../utils/mdImageOps';
import { useEditorStore } from '../stores/editorStore';
import { useFilePickerStore } from '../stores/filePickerStore';
import { useSettingsStore } from '../stores/settingsStore';
import { useI18n } from '../i18n';

const props = defineProps<{
  /** Markdown 正文里的原始 src（data-raw-src 优先）——正文引用替换的 oldSrc 基准 */
  src: string;
  /** 打开时可展示的地址（asset:// / data URI 原文） */
  display: string;
  /** 图片所在块的 data-line（1 起；-1 = 无锚点，替换退回全文匹配） */
  line: number;
  /** 当前文档绝对路径；未保存文档为 null（落盘类操作据此拒绝） */
  docPath: string | null;
  /** 引擎替换回调（契约 IMarkdownEngine.replaceImageSrc）；false = 正文未命中 */
  replaceSrc: (lineOrIndex: number, oldSrc: string, newSrc: string) => boolean;
}>();
const emit = defineEmits<{ (e: 'close'): void }>();

const { t } = useI18n();
const editor = useEditorStore();
const settings = useSettingsStore();
const picker = useFilePickerStore();

// ---------- 展示态：curSrc 随操作结果续写，shown 始终可直接喂 <img> ----------
const curSrc = ref(props.src);
const shown = ref(props.display);
const busy = ref(false);

/** 覆盖压缩产生的 object URL：换代即回收，卸载兜底回收（防 WebView 句柄泄漏） */
let objUrl: string | null = null;
function setShown(url: string): void {
  if (objUrl && objUrl !== url) URL.revokeObjectURL(objUrl);
  objUrl = url.startsWith('blob:') ? url : null;
  shown.value = url;
  failed.value = false; // 换了新地址就重试加载，别卡在上一张的错误态
}

// ---------- 缩放 / 平移：口径与 ImagePreview 完全一致（zoomRange 统一档位） ----------
const zoom = ref(100);
const fitMode = ref(true);
const loaded = ref(false);
const failed = ref(false);
const nat = ref<{ w: number; h: number } | null>(null);
const panX = ref(0);
const panY = ref(0);

const stageRef = ref<HTMLElement | null>(null);
const imgRef = ref<HTMLImageElement | null>(null);
const panning = ref(false);

interface PanBounds {
  maxX: number;
  maxY: number;
}
const clampNum = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** 位移上限：图片盒与视口差值的绝对值一半（居中为零点，两侧行程对称） */
function panBounds(): PanBounds {
  const stage = stageRef.value;
  const img = imgRef.value;
  if (!stage || !img) return { maxX: 0, maxY: 0 };
  return {
    maxX: Math.abs(img.offsetWidth - stage.clientWidth) / 2,
    maxY: Math.abs(img.offsetHeight - stage.clientHeight) / 2,
  };
}
function clampPanInPlace(): void {
  if (fitMode.value) return;
  const b = panBounds();
  panX.value = clampNum(panX.value, -b.maxX, b.maxX);
  panY.value = clampNum(panY.value, -b.maxY, b.maxY);
}

let dragStartX = 0;
let dragStartY = 0;
let dragPanX = 0;
let dragPanY = 0;
let dragBounds: PanBounds = { maxX: 0, maxY: 0 };

function stopPan() {
  panning.value = false;
  window.removeEventListener('mousemove', onPanMove);
  window.removeEventListener('mouseup', stopPan);
  window.removeEventListener('blur', stopPan);
}
function onPanStart(e: MouseEvent) {
  if (e.button !== 0 || fitMode.value || !loaded.value) return;
  dragStartX = e.clientX;
  dragStartY = e.clientY;
  dragPanX = panX.value;
  dragPanY = panY.value;
  dragBounds = panBounds();
  panning.value = true;
  e.preventDefault(); // 不拦的话 <img> 原生拖拽接管，出现 ghost 且不再走 mousemove
  window.addEventListener('mousemove', onPanMove);
  window.addEventListener('mouseup', stopPan);
  window.addEventListener('blur', stopPan);
}
function onPanMove(e: MouseEvent) {
  if (e.buttons === 0) {
    stopPan();
    return;
  }
  panMoved = true; // 平移过的这次手势即使以 click 收尾也不算「点遮罩关闭」
  panX.value = clampNum(dragPanX + (e.clientX - dragStartX), -dragBounds.maxX, dragBounds.maxX);
  panY.value = clampNum(dragPanY + (e.clientY - dragStartY), -dragBounds.maxY, dragBounds.maxY);
}

const imgStyle = computed(() => {
  if (fitMode.value || !nat.value) return undefined;
  const offset = panX.value || panY.value ? `translate(${panX.value}px, ${panY.value}px)` : undefined;
  return { width: `${Math.max(1, Math.round((nat.value.w * zoom.value) / 100))}px`, transform: offset };
});

/** 适应窗口态的当前视觉比例（退出适应时从这一档接手，不跳变） */
function apparentZoom(): number {
  const el = imgRef.value;
  if (!el || !el.naturalWidth || !el.naturalHeight) return 100;
  const box = el.getBoundingClientRect();
  if (!box.width || !box.height) return 100;
  return clampZoom(Math.min(box.width / el.naturalWidth, box.height / el.naturalHeight) * 100);
}

function onImgLoad(e: Event) {
  const el = e.target as HTMLImageElement;
  nat.value = { w: el.naturalWidth, h: el.naturalHeight };
  loaded.value = true;
}

function nudgeZoom(dir: 1 | -1): void {
  if (fitMode.value) {
    zoom.value = apparentZoom();
    fitMode.value = false;
  }
  zoom.value = stepZoom(zoom.value, dir);
}
function setFit(): void {
  fitMode.value = true;
}
/** 双击 = 适应/实际尺寸互切（图片查看器通用手势） */
function onToggleFit(): void {
  if (fitMode.value) {
    zoom.value = apparentZoom();
    fitMode.value = false;
  } else {
    fitMode.value = true;
  }
}
function onWheel(e: WheelEvent): void {
  if (e.deltaY === 0) return;
  nudgeZoom(e.deltaY < 0 ? 1 : -1);
}

watch([zoom, fitMode, loaded], async () => {
  if (fitMode.value) {
    panX.value = 0;
    panY.value = 0;
    return;
  }
  await nextTick();
  clampPanInPlace();
});

// ---------- 关闭：ESC / 遮罩点击 / 工具栏 × ----------
function close(): void {
  emit('close');
}
function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') close();
}

/** 遮罩关闭守卫：按下与松开都落在遮罩本体（不在图/工具栏上）才关；平移过的点击吞掉 */
let downOnBackdrop = false;
let panMoved = false;
function onRootDown(e: MouseEvent): void {
  downOnBackdrop = e.target === e.currentTarget;
  panMoved = false;
  onPanStart(e);
}
function onRootClick(e: MouseEvent): void {
  if (!downOnBackdrop || panMoved || e.target !== e.currentTarget) return;
  close();
}

onMounted(() => {
  window.addEventListener('keydown', onKey);
});
onBeforeUnmount(() => {
  stopPan();
  window.removeEventListener('keydown', onKey);
  if (objUrl) URL.revokeObjectURL(objUrl);
  objUrl = null;
});

// ---------- 四类操作：utils 层算法 + 本层 toast 映射 ----------
/** ImageFailReason（含连字符码）→ image.fail.* 词条键（驼峰） */
const FAIL_KEY: Record<ImageFailReason, string> = {
  remote: 'remote',
  noDoc: 'noDoc',
  badDataUri: 'badDataUri',
  badExt: 'badExt',
  notFound: 'notFound',
  alreadyEmbedded: 'alreadyEmbedded',
  alreadyLocal: 'alreadyLocal',
  'unsupported-gif': 'unsupportedGif',
  'unsupported-svg': 'unsupportedSvg',
  cancelled: 'cancelled',
  failed: 'failed',
};
function failText(reason: ImageFailReason, detail?: string): string {
  const key = `image.fail.${FAIL_KEY[reason]}`;
  return detail ? t(key, { detail }) : t(key);
}

const cls = computed(() => classifyImageSrc(curSrc.value, props.docPath));
const route = computed(() => planCompressRoute(cls.value, props.docPath));

function makeCtx(): ImageActionCtx {
  return {
    rawSrc: curSrc.value,
    displayUrl: shown.value,
    docPath: props.docPath,
    line: props.line,
    quality: settings.settings.imageCompressQuality ?? 85,
    replaceSrc: (oldSrc, newSrc) => props.replaceSrc(props.line, oldSrc, newSrc),
    pickImage: () =>
      picker.open({
        mode: 'file',
        title: t('image.pickTitle'),
        initialPath: props.docPath ?? undefined,
        exts: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'],
      }),
  };
}

async function run(action: (ctx: ImageActionCtx) => Promise<ImageActionOutcome>): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  try {
    const out = await action(makeCtx());
    if (out.ok) {
      if (out.display) setShown(out.display);
      if (out.src !== undefined) curSrc.value = out.src;
      editor.showToast(t(`image.done.${out.msg}`), 'success');
    } else {
      editor.showToast(failText(out.reason, out.detail), 'error');
    }
  } finally {
    busy.value = false;
  }
}

function onCompress(): void {
  if (!route.value.supported) {
    editor.showToast(failText(route.value.reason ?? 'failed'), 'error');
    return;
  }
  void run(compressImageAction);
}
function onReplace(): void {
  if (!props.docPath) {
    editor.showToast(failText('noDoc'), 'error');
    return;
  }
  void run(replaceImageAction);
}
function onToBase64(): void {
  if (cls.value.kind !== 'local') {
    editor.showToast(failText(cls.value.kind === 'remote' ? 'remote' : 'alreadyEmbedded'), 'error');
    return;
  }
  void run(localToBase64Action);
}
function onToLocal(): void {
  if (cls.value.kind !== 'data') {
    editor.showToast(failText(cls.value.kind === 'remote' ? 'remote' : 'alreadyLocal'), 'error');
    return;
  }
  if (!props.docPath) {
    editor.showToast(failText('noDoc'), 'error');
    return;
  }
  void run(base64ToLocalAction);
}

// 工具栏悬停文案：可用给操作名，不可用给原因（置灰 + 原因提示一致）
const compressTitle = computed(() =>
  route.value.supported ? t('image.toolbar.compress') : failText(route.value.reason ?? 'failed'),
);
const replaceTitle = computed(() => (props.docPath ? t('image.toolbar.replace') : failText('noDoc')));
const toBase64Title = computed(() =>
  cls.value.kind === 'local' ? t('image.toolbar.toBase64') : failText(cls.value.kind === 'remote' ? 'remote' : 'alreadyEmbedded'),
);
const toLocalTitle = computed(() =>
  cls.value.kind === 'data'
    ? props.docPath
      ? t('image.toolbar.toLocal')
      : failText('noDoc')
    : failText(cls.value.kind === 'remote' ? 'remote' : 'alreadyLocal'),
);
</script>

<template>
  <div
    ref="stageRef"
    class="mk-img-lightbox"
    :class="{ pannable: !fitMode && loaded, panning }"
    @mousedown="onRootDown"
    @click="onRootClick"
    @wheel.prevent="onWheel"
    @dblclick="onToggleFit"
  >
    <span v-if="!loaded && !failed" class="pv-hint">{{ t('preview.loading') }}</span>
    <img
      ref="imgRef"
      v-show="loaded"
      :src="shown"
      :class="fitMode ? 'fit' : 'zoomed'"
      :style="imgStyle"
      alt=""
      @load="onImgLoad"
      @error="failed = true"
    />
    <span v-if="failed" class="pv-error">{{ t('preview.imgLoadFail') }}</span>
    <div class="mk-img-toolbar" @mousedown.stop @click.stop @dblclick.stop>
      <button class="tbtn" :title="t('image.zoomOut')" @click="nudgeZoom(-1)"><Minus :size="16" /></button>
      <span class="zoom-read">{{ zoom }}%</span>
      <button class="tbtn" :title="t('image.zoomIn')" @click="nudgeZoom(1)"><Plus :size="16" /></button>
      <button class="tbtn" :class="{ on: fitMode }" :title="t('image.fit')" @click="setFit"><Scan :size="16" /></button>
      <span class="sep" />
      <button class="tbtn" :class="{ off: !route.supported }" :title="compressTitle" @click="onCompress">
        <Minimize2 :size="16" />
      </button>
      <button class="tbtn" :class="{ off: !docPath }" :title="replaceTitle" @click="onReplace"><Replace :size="16" /></button>
      <button class="tbtn" :class="{ off: cls.kind !== 'local' }" :title="toBase64Title" @click="onToBase64">
        <Braces :size="16" />
      </button>
      <button class="tbtn" :class="{ off: cls.kind !== 'data' }" :title="toLocalTitle" @click="onToLocal">
        <FileDown :size="16" />
      </button>
      <span class="sep" />
      <button class="tbtn" :title="t('image.close')" @click="close"><X :size="16" /></button>
    </div>
  </div>
</template>

<style scoped>
.mk-img-lightbox {
  position: fixed;
  inset: 0;
  z-index: var(--mk-z-menu); /* 10110：低于 toast(10120)，轻提示压得住遮罩 */
  background: var(--mk-mask);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden; /* 位移走 transform，超出视口直接裁掉，不出滚动条 */
}
.mk-img-lightbox img.fit {
  flex: none;
  width: 100%;
  height: 100%;
  object-fit: contain; /* 小图等比放大铺满、大图长边贴边，都不裁切 */
}
.mk-img-lightbox img.zoomed {
  flex: none; /* 关键：img 作为 flex 子项默认 shrink，显式宽度会被压回视口宽 */
  max-width: none;
}
.mk-img-lightbox.pannable {
  cursor: grab;
}
.mk-img-lightbox.panning {
  cursor: grabbing;
  user-select: none;
}
.mk-img-lightbox.panning img {
  cursor: grabbing;
}
.pv-hint,
.pv-error {
  color: var(--mk-fg-soft);
  font-size: 14px;
}
.pv-error {
  color: var(--mk-danger);
}

.mk-img-toolbar {
  position: absolute;
  bottom: 20px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 8px;
  background: var(--mk-panel);
  border: 1px solid var(--mk-border);
  border-radius: 10px;
  box-shadow: 0 4px 16px rgb(0 0 0 / 0.18);
}
.tbtn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--mk-fg-soft);
  cursor: pointer;
  padding: 0;
}
.tbtn:hover {
  border-color: var(--mk-accent);
  color: var(--mk-accent);
}
.tbtn.on {
  border-color: var(--mk-accent);
  color: var(--mk-accent);
}
/* 置灰只是视觉弱化：保持可点击，点了弹原因（负责人裁决「置灰 + toast」） */
.tbtn.off {
  opacity: 0.45;
}
.zoom-read {
  min-width: 48px;
  text-align: center;
  font-size: 12px;
  color: var(--mk-fg-soft);
  user-select: none;
}
.sep {
  width: 1px;
  height: 18px;
  background: var(--mk-border);
  margin: 0 4px;
}
</style>
