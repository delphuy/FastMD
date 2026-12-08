<script setup lang="ts">
/**
 * docx 预览：docx-preview 纯前端渲染（OOXML zip + XML 直接解析，离线无服务）。
 * 只读定位；遗留 OLE 的 .doc 不走这里（后端 preview_kind 不收，交系统默认程序）。
 */
import { onMounted, ref, watch } from 'vue';
import { renderAsync } from 'docx-preview';
import { FileText } from '@lucide/vue';

import { readPreviewBytes, tooLargeToPreview } from './PreviewAssets';
import OpenSystemBtn from './OpenSystemBtn.vue';
import { useI18n } from '../../i18n';

const props = defineProps<{ path: string }>();

const { t } = useI18n();

/** 「转为 Markdown 编辑」（功能组4-14）：预览组件只读定位，不 import store、不调 IPC，
 *  点击仅把 path 上抛宿主（Workbench.importDocxAsMd），由转换弹窗管线接管 */
const emit = defineEmits<{ (e: 'import-as-md', path: string): void }>();

const bodyRef = ref<HTMLElement | null>(null);
const state = ref<'loading' | 'ok' | 'error'>('loading');
const errMsg = ref('');

async function load() {
  const el = bodyRef.value;
  if (!el) return;
  state.value = 'loading';
  el.innerHTML = '';
  try {
    const buf = await readPreviewBytes(props.path);
    // 大小上限（P1-7）：超限直接错误态，不进 renderAsync（全量解压 + 解析）
    if (tooLargeToPreview(buf)) {
      errMsg.value = t('preview.tooLarge');
      state.value = 'error';
      return;
    }
    // useBase64URL：图片转 data:URL（CSP img-src 已含 data:），不依赖额外 blob 授权
    await renderAsync(buf, el, undefined, {
      className: 'docx',
      inWrapper: true,
      useBase64URL: true,
      experimental: true,
      trimXmlDeclaration: true,
      renderHeaders: true,
      renderFooters: true,
      renderFootnotes: true,
      renderEndnotes: true,
    });
    state.value = 'ok';
  } catch (err) {
    errMsg.value = err instanceof Error ? err.message : String(err);
    state.value = 'error';
  }
}

onMounted(load);
watch(() => props.path, load);
</script>

<template>
  <div class="docx-pane">
    <!-- 右上角动作组：继承原 OpenSystemBtn 的浮点位；预览只上抛事件，转换由宿主编排 -->
    <div class="pv-actions">
      <button
        class="pv-edit-as-md"
        :title="t('preview.editAsMd')"
        @click="emit('import-as-md', path)"
      >
        <FileText :size="14" />
        <span>{{ t('preview.editAsMd') }}</span>
      </button>
      <OpenSystemBtn :path="path" inline />
    </div>
    <div v-if="state === 'loading'" class="pv-hint">{{ t('preview.parsingDocx') }}</div>
    <div v-else-if="state === 'error'" class="pv-error">
      <p>{{ t('preview.loadFail', { msg: errMsg }) }}</p>
      <p class="pv-error-sub">{{ t('preview.docxFailHint') }}</p>
    </div>
    <div v-show="state === 'ok'" ref="bodyRef" class="docx-body docx-scroll"></div>
  </div>
</template>

<style scoped>
.docx-pane {
  position: relative;
  height: 100%;
  overflow: hidden;
  background: var(--mk-bg);
}
/* 右上角动作组（功能组4-14）：承接原 OpenSystemBtn 的浮点位，
   OpenSystemBtn 转 inline 入组与「转为 Markdown 编辑」并列 */
.pv-actions {
  position: absolute;
  top: 10px;
  right: 12px;
  z-index: 10;
  display: flex;
  gap: 6px;
}
/* 视觉与 OpenSystemBtn 同规格（边框/底色/圆角/内距/字号逐一一致） */
.pv-edit-as-md {
  flex: none;
  white-space: nowrap; /* 窄面板里被 flex 压到 min-content 时，中文会逐字竖排成一列 */
  display: inline-flex;
  align-items: center;
  gap: 5px;
  appearance: none;
  border: 1px solid var(--mk-border);
  background: var(--mk-panel);
  color: var(--mk-fg-soft);
  border-radius: 6px;
  padding: 4px 8px;
  font-size: 12px;
  cursor: pointer;
}
.pv-edit-as-md:hover {
  border-color: var(--mk-accent);
  color: var(--mk-accent);
}
/* 滚动区独立成层：右上角"系统打开"按钮不随内容滚走 */
.docx-scroll {
  height: 100%;
  overflow: auto;
}
/* Word 页面视觉：docx-preview 自带 .docx-wrapper（灰底 + 白页阴影），浅色直接用；
   暗色下把灰底对齐应用背景，白页保留（模拟纸张，避免正文可读性问题） */
.docx-body :deep(.docx-wrapper) {
  background: var(--mk-bg);
  padding: 24px 0 40px;
  min-height: 100%;
  box-sizing: border-box;
}
.docx-body :deep(.docx-wrapper > section.docx) {
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.16);
  margin-bottom: 16px;
}
.pv-hint,
.pv-error {
  padding: 48px 24px;
  text-align: center;
  color: var(--mk-fg-soft);
  font-size: 14px;
}
.pv-error {
  color: var(--mk-danger);
}
.pv-error-sub {
  margin-top: 8px;
  color: var(--mk-fg-soft);
  font-size: 12px;
}
</style>
