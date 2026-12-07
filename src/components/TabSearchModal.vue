<script setup lang="ts">
/**
 * 标签页搜索弹窗（功能组2-9）：标签开得多时按名称快速定位目标标签。
 * - 弹窗形态对齐 AppDialog 惯例：.mask 遮罩 + Esc 走 document 捕获监听 +
 *   点击遮罩遵守 settings.dialogCloseOnMask + 打开即聚焦输入框 + 最小焦点陷阱；
 * - 过滤口径：输入词对标签名与路径做不区分大小写子串匹配；空词展示全部标签；
 * - 键盘导航对齐 SearchHub：↑↓ 移动选中并跟随滚动（scrollIntoView nearest），
 *   Enter 激活选中标签并关闭；底栏快捷键提示复用 search 包既有词条；
 * - 激活复用 tabsStore.activate：activeId watch 会自动把激活标签滚进标签栏可视区。
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { FileText } from '@lucide/vue';
import { useTabsStore, type DocumentTab } from '../stores/tabsStore';
import { useDialogClose } from '../composables/useDialogClose';
import { useI18n } from '../i18n';

const props = defineProps<{ visible: boolean }>();
const emit = defineEmits<{ (e: 'close'): void }>();

const tabs = useTabsStore();
const { t } = useI18n();
const { maskCloses } = useDialogClose();

// ---- 过滤：瞬态搜索词只留在组件本地（tabsStore 不存 UI 态，契约见 AGENTS §1.3 表第 9 项）----
const keyword = ref('');
const ipt = ref<HTMLInputElement | null>(null);
const listRef = ref<HTMLElement | null>(null);
const dialogRef = ref<HTMLElement | null>(null);

/** 匹配口径：标签名或路径含输入词（不区分大小写）；空词 = 全部标签（打开即看全景） */
const filtered = computed<DocumentTab[]>(() => {
  const kw = keyword.value.trim().toLowerCase();
  if (!kw) return tabs.tabs;
  return tabs.tabs.filter(
    (tab) => tab.title.toLowerCase().includes(kw) || (tab.path ?? '').toLowerCase().includes(kw),
  );
});

// ---- 键盘导航：↑↓ 移动选中 + Enter 激活（对齐 SearchHub 的 selIdx/scrollIntoView 惯例）----
const selIdx = ref(0);
watch(
  () => filtered.value.length,
  () => {
    selIdx.value = 0;
  },
);
watch(selIdx, async () => {
  await nextTick();
  listRef.value?.querySelector('.item.sel')?.scrollIntoView({ block: 'nearest' });
});

function selNext(): void {
  if (!filtered.value.length) return;
  selIdx.value = Math.min(selIdx.value + 1, filtered.value.length - 1);
}
function selPrev(): void {
  if (!filtered.value.length) return;
  selIdx.value = Math.max(selIdx.value - 1, 0);
}
function onEnter(): void {
  const tab = filtered.value[selIdx.value];
  if (tab) pick(tab);
}

/** 点选/Enter 共用出口：复用 tabsStore.activate 激活（activeId watch 自动滚动到可视区） */
function pick(tab: DocumentTab): void {
  tabs.activate(tab.id);
  closeNow();
}

// ---- 弹窗生命周期：AppDialog 同款 —— Esc 捕获监听、焦点收放、最小焦点陷阱 ----
let restoreFocusTo: HTMLElement | null = null;

function closeNow(): void {
  restoreFocusTo?.focus?.();
  restoreFocusTo = null;
  emit('close');
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.stopPropagation();
    closeNow();
  } else if (e.key === 'Tab') {
    trapTab(e);
  }
}

/** 最小焦点陷阱：Tab 在弹窗内首尾循环，不跑到遮罩背后（AppDialog 同款） */
function trapTab(e: KeyboardEvent) {
  const items = dialogRef.value?.querySelectorAll<HTMLElement>(
    'button:not(:disabled), input:not(:disabled), [href], [tabindex]:not([tabindex="-1"])',
  );
  if (!items?.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  if (e.shiftKey && (active === first || active === dialogRef.value)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && active === last) {
    e.preventDefault();
    first.focus();
  }
}

watch(
  () => props.visible,
  (v) => {
    if (v) {
      restoreFocusTo = document.activeElement as HTMLElement | null;
      document.addEventListener('keydown', onKey, true);
      keyword.value = '';
      selIdx.value = 0;
      void nextTick(() => {
        ipt.value?.focus();
        ipt.value?.select();
      });
    } else {
      document.removeEventListener('keydown', onKey, true);
    }
  },
  // 父级用 v-if 挂载本组件，创建时 visible 已为 true —— immediate 必须开，否则首次打开不挂 Esc 监听
  { immediate: true },
);
onBeforeUnmount(() => document.removeEventListener('keydown', onKey, true));

function onMaskClick() {
  if (maskCloses()) closeNow();
}
</script>

<template>
  <div v-if="visible" class="mask" @click.self="onMaskClick">
    <div ref="dialogRef" class="dialog mk-tab-search" role="dialog" aria-modal="true" tabindex="-1">
      <div class="head">
        <div class="title">{{ t('tabbar.searchTabs') }}</div>
        <button class="close" :title="t('dialog.close')" :aria-label="t('dialog.close')" @click="closeNow">×</button>
      </div>
      <input
        ref="ipt"
        class="ipt"
        v-model="keyword"
        :placeholder="t('tabbar.searchPlaceholder')"
        spellcheck="false"
        @keydown.down.prevent="selNext"
        @keydown.up.prevent="selPrev"
        @keydown.enter.prevent="onEnter"
      />
      <div ref="listRef" class="list">
        <button
          v-for="(tab, i) in filtered"
          :key="tab.id"
          class="item"
          :class="{ sel: i === selIdx, active: tab.id === tabs.activeId }"
          v-tip="tab.path ?? t('tabbar.untitled')"
          @click="pick(tab)"
        >
          <FileText class="it-ico" />
          <span class="it-main">
            <span class="it-title">{{ tab.title }}<span class="it-dirty" v-if="tab.isDirty" /></span>
            <span class="it-path">{{ tab.path ?? t('tabbar.untitled') }}</span>
          </span>
        </button>
        <p v-if="filtered.length === 0" class="empty">{{ t('tabbar.searchEmpty') }}</p>
      </div>
      <div class="foot">
        <span class="keys">
          <kbd>↑</kbd><kbd>↓</kbd> {{ t('search.nav') }}
          <kbd>↵</kbd> {{ t('search.select') }}
          <kbd>Esc</kbd> {{ t('search.close') }}
        </span>
        <span class="cnt">{{ filtered.length }}</span>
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
  width: 420px; max-width: 90vw;
  background: var(--mk-panel); color: var(--mk-fg);
  border: 1px solid var(--mk-border); border-radius: 10px;
  box-shadow: var(--mk-shadow-dialog);
  padding: 16px;
}
/* 容器只是键盘落点（tabindex="-1"），不需要整框焦点环 */
.dialog:focus { outline: none; }
.head { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
.title { font-size: 14px; font-weight: 600; }
.close {
  flex: none; margin: -2px -2px 0 0; padding: 0 2px;
  border: none; background: transparent; color: var(--mk-fg-muted);
  font-size: 18px; line-height: 1; cursor: pointer;
}
.close:hover { color: var(--mk-fg); }
.ipt {
  width: 100%; box-sizing: border-box;
  border: 1px solid var(--mk-border); border-radius: 6px;
  background: var(--mk-bg); color: var(--mk-fg);
  padding: 6px 10px; font-size: 13px; outline: none;
}
.ipt:focus { border-color: var(--mk-accent); }
.list {
  margin-top: 10px;
  max-height: 320px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 6px 8px;
  border: none; border-radius: 6px;
  background: transparent;
  color: var(--mk-fg-muted);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.item:hover, .item.sel { background: var(--mk-hover); color: var(--mk-fg); }
.item.sel { outline: 1px solid var(--mk-accent-weak); }
/* 当前活动标签：主文字提亮 + 图标染主题色，与选中态（背景高亮）区分 */
.item.active { color: var(--mk-fg); }
.item.active .it-ico { color: var(--mk-accent); opacity: 1; }
.it-ico { width: 13px; height: 13px; flex: none; opacity: 0.8; }
.it-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.it-title {
  display: flex; align-items: center; gap: 6px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.it-dirty { width: 6px; height: 6px; border-radius: 9999px; background: var(--mk-warn); flex: none; }
.it-path {
  font-size: 11px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.empty { margin: 12px 0; text-align: center; font-size: 12px; color: var(--mk-fg-muted); }
.foot {
  display: flex; align-items: center; justify-content: space-between;
  gap: 12px; margin-top: 12px;
  font-size: 12px; color: var(--mk-fg-muted);
}
.keys { flex: 1; display: flex; align-items: center; gap: 4px; white-space: nowrap; }
.cnt { flex: none; }
kbd {
  display: inline-block;
  padding: 1px 5px;
  border: 1px solid var(--mk-border);
  border-bottom-width: 2px;
  border-radius: 4px;
  background: var(--mk-bg);
  font-size: 11px;
  font-family: inherit;
  color: var(--mk-fg);
}
</style>
