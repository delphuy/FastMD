<script setup lang="ts">
/**
 * CSS 模板批量导出弹窗（功能组4-18）：多选源 .md → 选 CSS 模板（可不套）→
 * html|pdf 单选 → 选输出目录 → 前端串行逐个导出（实时进度 k/N、可中途停止、
 * 单个失败记录后继续）。弹窗只管编排与状态展示，渲染走适配器
 * renderMarkdownHeadless（复用编辑器内核 markdown-it 实例，坑4 = 内核
 * config() 全程只调一次）、组版走 convert/cssTemplateExport.buildStyledDocument
 * ——业务层零 md-editor-v3 / markdown-it 直接依赖（导入隔离门禁）。
 *
 * 授权口径：read_file 要求白名单，逐文件先 allowAssetDir(父目录)（同
 * Workbench.openFileByDialog）；export_html / export_pdf 写盘自授权，输出
 * 目录无需预授权。PDF 走系统 Edge，probe_edge 为 false 时置灰并回退 HTML。
 *
 * 弹窗壳沿用既有口径（EpubExportDialog 同款）：v-if 挂载 + visible 首开即
 * true（watch immediate）、Esc 走 document 捕获监听 + maskCloses 遮罩点击；
 * 共享 FolderPicker 叠在弹窗之上（filePicker store），Esc 先让给选择器。
 * 运行期间 busy 上抛 Workbench 占 exportingWord 导出互斥锁；运行中禁关弹窗，
 * 先 Stop 等本轮收尾再关。
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useI18n } from '../i18n';
import { useDialogClose } from '../composables/useDialogClose';
import { useFilePickerStore } from '../stores/filePickerStore';
import { readFile } from '../api/fileApi';
import { allowAssetDir } from '../api/imageApi';
import {
  deleteCssTemplate,
  exportHtml,
  exportPdf,
  listCssTemplates,
  probeEdge,
  saveCssTemplate,
} from '../api/exportApi';
import { joinPath } from '../utils/pathJoin';
import type { CssTemplateMeta } from '../api/types';

const props = defineProps<{
  visible: boolean;
  /** 当前文档源码内嵌 <style> 块拼接（Workbench 打开时抽取）：存为新模板用；
   *  非 md 标签 / 无内嵌样式时为空串，按钮置灰 */
  currentStyleCss: string;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  /** 运行态上抛：true = 占 Workbench 导出锁（exportingWord） */
  (e: 'busy', v: boolean): void;
}>();

const { t } = useI18n();
const { maskCloses } = useDialogClose();
const filePicker = useFilePickerStore();

/** 取父目录；盘符根（C:\）原样返回，取不到返回空串（同 Workbench.parentDirOf） */
function parentDirOf(p: string): string {
  const s = p.replace(/[\\/]+$/, '');
  const i = Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/'));
  if (i < 0) return '';
  if (i === 2 && s[1] === ':') return s.slice(0, 3);
  return s.slice(0, i);
}

function baseName(p: string): string {
  return p.split(/[\\/]/).pop() ?? p;
}

function msgOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// ---------- 状态 ----------
const sources = ref<string[]>([]);
const outDir = ref('');
const format = ref<'html' | 'pdf'>('html');
const templates = ref<CssTemplateMeta[]>([]);
const templateName = ref('');
const newName = ref('');
/** save/delete 回执或失败信息（内联展示，弹窗内不用 toast） */
const manageMsg = ref('');
/** null = 探测中；false = 无 Edge（PDF 置灰） */
const edgeOk = ref<boolean | null>(null);
/** null = 探测中；false = 内核未就绪（没开过任何 md 标签），Start 置灰 */
const kernelReady = ref<boolean | null>(null);
const running = ref(false);
const cancelled = ref(false);
const progress = ref({ k: 0, n: 0 });
interface BatchItem { name: string; ok: boolean; msg?: string }
const results = ref<BatchItem[]>([]);
const finished = ref<{ ok: number; fail: number; cancelled: boolean } | null>(null);

const failedItems = computed(() => results.value.filter((r) => !r.ok));

/** 选中模板的 CSS 全文；'' = 不套模板 */
const selectedCss = computed(
  () => templates.value.find((x) => x.name === templateName.value)?.css ?? '',
);

const canStart = computed(
  () =>
    sources.value.length > 0 &&
    !!outDir.value &&
    kernelReady.value !== false &&
    (format.value === 'html' || edgeOk.value === true) &&
    !running.value,
);

// ---------- 打开 / 关闭 ----------
async function refreshTemplates() {
  try {
    templates.value = await listCssTemplates();
  } catch (err) {
    templates.value = [];
    manageMsg.value = msgOf(err);
  }
}

async function probe() {
  try {
    edgeOk.value = await probeEdge();
  } catch {
    edgeOk.value = false;
  }
}

async function probeKernel() {
  try {
    const m = await import('../adapters/mdRendererConfig');
    kernelReady.value = m.hasKernelMdInstance();
  } catch {
    kernelReady.value = false;
  }
}

watch(
  () => props.visible,
  (v) => {
    if (v) {
      // 每次打开全量重置（EpubExportDialog 同款「不带上一轮残留」口径）
      sources.value = [];
      outDir.value = '';
      format.value = 'html';
      templateName.value = '';
      newName.value = '';
      manageMsg.value = '';
      edgeOk.value = null;
      kernelReady.value = null;
      running.value = false;
      cancelled.value = false;
      progress.value = { k: 0, n: 0 };
      results.value = [];
      finished.value = null;
      document.addEventListener('keydown', onKey, true);
      void refreshTemplates();
      void probe();
      void probeKernel();
    } else {
      document.removeEventListener('keydown', onKey, true);
    }
  },
  // 父级 v-if 挂载，创建时 visible 已是 true；immediate 才挂得上首开的监听
  { immediate: true },
);

/** Edge 缺位时把误选的 pdf 拉回 html（探测晚于手速的兜底） */
watch(edgeOk, (v) => {
  if (v === false && format.value === 'pdf') format.value = 'html';
});

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKey, true);
});

function onKey(e: KeyboardEvent) {
  if (e.key !== 'Escape') return;
  // FolderPicker（document 级捕获监听）叠在弹窗上层：Esc 先归它；
  // stopPropagation 拦不住同节点的其余监听，必须自己让位
  if (filePicker.visible) return;
  if (running.value) return; // 运行中不关：先 Stop 等本轮收尾
  e.stopPropagation();
  emit('close');
}

function onMaskClick() {
  if (running.value) return;
  if (maskCloses()) emit('close');
}

// ---------- 源文件 / 输出目录 ----------
async function pickSources() {
  if (running.value) return;
  const from = sources.value[0]
    ? parentDirOf(sources.value[0])
    : outDir.value || undefined;
  const paths = await filePicker.openMulti({
    title: t('export.batch.sourcesLabel'),
    initialPath: from,
    exts: ['md'],
  });
  if (paths) sources.value = paths;
}

function removeSource(i: number) {
  if (running.value) return;
  sources.value.splice(i, 1);
}

async function pickOutDir() {
  if (running.value) return;
  const from = outDir.value || (sources.value[0] ? parentDirOf(sources.value[0]) : undefined);
  const dir = await filePicker.open({
    mode: 'open',
    title: t('export.batch.outDirLabel'),
    initialPath: from,
  });
  if (dir) outDir.value = dir;
}

// ---------- 模板管理 ----------
async function onSaveCurrent() {
  const name = newName.value.trim();
  if (!name || !props.currentStyleCss.trim()) return;
  try {
    const meta = await saveCssTemplate(name, props.currentStyleCss);
    await refreshTemplates();
    templateName.value = meta.name; // 落库后的规范名，立即选中
    newName.value = '';
    manageMsg.value = t('export.batch.templateSaved', { name: meta.name });
  } catch (err) {
    manageMsg.value = msgOf(err);
  }
}

async function onDeleteTemplate() {
  if (!templateName.value || running.value) return;
  const name = templateName.value;
  try {
    await deleteCssTemplate(name);
    await refreshTemplates();
    templateName.value = '';
    manageMsg.value = t('export.batch.templateDeleted', { name });
  } catch (err) {
    manageMsg.value = msgOf(err);
  }
}

// ---------- 串行执行 ----------
function onStop() {
  cancelled.value = true; // 本轮文件做完即停（不砍正在写的半成品）
}

async function onStart() {
  if (!canStart.value) return;
  // 动态取适配器（D4 同款口径）：mdRendererConfig 已在主 chunk，点开才引用
  const md = await import('../adapters/mdRendererConfig');
  if (!md.hasKernelMdInstance()) {
    kernelReady.value = false;
    return;
  }
  kernelReady.value = true;
  running.value = true;
  cancelled.value = false;
  results.value = [];
  finished.value = null;
  progress.value = { k: 0, n: sources.value.length };
  emit('busy', true);
  try {
    const { buildStyledDocument } = await import('../convert/cssTemplateExport');
    const extraCss = selectedCss.value.trim() || undefined;
    const ext = format.value === 'pdf' ? 'pdf' : 'html';
    for (let i = 0; i < sources.value.length; i++) {
      if (cancelled.value) break;
      const path = sources.value[i];
      const name = baseName(path);
      progress.value = { k: i + 1, n: sources.value.length };
      try {
        // read_file 要白名单：逐文件授权父目录（同 openFileByDialog 口径）
        await allowAssetDir(parentDirOf(path));
        const file = await readFile(path);
        const contentHtml = await md.renderMarkdownHeadless(file.content, parentDirOf(path));
        const doc = await buildStyledDocument(contentHtml, extraCss);
        // 产物名 = 源文件 stem + 扩展名；同名 stem 后者覆盖前者（报告已记边界）
        const stem = name.replace(/\.[^.]*$/, '') || 'export';
        const target = joinPath(outDir.value, `${stem}.${ext}`);
        if (ext === 'pdf') await exportPdf(doc, target);
        else await exportHtml(doc, target);
        results.value.push({ name, ok: true });
      } catch (err) {
        // 单文件失败记录后继续（批量语义：一份坏文件不拖垮整批）
        results.value.push({ name, ok: false, msg: msgOf(err) });
      }
    }
    const ok = results.value.filter((r) => r.ok).length;
    finished.value = { ok, fail: results.value.length - ok, cancelled: cancelled.value };
  } finally {
    running.value = false;
    emit('busy', false);
  }
}
</script>

<template>
  <div v-if="visible" class="mask" @click.self="onMaskClick">
    <div class="dialog mk-batch-export" role="dialog" aria-modal="true">
      <div class="head">
        <div class="title">{{ t('export.batch.dialogTitle') }}</div>
        <button
          class="close"
          :title="t('dialog.close')"
          :aria-label="t('dialog.close')"
          :disabled="running"
          @click="emit('close')"
        >
          ×
        </button>
      </div>

      <div class="body">
        <!-- 源文件（多选） -->
        <div class="field">
          <span class="field-label">{{ t('export.batch.sourcesLabel') }}</span>
          <div class="row">
            <button class="btn" :disabled="running" @click="pickSources">
              {{ t('export.batch.sourcesPick') }}
            </button>
            <span v-if="sources.length" class="count">{{ sources.length }}</span>
          </div>
          <div v-if="sources.length" class="src-list">
            <div v-for="(s, i) in sources" :key="s" class="src-item">
              <span class="src-name" :title="s">{{ baseName(s) }}</span>
              <button
                class="src-x"
                :title="t('dialog.close')"
                :aria-label="t('dialog.close')"
                :disabled="running"
                @click="removeSource(i)"
              >
                ×
              </button>
            </div>
          </div>
          <div v-else class="hint">{{ t('export.batch.sourcesEmpty') }}</div>
        </div>

        <!-- 输出目录 -->
        <div class="field">
          <span class="field-label">{{ t('export.batch.outDirLabel') }}</span>
          <div class="row">
            <button class="btn" :disabled="running" @click="pickOutDir">
              {{ t('export.batch.outDirPick') }}
            </button>
            <span v-if="outDir" class="path" :title="outDir">{{ outDir }}</span>
          </div>
          <div v-if="!outDir" class="hint">{{ t('export.batch.outDirEmpty') }}</div>
        </div>

        <!-- 导出格式 -->
        <div class="field">
          <span class="field-label">{{ t('export.batch.formatLabel') }}</span>
          <div class="split-options" role="radiogroup" :aria-label="t('export.batch.formatLabel')">
            <label class="split-opt" :class="{ on: format === 'html' }">
              <input
                type="radio"
                class="radio-dot"
                :checked="format === 'html'"
                :disabled="running"
                @change="format = 'html'"
              />
              {{ t('export.batch.formatHtml') }}
            </label>
            <label class="split-opt" :class="{ on: format === 'pdf' }">
              <input
                type="radio"
                class="radio-dot"
                :checked="format === 'pdf'"
                :disabled="running || edgeOk === false"
                @change="format = 'pdf'"
              />
              {{ t('export.batch.formatPdf') }}
            </label>
          </div>
          <div v-if="edgeOk === false" class="hint">{{ t('export.batch.edgeMissing') }}</div>
        </div>

        <!-- CSS 模板 -->
        <div class="field">
          <span class="field-label">{{ t('export.batch.templateLabel') }}</span>
          <div class="row">
            <select v-model="templateName" class="input select" :disabled="running">
              <option value="">{{ t('export.batch.templateNone') }}</option>
              <option v-for="tpl in templates" :key="tpl.name" :value="tpl.name">
                {{ tpl.name }}
              </option>
            </select>
            <button
              class="btn"
              :disabled="!templateName || running"
              @click="onDeleteTemplate"
            >
              {{ t('export.batch.templateDelete') }}
            </button>
          </div>
          <div class="row">
            <input
              v-model="newName"
              class="input grow"
              type="text"
              :placeholder="t('export.batch.templatePlaceholder')"
              :disabled="running"
              @keydown.enter="onSaveCurrent"
            />
            <button
              class="btn"
              :disabled="running || !newName.trim() || !props.currentStyleCss.trim()"
              @click="onSaveCurrent"
            >
              {{ t('export.batch.saveCurrent') }}
            </button>
          </div>
          <div v-if="manageMsg" class="hint">{{ manageMsg }}</div>
        </div>

        <!-- 进度 / 结果 -->
        <div v-if="running" class="hint run">{{ t('export.batch.running', { k: progress.k, n: progress.n }) }}</div>
        <div v-if="finished" class="hint">
          {{
            finished.cancelled
              ? t('export.batch.cancelled', { ok: finished.ok, fail: finished.fail })
              : t('export.batch.done', { ok: finished.ok, fail: finished.fail })
          }}
        </div>
        <div v-if="failedItems.length" class="fail-list">
          <div v-for="r in failedItems" :key="r.name" class="hint fail">
            {{ t('export.batch.itemFailed', { name: r.name, msg: r.msg ?? '' }) }}
          </div>
        </div>
        <div v-if="kernelReady === false" class="hint">{{ t('export.batch.kernelHint') }}</div>
      </div>

      <div class="actions">
        <button v-if="running" class="btn" @click="onStop">{{ t('export.batch.stop') }}</button>
        <button class="btn" :disabled="running" @click="emit('close')">{{ t('dialog.cancel') }}</button>
        <button class="btn primary" :disabled="!canStart" @click="onStart">
          {{ t('export.batch.start') }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.mask {
  position: fixed; inset: 0; z-index: var(--mk-z-dialog);
  background: var(--mk-mask);
  display: flex; align-items: center; justify-content: center;
}
.dialog {
  width: 540px; max-width: 92vw; max-height: 86vh;
  display: flex; flex-direction: column;
  background: var(--mk-panel); color: var(--mk-fg);
  border: 1px solid var(--mk-border); border-radius: 10px;
  box-shadow: var(--mk-shadow-dialog);
  padding: 16px;
  box-sizing: border-box;
}
.head { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; margin-bottom: 12px; }
.title { min-width: 0; font-size: 14px; font-weight: 600; }
.close {
  flex: none; margin: -2px -2px 0 0; padding: 0 2px;
  border: none; background: transparent; color: var(--mk-fg-muted);
  font-size: 18px; line-height: 1; cursor: pointer;
}
.close:hover { color: var(--mk-fg); }
.close:disabled { opacity: 0.5; cursor: not-allowed; }

.body { font-size: 13px; display: flex; flex-direction: column; gap: 12px; overflow-y: auto; }
.field { display: flex; flex-direction: column; gap: 6px; }
.field-label { font-size: 12px; color: var(--mk-fg-muted); }
.input {
  border: 1px solid var(--mk-border); background: var(--mk-bg); color: var(--mk-fg);
  border-radius: 6px; padding: 6px 10px; font-size: 13px; line-height: 1.5;
  transition: border-color 140ms ease;
}
.input:focus { outline: none; border-color: var(--mk-accent); }
.input:disabled { opacity: 0.5; }
.select { min-width: 0; }
.grow { flex: 1; min-width: 0; }

.row { display: flex; align-items: center; gap: 8px; min-width: 0; }
.count { flex: none; font-size: 12px; color: var(--mk-fg-muted); }
.path {
  flex: 1; min-width: 0; font-size: 12px; color: var(--mk-fg-muted);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.hint { font-size: 12px; color: var(--mk-fg-muted); line-height: 1.5; }
.hint.run { color: var(--mk-accent); }
.hint.fail { color: var(--mk-danger); }
.fail-list {
  max-height: 110px; overflow-y: auto;
  border: 1px solid var(--mk-border); border-radius: 6px; padding: 6px 8px;
  display: flex; flex-direction: column; gap: 4px;
}

.src-list {
  max-height: 130px; overflow-y: auto;
  border: 1px solid var(--mk-border); border-radius: 6px; padding: 4px 6px;
  display: flex; flex-direction: column; gap: 2px;
}
.src-item { display: flex; align-items: center; gap: 6px; min-width: 0; }
.src-name {
  flex: 1; min-width: 0; font-size: 12px; color: var(--mk-fg);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.src-x {
  flex: none; margin: 0; padding: 0 4px;
  border: none; background: transparent; color: var(--mk-fg-muted);
  font-size: 14px; line-height: 1.2; cursor: pointer;
}
.src-x:hover { color: var(--mk-fg); }
.src-x:disabled { opacity: 0.5; cursor: not-allowed; }

.split-options { display: flex; gap: 8px; }
.split-opt {
  flex: 1; display: flex; align-items: center; gap: 7px;
  border: 1px solid var(--mk-border); border-radius: 6px;
  padding: 7px 10px; cursor: pointer; user-select: none;
  transition: border-color 140ms ease, background-color 140ms ease;
}
.split-opt:hover { background: var(--mk-hover); }
.split-opt.on {
  border-color: var(--mk-accent);
  background: var(--mk-active);
}
.radio-dot { accent-color: var(--mk-accent); margin: 0; }

.actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }
.btn {
  min-width: 72px;
  border: 1px solid var(--mk-border); background: var(--mk-bg); color: var(--mk-fg);
  border-radius: 6px; padding: 6px 16px; font-size: 13px; cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
}
.btn:hover { background: var(--mk-hover); border-color: var(--mk-border-strong); }
.btn:active { background: var(--mk-active); }
.btn:focus-visible { outline: 2px solid var(--mk-accent); outline-offset: 1px; }
.btn.primary { border-color: var(--mk-accent); color: var(--mk-accent); }
.btn:disabled { opacity: 0.5; cursor: not-allowed; }
</style>
