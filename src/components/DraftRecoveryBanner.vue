<script setup lang="ts">
/**
 * 崩溃草稿找回横幅（功能组3-12 草稿与异常恢复）。
 *
 * - 定位：纯提示性横幅，不阻断任何操作。启动时 hydrateSession 若从会话快照
 *   找回未保存草稿，Workbench 会把数量写入 editorStore.restoredDraftCount，
 *   >0 时本横幅出现在顶栏下方；点「知道了」归零收起，本次会话不再出现。
 * - 边界：草稿本体始终走既有 sessionSnapshot 800ms 防抖快照链路（session.json），
 *   本组件只消费计数、不碰持久化；恢复后的草稿仍是「未保存」状态，
 *   关闭标签时照旧走放弃确认（语义与 VSCode 一致），横幅不替用户做任何决定。
 * - 体积极小（纯展示 + 关闭按钮），同步引入（ParagraphSourcePopover 同款惯例），
 *   不值得为它单开 chunk。
 */
import { History } from '@lucide/vue';
import { useEditorStore } from '../stores/editorStore';
import { useI18n } from '../i18n';

const editor = useEditorStore();
const { t } = useI18n();

/** 关闭横幅：归零即消失（不改变任何标签的脏状态，纯提示收起） */
function dismiss() {
  editor.restoredDraftCount = 0;
}
</script>

<template>
  <div v-if="editor.restoredDraftCount > 0" class="mk-draft-banner" role="status">
    <History class="mk-draft-banner-ic" aria-hidden="true" />
    <span class="mk-draft-banner-text">{{
      t('workbench.draftRecovery.message', { n: editor.restoredDraftCount })
    }}</span>
    <button class="mk-draft-banner-btn" @click="dismiss">
      {{ t('workbench.draftRecovery.dismiss') }}
    </button>
  </div>
</template>

<style scoped>
/* 横幅条：顶栏下方一行，占满内容宽。全部走 --mk-* 变量，明暗与各色板自动适配 */
.mk-draft-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
  height: 30px;
  padding: 0 12px;
  font-size: 12px;
  color: var(--mk-fg);
  background: var(--mk-panel);
  border-bottom: 1px solid var(--mk-border);
  user-select: none;
  overflow: hidden;
}
/* 图标用警示色温和提醒「有未保存的东西被找回来了」，文字保持常规色（是好消息，不是错误） */
.mk-draft-banner-ic {
  width: 13px;
  height: 13px;
  flex: none;
  color: var(--mk-warn);
}
.mk-draft-banner-text {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
/* 「知道了」按钮：ghost 风格小按钮，hover 点亮（StatusBar 锁定按钮同款交互语言） */
.mk-draft-banner-btn {
  flex: none;
  padding: 2px 10px;
  border: none;
  border-radius: 4px;
  background: none;
  color: var(--mk-fg-muted);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}
.mk-draft-banner-btn:hover {
  color: var(--mk-accent-fg);
  background: var(--mk-accent);
}
</style>
