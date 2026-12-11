<script setup lang="ts">
/**
 * 闪念抽屉（功能清单#22「闪念」）：右侧滑出的全局速记面板。
 * - 懒加载：首次打开才拉取 fleeting-notes.json（启动零 IPC），失败可重开再试；
 * - 归档主路径 = 插入当前文档（编辑器 insert 在 Workbench，本组件只上抛
 *   note，落库删除由 Workbench 在 insert 成功后调 store.remove——「搬走」语义，
 *   失败不移除）；本组件不直接读写用户文档（前端零文件 IO 红线）；
 * - 移除是不可逆操作：走「二次点击确认」（armed 4 秒自动解除，同 VersionHistoryDialog
 *   口径，不叠嵌套确认框）；
 * - 壳沿用弹窗口径：Esc 走 document 捕获监听 + maskCloses 遮罩点击 + v-if 挂载。
 */
import { onBeforeUnmount, ref, watch } from 'vue';
import { useI18n } from '../i18n';
import { useEditorStore } from '../stores/editorStore';
import { useFleetingStore } from '../stores/fleetingStore';
import { useDialogClose } from '../composables/useDialogClose';
import type { FleetingNote } from '../api/types';
import { formatFileMtime } from '../utils/fileMeta';
import FleetingQuickCapture from './FleetingQuickCapture.vue';

const props = defineProps<{
  visible: boolean;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  /** 归档到当前文档：真正的 insert + 移除在 Workbench（engineRef 在那边） */
  (e: 'archive', note: FleetingNote): void;
}>();

const { t } = useI18n();
const editor = useEditorStore();
const fleeting = useFleetingStore();
const { maskCloses } = useDialogClose();

const captureRef = ref<InstanceType<typeof FleetingQuickCapture> | null>(null);
const loadErr = ref(false);
/** 二次确认臂：`arc:<id>` / `del:<id>`；空串 = 无待确认项 */
const armed = ref('');
let armTimer: number | undefined;

async function load() {
  loadErr.value = false;
  try {
    await fleeting.load();
  } catch {
    loadErr.value = true;
  }
}

async function onAdd(text: string): Promise<boolean> {
  try {
    await fleeting.add(text);
    return true;
  } catch {
    editor.showToast(t('fleeting.saveFailed'), 'error');
    return false;
  }
}

function arm(key: string) {
  armed.value = key;
  if (armTimer !== undefined) window.clearTimeout(armTimer);
  // 4 秒不复点自动解除，避免 armed 态悄悄挂在那儿等误触
  armTimer = key ? window.setTimeout(() => { armed.value = ''; }, 4000) : undefined;
}

/** 归档：首次点击 armed，再次点击上抛给 Workbench（insert 成功后才从列表移除） */
function onArchive(note: FleetingNote) {
  if (armed.value !== `arc:${note.id}`) {
    arm(`arc:${note.id}`);
    return;
  }
  arm('');
  emit('archive', note);
}

/** 移除：二次确认后直接删（仅动闪念表，不碰任何文档） */
async function onRemove(note: FleetingNote) {
  if (armed.value !== `del:${note.id}`) {
    arm(`del:${note.id}`);
    return;
  }
  arm('');
  try {
    await fleeting.remove(note.id);
  } catch {
    editor.showToast(t('fleeting.saveFailed'), 'error');
  }
}

watch(
  () => props.visible,
  (v) => {
    if (v) {
      // Esc 走 document 捕获：焦点不在遮罩内也能关（VersionHistoryDialog 同款）
      document.addEventListener('keydown', onKey, true);
      void load();
      captureRef.value?.focus();
    } else {
      document.removeEventListener('keydown', onKey, true);
    }
  },
  // 父级 v-if 挂载，创建时 visible 已是 true；不带 immediate 首开不挂监听
  { immediate: true },
);

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKey, true);
  if (armTimer !== undefined) window.clearTimeout(armTimer);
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
    <aside class="mk-fleeting-drawer" role="dialog" aria-modal="true" :aria-label="t('fleeting.title')">
      <div class="head">
        <div class="title">{{ t('fleeting.title') }}</div>
        <button class="close" :title="t('dialog.close')" :aria-label="t('dialog.close')" @click="emit('close')">
          ×
        </button>
      </div>

      <div class="body">
        <FleetingQuickCapture ref="captureRef" :save="onAdd" />

        <div v-if="fleeting.loading" class="state loading"><span class="spin" /></div>

        <div v-else-if="loadErr" class="state">
          <p class="main err">{{ t('fleeting.loadFailed') }}</p>
        </div>

        <div v-else-if="!fleeting.notes.length" class="state">
          <p class="main">{{ t('fleeting.empty') }}</p>
          <p class="sub">{{ t('fleeting.emptyHint') }}</p>
        </div>

        <div v-else class="mk-fleeting-list">
          <div v-for="n in fleeting.notes" :key="n.id" class="mk-fleeting-card">
            <p class="card-text">{{ n.text }}</p>
            <div class="card-foot">
              <span class="card-time" :title="String(n.createdAtMs)">{{ formatFileMtime(n.createdAtMs) }}</span>
              <span class="card-actions">
                <button
                  class="btn mini"
                  :class="{ armed: armed === `arc:${n.id}` }"
                  :title="t('fleeting.archiveTip')"
                  @click="onArchive(n)"
                >
                  {{ armed === `arc:${n.id}` ? t('fleeting.archiveArmed') : t('fleeting.archive') }}
                </button>
                <button
                  class="btn mini"
                  :class="{ armed: armed === `del:${n.id}` }"
                  :title="t('fleeting.removeTip')"
                  @click="onRemove(n)"
                >
                  {{ armed === `del:${n.id}` ? t('fleeting.removeArmed') : t('fleeting.remove') }}
                </button>
              </span>
            </div>
          </div>
        </div>
      </div>
    </aside>
  </div>
</template>

<style scoped>
.mask {
  position: fixed; inset: 0; z-index: var(--mk-z-dialog);
  background: var(--mk-mask);
  display: flex; justify-content: flex-end;
}
.mk-fleeting-drawer {
  width: 340px; max-width: 92vw; height: 100%;
  display: flex; flex-direction: column;
  background: var(--mk-panel); color: var(--mk-fg);
  border-left: 1px solid var(--mk-border);
  box-shadow: var(--mk-shadow-dialog);
  box-sizing: border-box;
}
.head {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 8px;
  padding: 14px 16px 10px;
}
.title { min-width: 0; font-size: 14px; font-weight: 600; }
.close {
  flex: none; margin: -2px -2px 0 0; padding: 0 2px;
  border: none; background: transparent; color: var(--mk-fg-muted);
  font-size: 18px; line-height: 1; cursor: pointer;
}
.close:hover { color: var(--mk-fg); }

.body {
  flex: 1; min-height: 0; overflow-y: auto;
  display: flex; flex-direction: column; gap: 10px;
  padding: 0 16px 16px;
  font-size: 13px; line-height: 1.6;
}
.state { text-align: center; padding: 30px 8px; }
.state .main { margin: 0; font-size: 13px; }
.state .sub { margin: 4px 0 0; font-size: 12px; color: var(--mk-fg-muted); }
.state .err { color: var(--mk-danger); }
.state.loading { display: flex; justify-content: center; align-items: center; }
.spin {
  display: inline-block; width: 14px; height: 14px;
  border: 2px solid var(--mk-border); border-top-color: var(--mk-accent);
  border-radius: 50%; animation: spin 0.7s linear infinite;
}
@keyframes spin { to { transform: rotate(360deg); } }

.mk-fleeting-list { display: flex; flex-direction: column; gap: 8px; }
.mk-fleeting-card {
  border: 1px solid var(--mk-border); border-radius: 8px;
  padding: 8px 10px;
  background: var(--mk-bg);
  display: flex; flex-direction: column; gap: 6px;
}
.card-text {
  margin: 0; white-space: pre-wrap; word-break: break-word;
  font-size: 13px; line-height: 1.6;
}
.card-foot { display: flex; align-items: center; gap: 8px; }
.card-time { font-size: 11px; color: var(--mk-fg-muted); }
.card-actions { margin-left: auto; display: flex; gap: 6px; }

.btn {
  min-width: 0;
  border: 1px solid var(--mk-border); background: var(--mk-bg); color: var(--mk-fg);
  border-radius: 6px; padding: 3px 10px; font-size: 12px; cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
}
.btn:hover { background: var(--mk-hover); border-color: var(--mk-border-strong); }
.btn:active { background: var(--mk-active); }
.btn:focus-visible { outline: 2px solid var(--mk-accent); outline-offset: 1px; }
/* 二次确认臂：换红装，提示这是破坏性/覆盖性动作 */
.btn.armed {
  background: color-mix(in srgb, var(--mk-danger) 12%, transparent);
  border-color: color-mix(in srgb, var(--mk-danger) 45%, transparent);
  color: var(--mk-danger);
}
</style>
