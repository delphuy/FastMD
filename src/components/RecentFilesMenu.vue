<script setup lang="ts">
/** 文件菜单「最近打开」面板（命名契约 §1.3 表第 7 项）：数据走 settings.recentFiles
 *  （既有底座，存储上限 20 条），排序与欢迎页同款（openedAtMs 新→旧），不另设展示上限。
 *  打开动作不在本组件做：emit 给 Toolbar 转发 → Workbench.openFilePath，
 *  与欢迎页最近文件 / 侧栏收藏完全同一接线（跨工作区直达）。 */
import { computed } from 'vue';
import {
  File, FileArchive, FileAudio, FileCode2, FileImage, FileSpreadsheet,
  FileType2, FileText, FileVideo, Presentation, Trash2,
} from '@lucide/vue';
import { useSettingsStore } from '../stores/settingsStore';
import { useI18n } from '../i18n';
import { fileKind, type FileKind } from '../utils/fileKind';

const emit = defineEmits<{
  /** 点击最近文件：请求打开（文本/预览/系统程序由 Workbench.openFilePath 三分流决定） */
  (e: 'open', path: string): void;
}>();

const settings = useSettingsStore();
const { t } = useI18n();

/** openedAtMs 新→旧（与欢迎页 recent 同款排序）；存储侧已限 20 条，全量展示不截断 */
const items = computed(() =>
  [...settings.settings.recentFiles].sort((a, b) => b.openedAtMs - a.openedAtMs),
);

const baseName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

function kindOf(path: string): FileKind {
  return fileKind(baseName(path));
}

/** 图标按类型分流：与收藏列表（FavoriteList）同一套映射，md 强调、其余单色弱化 */
const KIND_ICONS = {
  md: FileText,
  text: FileText,
  code: FileCode2,
  doc: FileType2,
  sheet: FileSpreadsheet,
  slide: Presentation,
  pdf: FileType2,
  image: FileImage,
  media: FileVideo,
  archive: FileArchive,
  other: File,
};

/** 音频单独用喇叭图标，其余媒体沿用播放器图标（对齐 FavoriteList / FileTreeNode） */
function recentIcon(path: string) {
  const kind = kindOf(path);
  if (kind === 'media' && /^(mp3|wav|ogg|flac)$/i.test(path.split('.').pop() ?? '')) return FileAudio;
  return KIND_ICONS[kind];
}

/** 清空最近打开：只清历史记录，不动磁盘文件与已打开标签——风险等级与「移出收藏」
 *  同级（项目内确认弹窗只给会丢未保存内容的操作，如关闭标签/移除工作区），
 *  故直接执行不弹确认；清空后本面板随空态整体隐藏（同收藏列表口径） */
function clearAll() {
  void settings.update({ recentFiles: [] });
}
</script>

<template>
  <!-- 空列表整块不渲染（含分隔线，避免留下双分隔线）：与收藏列表同款空态口径，首用前零噪音 -->
  <div v-if="items.length > 0" class="mk-recent-menu">
    <div class="mk-menu-sep" />
    <div class="recent-head">
      <span class="recent-title">{{ t('toolbar.recentFiles') }}</span>
      <button class="recent-clear" type="button" v-tip="t('toolbar.clearRecentFiles')" @click="clearAll">
        <Trash2 :size="13" />
      </button>
    </div>
    <ul class="recent-list">
      <li v-for="r in items" :key="r.path" class="recent-row">
        <button class="mk-menu-item recent-item" type="button" v-tip="r.path" @click="emit('open', r.path)">
          <component
            :is="recentIcon(r.path)"
            class="mk-menu-ico"
            :class="{ 'recent-ico--md': kindOf(r.path) === 'md' }"
          />
          <span class="recent-name">{{ baseName(r.path) }}</span>
        </button>
      </li>
    </ul>
  </div>
</template>

<style scoped>
/* 面板宽度：下限对齐文件菜单既有条目（Toolbar scoped 的 .file-menu .mk-menu-item
   min-width:210px 作用不进子组件内部，此处自带同宽）；上限防长文件名把菜单撑破，
   超宽走文件名省略（.recent-name） */
.mk-recent-menu {
  min-width: 210px;
  max-width: 300px;
  display: flex;
  flex-direction: column;
}
/* 分组标题行：字号字距同 .om-group，右侧带清空按钮故用 flex 而非纯文本块 */
.recent-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px 2px;
  font-size: 10.5px;
  color: var(--mk-fg-muted);
  letter-spacing: 0.02em;
  user-select: none;
}
.recent-clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 20px;
  height: 20px;
  margin: -4px -4px -4px 0;
  border: none;
  background: transparent;
  color: var(--mk-fg-muted);
  border-radius: var(--mk-radius-sm);
  cursor: pointer;
  opacity: 0.75;
}
.recent-clear:hover { color: var(--mk-danger); background: var(--mk-hover); opacity: 1; }
.recent-clear:focus-visible { outline: var(--mk-focus-ring); outline-offset: 1px; }
/* 列表自滚（存储上限 20 条，不允许把文件菜单顶出屏），滚动不外传给菜单定位 */
.recent-list {
  list-style: none;
  margin: 0;
  padding: 0;
  max-height: 264px;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.recent-row { margin: 0; padding: 0; }
/* 条目铺满面板宽：宽度上下限由 .mk-recent-menu 兜住，文件名超出走省略 */
.recent-item { width: 100%; }
.recent-ico--md { color: var(--mk-accent); opacity: 1; }
.recent-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
