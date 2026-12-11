<script setup lang="ts">
/**
 * 版本历史弹窗（功能组3-11「版本历史」，坑12）：列出某文档的留存版本，
 * 点选任意两版比较逐行差异（手写 Myers，utils/lineDiff），支持一键恢复与删除。
 * - 恢复：弹窗取版本内容并携带原始标签和路径上抛后自关；真正的落盘流程
 *   （先无条件快照当前内容，再写回并走常规保存，保编码/BOM 语义）在
 *   Workbench.onHistoryRestore 完成——弹窗拿不到编辑器内存态，也不该碰。
 * - 删除/恢复均为不可逆操作：不用嵌套确认框（AppDialog 与本弹窗同为 dialog 层，
 *   遮罩叠遮罩会打架），走「二次点击确认」——首次点击进入 armed 态换文案，
 *   4 秒未复点自动解除；点其它行/按钮即解除。
 * - 弹窗壳沿用 WordConvertDialog 口径：Esc 走 document 捕获监听（焦点不在遮罩内
 *   也能关）+ maskCloses 遮罩点击 + v-if 挂载（visible 首开即 true，watch 带 immediate）。
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useI18n } from '../i18n';
import { useEditorStore } from '../stores/editorStore';
import { useDialogClose } from '../composables/useDialogClose';
import { listDocVersions, getDocVersion, deleteDocVersion } from '../api/historyApi';
import type { DocVersionMeta } from '../api/types';
import { diffLines, type DiffLine } from '../utils/lineDiff';
import { formatFileMtime } from '../utils/fileMeta';

const props = defineProps<{
  visible: boolean;
  /** 当前文档绝对路径（历史按路径哈希分目录存） */
  path: string;
  tabId: string;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'restore', payload: { tabId: string; path: string; content: string }): void;
}>();

const { t } = useI18n();
const editor = useEditorStore();
const { maskCloses } = useDialogClose();

const metas = ref<DocVersionMeta[]>([]);
const loading = ref(false);
const loadErr = ref(false);
/** 已点选的版本 id（最多两个；第三个进来挤掉最早选的） */
const picked = ref<string[]>([]);
const diff = ref<DiffLine[] | null>(null);
const pairOld = ref<DocVersionMeta | null>(null);
const pairNew = ref<DocVersionMeta | null>(null);
const diffLoading = ref(false);
const diffSame = ref(false);
/** 二次确认臂：`res:<id>` / `del:<id>`；空串 = 无待确认项 */
const armed = ref('');
let armTimer: number | undefined;
/** 差异渲染序号：快速切换点选时旧请求晚归即丢弃，避免旧 diff 覆盖新选择 */
let diffSeq = 0;
let disposed = false;

const docName = computed(() => props.path.split(/[\\/]/).pop() ?? props.path);
const addedCount = computed(() => diff.value?.filter((l) => l.kind === 'add').length ?? 0);
const removedCount = computed(() => diff.value?.filter((l) => l.kind === 'del').length ?? 0);

/** 悬停完整时间：秒级精度（列表里 formatFileMtime 已压缩到分） */
function fmtFull(ms: number): string {
  const d = new Date(ms);
  const p = (v: number) => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

async function loadList() {
  if (!props.path) return;
  loading.value = true;
  loadErr.value = false;
  picked.value = [];
  diff.value = null;
  pairOld.value = null;
  pairNew.value = null;
  diffSame.value = false;
  try {
    metas.value = await listDocVersions(props.path);
  } catch {
    loadErr.value = true;
    metas.value = [];
  }
  loading.value = false;
}

/** 行点击 = 点选/取消；两个时渲染差异。按钮用 @click.stop 不冒泡到行 */
async function togglePick(id: string) {
  armed.value = '';
  const i = picked.value.indexOf(id);
  if (i >= 0) picked.value.splice(i, 1);
  else {
    picked.value.push(id);
    if (picked.value.length > 2) picked.value.shift();
  }
  await renderDiff();
}

async function renderDiff() {
  const seq = ++diffSeq;
  if (picked.value.length !== 2 || !props.path) {
    diff.value = null;
    pairOld.value = null;
    pairNew.value = null;
    diffSame.value = false;
    return;
  }
  // 列表新→旧排列：下标小 = 新版。按下标还原两个选中项的先后（savedAtMs 同秒也能分）
  const idx = picked.value
    .map((id) => metas.value.findIndex((m) => m.id === id))
    .filter((i) => i >= 0)
    .sort((a, b) => a - b);
  if (idx.length !== 2) return;
  const newer = metas.value[idx[0]];
  const older = metas.value[idx[1]];
  pairNew.value = newer;
  pairOld.value = older;
  diffLoading.value = true;
  try {
    const [nv, ov] = await Promise.all([
      getDocVersion(props.path, newer.id),
      getDocVersion(props.path, older.id),
    ]);
    if (seq !== diffSeq) return; // 期间又切换了选择，本次作废
    const lines = diffLines(ov.content, nv.content);
    diffSame.value = lines.every((l) => l.kind === 'eq');
    diff.value = lines;
  } catch {
    if (seq === diffSeq) {
      diff.value = [];
      diffSame.value = false;
    }
  }
  if (seq === diffSeq) diffLoading.value = false;
}

function arm(key: string) {
  armed.value = key;
  if (armTimer !== undefined) window.clearTimeout(armTimer);
  // 4 秒不复点自动解除，避免 armed 态悄悄挂在那儿等误触
  armTimer = key ? window.setTimeout(() => { armed.value = ''; }, 4000) : undefined;
}

/** 恢复：首次点击 armed，再次点击取内容上抛。快照当前内容由 Workbench 侧做（坑12） */
async function onRestore(id: string) {
  if (armed.value !== `res:${id}`) {
    arm(`res:${id}`);
    return;
  }
  arm('');
  const path = props.path;
  const tabId = props.tabId;
  try {
    const v = await getDocVersion(path, id);
    if (disposed) return;
    emit('restore', { tabId, path, content: v.content });
    emit('close');
  } catch {
    if (!disposed) editor.showToast(t('history.restoreFailed'), 'error');
  }
}

/** 删除：同样二次确认；成功后从本地列表剔除，选中项被删则重算差异 */
async function onDelete(id: string) {
  if (armed.value !== `del:${id}`) {
    arm(`del:${id}`);
    return;
  }
  arm('');
  try {
    await deleteDocVersion(props.path, id);
    metas.value = metas.value.filter((m) => m.id !== id);
    const i = picked.value.indexOf(id);
    if (i >= 0) {
      picked.value.splice(i, 1);
      await renderDiff();
    }
  } catch {
    editor.showToast(t('history.deleteFailed'), 'error');
  }
}

watch(
  () => props.visible,
  (v) => {
    if (v) {
      // Esc 走 document 捕获：焦点不在遮罩内也能关（AppDialog/WordConvertDialog 同款）
      document.addEventListener('keydown', onKey, true);
      void loadList();
    } else {
      document.removeEventListener('keydown', onKey, true);
    }
  },
  // 父级 v-if 挂载，创建时 visible 已是 true；不带 immediate 首开不挂监听
  { immediate: true },
);

onBeforeUnmount(() => {
  disposed = true;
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
    <div class="dialog mk-history-dialog" role="dialog" aria-modal="true">
      <div class="head">
        <div class="title">
          {{ t('history.title') }}
          <span v-if="docName" class="src" :title="path">{{ docName }}</span>
        </div>
        <button class="close" :title="t('dialog.close')" :aria-label="t('dialog.close')" @click="emit('close')">
          ×
        </button>
      </div>

      <div class="body">
        <div v-if="loading" class="loading"><span class="spin" /></div>

        <div v-else-if="loadErr" class="ver-empty">
          <p class="err">{{ t('history.loadFailed') }}</p>
        </div>

        <div v-else-if="!metas.length" class="ver-empty">
          <p class="main">{{ t('history.empty') }}</p>
          <p class="sub">{{ t('history.emptyHint') }}</p>
        </div>

        <template v-else>
          <div class="hint">{{ t('history.selectHint') }}</div>
          <div class="ver-list">
            <div
              v-for="m in metas"
              :key="m.id"
              class="ver-row"
              :class="{ picked: picked.includes(m.id) }"
              @click="togglePick(m.id)"
            >
              <span class="pick-dot" :class="{ on: picked.includes(m.id) }" aria-hidden="true" />
              <span class="ver-time" :title="fmtFull(m.savedAtMs)">{{ formatFileMtime(m.savedAtMs) }}</span>
              <span class="ver-chars">{{ t('history.charsUnit', { n: m.charCount }) }}</span>
              <span v-if="m.locked" class="ver-locked">{{ t('history.locked') }}</span>
              <span class="ver-actions">
                <button
                  class="btn mini"
                  :class="{ armed: armed === `res:${m.id}` }"
                  @click.stop="onRestore(m.id)"
                >
                  {{ armed === `res:${m.id}` ? t('history.restoreArmed') : t('history.restore') }}
                </button>
                <button
                  class="btn mini"
                  :class="{ armed: armed === `del:${m.id}` }"
                  @click.stop="onDelete(m.id)"
                >
                  {{ armed === `del:${m.id}` ? t('history.deleteArmed') : t('history.delete') }}
                </button>
              </span>
            </div>
          </div>

          <div v-if="picked.length === 2" class="diff">
            <div class="diff-head">
              <span class="diff-title">{{ t('history.diffTitle') }}</span>
              <span class="diff-pair">
                {{ t('history.diffOld') }} {{ pairOld ? formatFileMtime(pairOld.savedAtMs) : '' }}
                →
                {{ t('history.diffNew') }} {{ pairNew ? formatFileMtime(pairNew.savedAtMs) : '' }}
              </span>
              <span class="diff-stats">
                <span class="diff-add-count">{{ t('history.diffAdded', { n: addedCount }) }}</span>
                <span class="diff-del-count">{{ t('history.diffRemoved', { n: removedCount }) }}</span>
              </span>
            </div>
            <div v-if="diffLoading" class="diff-lines diff-loading"><span class="spin" /></div>
            <div v-else-if="diffSame" class="diff-lines diff-same">{{ t('history.diffSame') }}</div>
            <div v-else class="diff-lines">
              <span
                v-for="(l, i) in diff ?? []"
                :key="i"
                :class="l.kind === 'add' ? 'mk-diff-add' : l.kind === 'del' ? 'mk-diff-del' : 'diff-eq'"
                >{{ l.text }}</span
              >
            </div>
          </div>
          <div v-else class="diff diff-empty">{{ t('history.diffEmpty') }}</div>
        </template>
      </div>

      <div class="actions">
        <button class="btn" @click="emit('close')">{{ t('dialog.close') }}</button>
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
  width: 640px; max-width: 92vw; max-height: 86vh;
  display: flex; flex-direction: column;
  background: var(--mk-panel); color: var(--mk-fg);
  border: 1px solid var(--mk-border); border-radius: 10px;
  box-shadow: var(--mk-shadow-dialog);
  padding: 16px;
  box-sizing: border-box;
}
.head { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
.title { min-width: 0; font-size: 14px; font-weight: 600; }
.close {
  flex: none; margin: -2px -2px 0 0; padding: 0 2px;
  border: none; background: transparent; color: var(--mk-fg-muted);
  font-size: 18px; line-height: 1; cursor: pointer;
}
.close:hover { color: var(--mk-fg); }
.title .src {
  font-weight: 400; font-size: 12px; color: var(--mk-fg-muted);
  margin-left: 8px; max-width: 320px;
  display: inline-block; overflow: hidden; text-overflow: ellipsis;
  vertical-align: bottom; white-space: nowrap;
}
.body { font-size: 13px; line-height: 1.6; overflow: auto; min-height: 0; }
.loading { display: flex; justify-content: center; padding: 28px 0; }
.spin {
  display: inline-block; width: 14px; height: 14px;
  border: 2px solid var(--mk-border); border-top-color: var(--mk-accent);
  border-radius: 50%; animation: spin 0.7s linear infinite;
}
@keyframes spin { to { transform: rotate(360deg); } }
.ver-empty { text-align: center; padding: 26px 12px; }
.ver-empty .main { margin: 0; font-size: 13px; }
.ver-empty .sub { margin: 4px 0 0; font-size: 12px; color: var(--mk-fg-muted); }
.ver-empty .err { margin: 0; font-size: 13px; color: var(--mk-danger); }

.hint { font-size: 12px; color: var(--mk-fg-muted); margin-bottom: 6px; }
.ver-list { max-height: 264px; overflow: auto; border: 1px solid var(--mk-border); border-radius: 8px; }
.ver-row {
  display: flex; align-items: center; gap: 10px;
  padding: 7px 10px; cursor: pointer; user-select: none;
  border-bottom: 1px solid var(--mk-border);
  transition: background-color 120ms ease;
}
.ver-row:last-child { border-bottom: none; }
.ver-row:hover { background: var(--mk-hover); }
.ver-row.picked { background: var(--mk-active); }
.pick-dot {
  flex: none; width: 12px; height: 12px; border-radius: 50%;
  border: 1.5px solid var(--mk-border-strong);
  transition: border-color 120ms ease, background-color 120ms ease;
}
.ver-row.picked .pick-dot { border-color: var(--mk-accent); background: var(--mk-accent); }
.ver-time { font-size: 12px; min-width: 0; white-space: nowrap; }
.ver-chars { font-size: 12px; color: var(--mk-fg-muted); flex: none; }
.ver-locked {
  flex: none; font-size: 11px; padding: 0 6px;
  border: 1px solid var(--mk-border); border-radius: 999px;
  color: var(--mk-fg-muted);
}
.ver-actions { margin-left: auto; display: flex; gap: 6px; flex: none; }

.diff { margin-top: 10px; flex: none; }
.diff-empty { font-size: 12px; color: var(--mk-fg-muted); padding: 10px 2px 2px; }
.diff-head {
  display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px;
  margin-bottom: 6px; font-size: 12px;
}
.diff-title { font-weight: 600; font-size: 13px; }
.diff-pair { color: var(--mk-fg-muted); }
.diff-stats { margin-left: auto; display: flex; gap: 10px; }
.diff-add-count { color: var(--mk-ok); }
.diff-del-count { color: var(--mk-danger); }
.diff-lines {
  background: var(--mk-bg); border: 1px solid var(--mk-border); border-radius: 6px;
  font-size: 12px; line-height: 1.55;
  max-height: 240px; overflow: auto; padding: 8px 0;
  font-family: Consolas, "Courier New", monospace;
}
.diff-lines span { display: block; padding: 0 10px; white-space: pre-wrap; word-break: break-all; }
.mk-diff-add { background: color-mix(in srgb, var(--mk-ok) 15%, transparent); }
.mk-diff-del { background: color-mix(in srgb, var(--mk-danger) 13%, transparent); }
.diff-loading { display: flex; justify-content: center; align-items: center; min-height: 60px; }
.diff-same { color: var(--mk-fg-muted); text-align: center; }

.actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; flex: none; }
.btn {
  min-width: 72px;
  border: 1px solid var(--mk-border); background: var(--mk-bg); color: var(--mk-fg);
  border-radius: 6px; padding: 6px 16px; font-size: 13px; cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
}
.btn:hover { background: var(--mk-hover); border-color: var(--mk-border-strong); }
.btn:active { background: var(--mk-active); }
.btn:focus-visible { outline: 2px solid var(--mk-accent); outline-offset: 1px; }
.btn.mini { min-width: 0; padding: 3px 10px; font-size: 12px; }
/* 二次确认臂：换红装，提示这是破坏性/覆盖性动作 */
.btn.armed {
  background: color-mix(in srgb, var(--mk-danger) 12%, transparent);
  border-color: color-mix(in srgb, var(--mk-danger) 45%, transparent);
  color: var(--mk-danger);
}
</style>
