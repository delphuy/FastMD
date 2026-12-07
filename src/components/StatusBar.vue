<script setup lang="ts">
import { computed } from 'vue';
import { Lock, LockOpen } from '@lucide/vue';
import { useEditorStore } from '../stores/editorStore';
import { useI18n } from '../i18n';
import { useTabsStore } from '../stores/tabsStore';
import type { EditorMode } from '../api/types';

const props = defineProps<{ mode: EditorMode }>();

/** 锁定阅读开关（坑 2）：状态读 editor.readLocked 镜像（不依赖 tabs），切换分发在 Workbench.toggleReadLock */
const emit = defineEmits<{ (e: 'toggleReadLock'): void }>();

const editor = useEditorStore();
const tabs = useTabsStore();
const { t } = useI18n();

const stateText = computed(() => {
  const tab = tabs.activeTab;
  if (!tab) return t('statusbar.ready');
  if (editor.saving) return t('statusbar.saving');
  return tab.isDirty ? t('statusbar.unsaved') : t('statusbar.saved');
});
const stateKind = computed(() => {
  const t = tabs.activeTab;
  if (!t) return '';
  if (editor.saving) return 'warn';
  return t.isDirty ? 'warn' : 'ok';
});
const modeText = computed(() => ({ edit: t('statusbar.modeEdit'), split: t('statusbar.modeSplit'), read: t('statusbar.modeRead') } as Record<EditorMode, string>)[props.mode] ?? props.mode);
</script>

<template>
  <footer class="statusbar">
    <span class="item strong">{{ tabs.activeTab?.title ?? t('statusbar.noDoc') }}</span>
    <span class="item" :class="stateKind">{{ stateText }}</span>
    <span class="spacer" />
    <span class="item">{{ t('statusbar.wordCount', { n: editor.wordCount.toLocaleString() }) }}</span>
    <span class="sep" />
    <span class="item">{{ t('statusbar.lineCount', { n: editor.lineCount }) }}</span>
    <!-- 阅读态无光标概念，隐藏光标项 -->
    <template v-if="mode !== 'read'">
      <span class="sep" />
      <span class="item">{{ t('statusbar.cursor', { l: editor.cursorLine, c: editor.cursorCol }) }}</span>
    </template>
    <span class="sep" />
    <span class="item">{{ modeText }}</span>
    <!-- 锁定阅读开关（坑 2）：预览标签无编辑语义不显示；锁定中点亮 accent -->
    <button
      v-if="tabs.activeTab && !tabs.activeIsPreview"
      class="item sb-lock"
      :class="{ on: editor.readLocked }"
      :aria-pressed="editor.readLocked ? 'true' : 'false'"
      :aria-label="t('statusbar.readLock')"
      v-tip="editor.readLocked ? t('statusbar.readLockTipOn') : t('statusbar.readLockTipOff')"
      @click="emit('toggleReadLock')"
    >
      <component :is="editor.readLocked ? Lock : LockOpen" class="sb-lock-ico" />
    </button>
    <template v-if="tabs.activeTab">
      <span class="sep" />
      <span class="item">{{ tabs.activeTab.encoding }}</span>
    </template>
  </footer>
</template>

<style scoped>
.statusbar {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 24px;
  padding: 0 12px;
  font-size: 11px;
  color: var(--mk-fg-muted);
  background: var(--mk-panel);
  border-top: 1px solid var(--mk-border);
  flex: none;
  user-select: none;
  overflow: hidden;
}
/* 右侧读数（字数/行/光标/模式/编码）不参与收缩：此前所有项都可收缩，
   长文件名 + 窄窗时整排被挤出右边界，utf-8 直接裁在窗口边上 */
.item { white-space: nowrap; flex: none; }
.item.strong {
  color: var(--mk-fg);
  font-weight: 500;
  /* 唯一可收缩项：空间不够时省略文件名，保住右侧读数 */
  flex: 0 1 auto;
  min-width: 0;
  max-width: 320px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.item.ok { color: var(--mk-ok); }
.item.warn { color: var(--mk-warn); }
.sep { width: 1px; height: 10px; background: var(--mk-border); }
.spacer { flex: 1; }
/* 锁定阅读按钮：复位原生按钮样式，默认与读数同色，hover 点亮，锁定中用 accent 表达「上锁」 */
.sb-lock {
  display: inline-flex;
  align-items: center;
  padding: 0;
  border: none;
  background: none;
  color: var(--mk-fg-muted);
  cursor: pointer;
  font: inherit;
}
.sb-lock:hover { color: var(--mk-fg); }
.sb-lock.on { color: var(--mk-accent); }
.sb-lock-ico { width: 11px; height: 11px; }
</style>
