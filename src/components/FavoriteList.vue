<script setup lang="ts">
/** 收藏文件列表（FileTree 顶部可折叠区）：数据走 settings.favoriteFiles，
 *  与当前工作区无关——切换/关闭工作区后依旧可见（跨工作区直达）。
 *  打开动作不在本组件做：emit 给 FileTree 转发到父级，与「最近文件」同款口径（openFilePath） */
import { computed, ref } from 'vue';
import {
  File, FileArchive, FileAudio, FileCode2, FileImage, FileSpreadsheet,
  FileType2, FileText, FileVideo, Presentation, ChevronDown, ChevronRight, X,
} from '@lucide/vue';
import { useSettingsStore } from '../stores/settingsStore';
import { useI18n } from '../i18n';
import { fileKind, type FileKind } from '../utils/fileKind';

const emit = defineEmits<{
  /** 点击收藏项：请求打开（模式由外层 openFilePath 按用户偏好决定） */
  (e: 'open', path: string): void;
}>();

const settings = useSettingsStore();
const { t } = useI18n();

/** 折叠态：会话内本地状态，不持久化（无对应设置项，避免借道扩字段） */
const collapsed = ref(false);

/** 最近加入的在前（与最近文件同款排序口径），不分组 */
const items = computed(() =>
  [...settings.settings.favoriteFiles].sort((a, b) => b.addedAtMs - a.addedAtMs),
);

const baseName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

function kindOf(path: string): FileKind {
  return fileKind(baseName(path));
}

/** 图标按类型分流：与 FileTreeNode 同一套映射（md 强调、其余单色 muted） */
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

/** 音频单独用喇叭图标，其余媒体沿用播放器图标（对齐 FileTreeNode） */
function favIcon(path: string) {
  const kind = kindOf(path);
  if (kind === 'media' && /^(mp3|wav|ogg|flac)$/i.test(path.split('.').pop() ?? '')) return FileAudio;
  return KIND_ICONS[kind];
}

/** 移出收藏（不删磁盘文件）：按路径全等过滤后整包写回设置 */
function removeAt(path: string) {
  settings.update({ favoriteFiles: settings.settings.favoriteFiles.filter((f) => f.path !== path) });
}
</script>

<template>
  <!-- 无收藏时整块不渲染：首用前零噪音，加入第一条后常驻 -->
  <section v-if="items.length > 0" class="mk-fav-section">
    <button class="fav-head" @click="collapsed = !collapsed">
      <ChevronDown v-if="!collapsed" class="fav-caret" :size="12" />
      <ChevronRight v-else class="fav-caret" :size="12" />
      <span class="fav-title">{{ t('filetree.favorites.title') }}</span>
    </button>
    <ul v-if="!collapsed" class="fav-list">
      <li v-for="f in items" :key="f.path" class="mk-fav-item">
        <button class="fav-open" v-tip="f.path" @click="emit('open', f.path)">
          <component
            :is="favIcon(f.path)"
            class="fav-ico"
            :class="{ 'fav-ico--md': kindOf(f.path) === 'md' }"
          />
          <span class="fav-name">{{ f.alias || baseName(f.path) }}</span>
        </button>
        <button class="fav-remove" v-tip="t('filetree.favorites.removeTip')" @click.stop="removeAt(f.path)">
          <X :size="13" />
        </button>
      </li>
    </ul>
  </section>
</template>

<style scoped>
/* 与 .panel-head 同族的小节标题：小号加重灰字，宽度吃满整行点击折叠 */
.mk-fav-section {
  flex: none;
  border-bottom: 1px solid var(--mk-border);
  padding: 1px 0 3px;
}
.fav-head {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
  padding: 4px 6px 4px 12px;
  border: none;
  background: transparent;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.5px; /* 中文标签：字距收紧避免松散（同 .panel-head） */
  color: var(--mk-fg-muted);
  cursor: pointer;
  border-radius: var(--mk-radius-sm);
}
.fav-head:hover { color: var(--mk-fg); }
.fav-caret { flex: none; opacity: 0.7; }
/* 列表超长时自己滚（收藏几十条也不许把树顶出屏） */
.fav-list {
  list-style: none;
  margin: 0;
  padding: 0 6px 2px 4px;
  max-height: 200px;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.mk-fav-item {
  display: flex;
  align-items: center;
  gap: 2px;
  border-radius: var(--mk-radius-sm);
}
.mk-fav-item:hover { background: var(--mk-hover); }
.fav-open {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 4px 2px 4px 4px;
  border: none;
  background: transparent;
  font-size: 12.5px;
  color: var(--mk-fg);
  cursor: pointer;
  text-align: left;
}
.fav-ico { width: 15px; height: 15px; flex: none; color: var(--mk-fg-muted); }
.fav-ico--md { color: var(--mk-accent); opacity: 0.9; }
.fav-name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* 移出按钮默认隐形，行悬停才浮现：列表常态只看名字，不摆一列叉 */
.fav-remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 20px;
  height: 20px;
  margin-right: 2px;
  border: none;
  background: transparent;
  color: var(--mk-fg-muted);
  border-radius: var(--mk-radius-sm);
  cursor: pointer;
  opacity: 0;
}
.mk-fav-item:hover .fav-remove { opacity: 1; }
.fav-remove:hover { color: var(--mk-danger); background: var(--mk-hover); }
</style>
