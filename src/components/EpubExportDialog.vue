<script setup lang="ts">
/**
 * EPUB 导出弹窗（功能组4-16）：只收三个导出选项（书名/作者/切章级别），
 * emit('confirm') 后自关；真正的取快照/选路径/打包流程在 Workbench.doExportEpub
 * ——弹窗拿不到编辑器内存态，也不该碰（VersionHistoryDialog 同款分界）。
 * 弹窗壳沿用既有口径：Esc 走 document 捕获监听 + maskCloses 遮罩点击 +
 * v-if 挂载（visible 首开即 true，watch 带 immediate）。选项零持久化——
 * 每次打开以父级预填（文档名/空作者）为初始值，语言固定 zh-CN 不在界面暴露。
 */
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useI18n } from '../i18n';
import { useDialogClose } from '../composables/useDialogClose';

const props = defineProps<{
  visible: boolean;
  /** 书名预填（Workbench 侧取文档名 stem） */
  title: string;
  /** 作者预填（默认空 = 不署名） */
  author: string;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'confirm', options: { title: string; author: string; splitLevel: 1 | 2 }): void;
}>();

const { t } = useI18n();
const { maskCloses } = useDialogClose();

const bookTitle = ref('');
const bookAuthor = ref('');
/** 切章级别：1 = 仅 h1；2 = h1|h2。默认 1（长文常见「一级标题=章」） */
const splitLevel = ref<1 | 2>(1);
const titleInput = ref<HTMLInputElement | null>(null);

/** 书名为空不可确认（OPF dc:title 必填） */
function canConfirm(): boolean {
  return bookTitle.value.trim().length > 0;
}

function onConfirm() {
  if (!canConfirm()) return;
  emit('confirm', {
    title: bookTitle.value.trim(),
    author: bookAuthor.value.trim(),
    splitLevel: splitLevel.value,
  });
  emit('close');
}

watch(
  () => props.visible,
  (v) => {
    if (v) {
      // 每次打开重置为父级预填值 + 默认切级，不带上一轮残留
      bookTitle.value = props.title;
      bookAuthor.value = props.author;
      splitLevel.value = 1;
      document.addEventListener('keydown', onKey, true);
      void nextTick(() => titleInput.value?.focus());
    } else {
      document.removeEventListener('keydown', onKey, true);
    }
  },
  // 父级 v-if 挂载，创建时 visible 已是 true；不带 immediate 首开不挂监听
  { immediate: true },
);

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKey, true);
});

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.stopPropagation();
    emit('close');
  }
}

function onMaskClick() {
  if (maskCloses()) emit('close');
}
</script>

<template>
  <div v-if="visible" class="mask" @click.self="onMaskClick">
    <div class="dialog mk-epub-dialog" role="dialog" aria-modal="true">
      <div class="head">
        <div class="title">{{ t('export.epub.dialogTitle') }}</div>
        <button class="close" :title="t('dialog.close')" :aria-label="t('dialog.close')" @click="emit('close')">
          ×
        </button>
      </div>

      <div class="body">
        <label class="field">
          <span class="field-label">{{ t('export.epub.bookTitle') }}</span>
          <input
            ref="titleInput"
            v-model="bookTitle"
            class="input"
            type="text"
            :placeholder="t('export.epub.bookTitle')"
            @keydown.enter="onConfirm"
          />
        </label>
        <label class="field">
          <span class="field-label">{{ t('export.epub.bookAuthor') }}</span>
          <input
            v-model="bookAuthor"
            class="input"
            type="text"
            :placeholder="t('export.epub.bookAuthor')"
            @keydown.enter="onConfirm"
          />
        </label>
        <div class="field">
          <span class="field-label">{{ t('export.epub.splitLabel') }}</span>
          <div class="split-options" role="radiogroup" :aria-label="t('export.epub.splitLabel')">
            <label class="split-opt" :class="{ on: splitLevel === 1 }">
              <input
                type="radio"
                class="radio-dot"
                :checked="splitLevel === 1"
                @change="splitLevel = 1"
              />
              {{ t('export.epub.splitH1') }}
            </label>
            <label class="split-opt" :class="{ on: splitLevel === 2 }">
              <input
                type="radio"
                class="radio-dot"
                :checked="splitLevel === 2"
                @change="splitLevel = 2"
              />
              {{ t('export.epub.splitH2') }}
            </label>
          </div>
        </div>
      </div>

      <div class="actions">
        <button class="btn" @click="emit('close')">{{ t('dialog.cancel') }}</button>
        <button class="btn primary" :disabled="!canConfirm()" @click="onConfirm">{{ t('dialog.confirm') }}</button>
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
  width: 420px; max-width: 92vw; max-height: 86vh;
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

.body { font-size: 13px; display: flex; flex-direction: column; gap: 12px; }
.field { display: flex; flex-direction: column; gap: 6px; }
.field-label { font-size: 12px; color: var(--mk-fg-muted); }
.input {
  border: 1px solid var(--mk-border); background: var(--mk-bg); color: var(--mk-fg);
  border-radius: 6px; padding: 6px 10px; font-size: 13px; line-height: 1.5;
  transition: border-color 140ms ease;
}
.input:focus { outline: none; border-color: var(--mk-accent); }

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
