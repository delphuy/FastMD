<script setup lang="ts">
/**
 * 命令面板（功能清单#21）：Ctrl+Shift+P 唤起，模糊搜索命令并执行。
 * - 弹窗形态对齐 TabSearchModal / AppDialog 惯例：.mask 遮罩 + Esc 走 document
 *   捕获监听 + 点击遮罩遵守 settings.dialogCloseOnMask + 打开即聚焦输入框 +
 *   最小焦点陷阱 + 关闭后焦点还原；
 * - 职责刻意收窄：本组件只做「搜索 + 展示 + 键盘导航」，命令清单由 Workbench
 *   注册（唯一注册方），选中后 emit('run', id) 上抛，动作闭包全部留在 Workbench；
 * - 命令名一律 t(labelKey) 词条驱动（cmd.*）；匹配段高亮是可选项，本版未实现；
 * - 键盘导航对齐 SearchHub / TabSearchModal：↑↓ 移动选中并跟随滚动（nearest），
 *   Enter 执行选中命令并关闭；
 * - 空 输入：全部命令按 group 分组展示（组头不可选中，绝对序号参与键盘导航，
 *     序号在分段边界处连续递增）；非空输入：单段平铺（模糊匹配分数序）。
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useDialogClose } from '../composables/useDialogClose';
import { useI18n } from '../i18n';
import { COMMAND_GROUP_ORDER, fuzzyMatchCommands, type CommandItem } from '../utils/commandRegistry';

const props = defineProps<{ visible: boolean; items: CommandItem[] }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'run', id: string): void }>();

const { t } = useI18n();
const { maskCloses } = useDialogClose();

// ---- 搜索：瞬态输入词只留在组件本地（命令清单由 Workbench 注入，本组件零持久化）----
const keyword = ref('');
const ipt = ref<HTMLInputElement | null>(null);
const listRef = ref<HTMLElement | null>(null);
const dialogRef = ref<HTMLElement | null>(null);

/** 匹配结果：空输入 = 全部命令原样返回；非空 = 模糊匹配（命令名 + keywords），按分排序 */
const matched = computed<CommandItem[]>(() =>
  fuzzyMatchCommands(props.items, keyword.value, (it) => t(it.labelKey)),
);

/** 展示分段：seg.offset 是该段首行在全部可选行里的绝对序号（键盘导航用）；
 *  COMMAND_GROUP_ORDER 之外的未知 group 兜底进 groupOther，排在已知组之后 */
const segments = computed<{ labelKey: string | null; offset: number; rows: CommandItem[] }[]>(() => {
  const kw = keyword.value.trim();
  if (kw) return [{ labelKey: null, offset: 0, rows: matched.value }];
  const byGroup = new Map<string, CommandItem[]>();
  for (const it of matched.value) {
    const list = byGroup.get(it.group);
    if (list) list.push(it);
    else byGroup.set(it.group, [it]);
  }
  const segs: { labelKey: string | null; offset: number; rows: CommandItem[] }[] = [];
  let offset = 0;
  for (const g of COMMAND_GROUP_ORDER) {
    const rows = byGroup.get(g.id);
    if (!rows?.length) continue;
    segs.push({ labelKey: g.labelKey, offset, rows });
    offset += rows.length;
    byGroup.delete(g.id);
  }
  if (byGroup.size) {
    segs.push({ labelKey: 'commandPalette.groupOther', offset, rows: [...byGroup.values()].flat() });
  }
  return segs;
});

const total = computed(() => segments.value.reduce((n, seg) => n + seg.rows.length, 0));

/** 绝对序号 → 命令条目（Enter 执行 / 键盘高亮共用） */
function itemAt(i: number): CommandItem | undefined {
  for (const seg of segments.value) {
    if (i < seg.offset + seg.rows.length) return seg.rows[i - seg.offset];
  }
  return undefined;
}

// ---- 键盘导航：↑↓ 移动选中 + Enter 执行（对齐 SearchHub 的 selIdx/scrollIntoView 惯例）----
const selIdx = ref(0);
watch(
  () => total.value,
  () => {
    selIdx.value = 0;
  },
);
watch(selIdx, async () => {
  await nextTick();
  listRef.value?.querySelector('.mk-cmd-item.sel')?.scrollIntoView({ block: 'nearest' });
});

function selNext(): void {
  if (total.value === 0) return;
  selIdx.value = Math.min(selIdx.value + 1, total.value - 1);
}
function selPrev(): void {
  if (total.value === 0) return;
  selIdx.value = Math.max(selIdx.value - 1, 0);
}
function onEnter(): void {
  const item = itemAt(selIdx.value);
  if (item) pick(item);
}

/** 点选/Enter 共用出口：先上抛 id 给 Workbench 执行动作，再收面板（同 TabSearchModal 次序） */
function pick(item: CommandItem): void {
  emit('run', item.id);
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
    <div ref="dialogRef" class="mk-cmd-palette" role="dialog" aria-modal="true" tabindex="-1">
      <div class="head">
        <div class="title">{{ t('commandPalette.title') }}</div>
        <button class="close" :title="t('dialog.close')" :aria-label="t('dialog.close')" @click="closeNow">×</button>
      </div>
      <input
        ref="ipt"
        class="ipt"
        v-model="keyword"
        :placeholder="t('commandPalette.placeholder')"
        spellcheck="false"
        @keydown.down.prevent="selNext"
        @keydown.up.prevent="selPrev"
        @keydown.enter.prevent="onEnter"
      />
      <div ref="listRef" class="list">
        <template v-for="seg in segments" :key="seg.labelKey ?? 'matches'">
          <div v-if="seg.labelKey" class="grp">{{ t(seg.labelKey) }}</div>
          <button
            v-for="(row, i) in seg.rows"
            :key="row.id"
            class="mk-cmd-item"
            :class="{ sel: seg.offset + i === selIdx }"
            @click="pick(row)"
          >
            {{ t(row.labelKey) }}
          </button>
        </template>
        <p v-if="total === 0" class="empty">{{ t('commandPalette.empty') }}</p>
      </div>
      <div class="foot">
        <span class="keys">
          <kbd>↑</kbd><kbd>↓</kbd> {{ t('search.nav') }}
          <kbd>↵</kbd> {{ t('search.select') }}
          <kbd>Esc</kbd> {{ t('search.close') }}
        </span>
        <span class="cnt">{{ total }}</span>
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
.mk-cmd-palette {
  width: 480px; max-width: 90vw;
  background: var(--mk-panel); color: var(--mk-fg);
  border: 1px solid var(--mk-border); border-radius: 10px;
  box-shadow: var(--mk-shadow-dialog);
  padding: 16px;
}
/* 容器只是键盘落点（tabindex="-1"），不需要整框焦点环 */
.mk-cmd-palette:focus { outline: none; }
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
  max-height: 380px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
/* 分组头：只是视觉标签，不可选中、不参与键盘导航 */
.grp {
  padding: 6px 8px 2px;
  font-size: 11px;
  color: var(--mk-fg-muted);
}
.mk-cmd-item {
  display: block;
  width: 100%;
  padding: 6px 8px;
  border: none; border-radius: 6px;
  background: transparent;
  color: var(--mk-fg-muted);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.mk-cmd-item:hover, .mk-cmd-item.sel { background: var(--mk-hover); color: var(--mk-fg); }
.mk-cmd-item.sel { outline: 1px solid var(--mk-accent-weak); }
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
