<script setup lang="ts">
/**
 * 主工作台：三栏布局 + 保存流水线 + 快捷键 + 导出/打印。
 * 只依赖 adapters 契约与 stores，不直接 import md-editor-v3。
 */
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch, type CSSProperties } from 'vue';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { listen } from '@tauri-apps/api/event';
import { AlertCircle, CheckCircle2, Info } from '@lucide/vue';

import Toolbar from '../components/Toolbar.vue';
import TabBar from '../components/TabBar.vue';
import StatusBar from '../components/StatusBar.vue';
import OutlinePanel from '../components/OutlinePanel.vue';
import OutlineRail from '../components/OutlineRail.vue';
import FileTree from '../components/FileTree.vue';
import SearchHub from '../components/SearchHub.vue';
import SettingsDialog from '../components/SettingsDialog.vue';
import WelcomeHost from '../components/WelcomeHost.vue';
import AppDialog from '../components/AppDialog.vue';
import FolderPicker from '../components/FolderPicker.vue';
import FloatTip from '../components/FloatTip.vue';
import EditorCtxMenu from '../components/EditorCtxMenu.vue';
// 段落源码浮窗（功能组1-4）：体积极小的常驻浮层，直接同步引入，不值得为它单开 chunk
import ParagraphSourcePopover from '../components/ParagraphSourcePopover.vue';
import WikiPreviewPopover from '../components/WikiPreviewPopover.vue';
// 崩溃草稿找回横幅（功能组3-12）：同上，极小常驻横幅，同步引入；
// 显示与否由 editorStore.restoredDraftCount 驱动（hydrateSession 回填）
import DraftRecoveryBanner from '../components/DraftRecoveryBanner.vue';
import DeskPet from '../components/DeskPet.vue';
// docx-preview / xlsx 体积大（合计约 1.6MB 未压缩）且仅在点开对应文件时才渲染：
// 懒加载拆出首屏 chunk（P1-7），模板用法不变
const DocxPreview = defineAsyncComponent(() => import('../components/preview/DocxPreview.vue'));
const SheetPreview = defineAsyncComponent(() => import('../components/preview/SheetPreview.vue'));
const PdfPreview = defineAsyncComponent(() => import('../components/preview/PdfPreview.vue'));
/** Word 反转弹窗同样懒加载：它静态引用 docxToMd / docxPreviewToMh，连带把 mammoth 全家
 *  （mammoth+jszip+xmlbuilder+@xmldom+lop+dingbat ≈260KB min）拖进首屏，而弹窗点开才有用 */
const WordConvertDialog = defineAsyncComponent(() => import('../components/WordConvertDialog.vue'));
/** 标签页搜索弹窗（功能组2-9）同样懒加载：仅在点开时挂载，过滤/键盘/激活逻辑全在弹窗内 */
const TabSearchModal = defineAsyncComponent(() => import('../components/TabSearchModal.vue'));
/** 版本历史弹窗（功能组3-11）懒加载：点开才挂载；列表/比较/删除全在弹窗内，
 *  恢复动作上抛给本组件走保存流水线 */
const VersionHistoryDialog = defineAsyncComponent(() => import('../components/VersionHistoryDialog.vue'));
/** 闪念抽屉（功能清单#22）懒加载：点开才挂载；录入/删除自管，
 *  归档动作上抛给本组件走编辑器 insert（engineRef 在这边） */
const FleetingDrawer = defineAsyncComponent(() => import('../components/FleetingDrawer.vue'));
/** EPUB 导出元信息弹窗（功能组4-4）懒加载：点开才挂载；书名/作者/拆分级别表单全在
 *  弹窗内自管，确认上抛 {title, author, splitLevel} 交本组件走导出流水线 */
const EpubExportDialog = defineAsyncComponent(() => import('../components/EpubExportDialog.vue'));
/** CSS 模板批量导出弹窗（功能组4-18）懒加载：点开才挂载；多选源文件 / 模板
 *  管理 / 串行导出（进度 k/N、可停止、单文件失败续跑）全在弹窗内自管，
 *  运行态经 @busy 上抛占 exportingWord 导出锁 */
const BatchExportDialog = defineAsyncComponent(() => import('../components/BatchExportDialog.vue'));
/** 命令面板（功能清单#21）懒加载：点开才挂载；搜索/分组/键盘导航全在弹窗内。
 *  命令清单与动作闭包由本组件注册（唯一注册方），选中后上抛 id 在本组件执行 */
const CommandPalette = defineAsyncComponent(() => import('../components/CommandPalette.vue'));
import ImagePreview from '../components/preview/ImagePreview.vue';
import HtmlFrame from '../components/preview/HtmlFrame.vue';
import SvgFrame from '../components/preview/SvgFrame.vue';
import { MdEditorV3Engine, CodeEditorEngine, WangEditorEngine, type EngineHandle } from '../adapters';
import { cancelScrollRestore } from '../adapters/scrollRestore';
import type { EditorCtxPayload, ParaSourcePayload, WikiHoverPayload, WikiPreviewState } from '../adapters/IMarkdownEngine';
import type { CommandItem } from '../utils/commandRegistry';
import { buildWikiFileIndex, renderWikiSummary, resolveWikiTarget, setWikiRenderContext, WIKI_PREVIEW_LIMIT } from '../utils/wikiLink';
import { extractOutline } from '../utils/outline';
import { modHint } from '../utils/keyHint';
import { formatMarkdown } from '../utils/mdFormat';
import { formatXml } from '../utils/markup';
import { copyImageFile } from '../utils/clipboardImage';
import { buildCopyHtml, type CopyTarget } from '../utils/copyHtml';
import { writeClipboardHtml, CLIPBOARD_UNAVAILABLE } from '../utils/clipboardHtml';
import {
  hydrateSession,
  applyActiveTabMode,
  startSessionSnapshot,
  flushSessionSnapshot,
  resumeSessionSnapshot,
} from '../utils/sessionSnapshot';
import { listDocVersions, getDocVersion, saveDocVersion } from '../api/historyApi';
import type { OutlineItem } from '../stores/editorStore';

import { useSettingsStore } from '../stores/settingsStore';
import { useWorkspaceStore } from '../stores/workspaceStore';
import { textKindOf, isPreviewKind, useTabsStore } from '../stores/tabsStore';
import type { DocumentTab, TabKind } from '../stores/tabsStore';
import { extractHtmlOutline, useEditorStore } from '../stores/editorStore';
import { useSearchStore } from '../stores/searchStore';
import { useFilePickerStore } from '../stores/filePickerStore';
import { useFleetingStore } from '../stores/fleetingStore';
import { usePetStore } from '../stores/petStore';
import { useExternalChangeGuard } from '../composables/useExternalChangeGuard';
import { useReadingPosition } from '../composables/useReadingPosition';

import {
  getFileMeta,
  openInSystem,
  openUrl,
  openWebWindow,
  listSiblingFiles,
  probePreviewKind,
  probeTextFile,
  readFile,
  saveTextAt,
  takePendingOpenArgs,
  writeFileAtomic,
} from '../api/fileApi';
import { exportDocx, exportHtml, exportPdf, exportPng, exportLongImage, exportEpub } from '../api/exportApi';
import { IpcError } from '../api/ipc';
import { createWorkspaceDir, getDefaultWorkspaceParent } from '../api/workspaceApi';
import type { WordStyleOpts } from '../convert/htmlToDocx';
import { allowAssetDir } from '../api/imageApi';
import type { EditorMode, FolderAppearance, FleetingNote, PreviewBarMode, ReadLayout, ThemeKind } from '../api/types';
import { DEFAULT_SETTINGS, FONT_MAX, FONT_MIN, FONT_STEP } from '../api/types';
import { fileKind, isCodeExt } from '../utils/fileKind';
import type { TableOp } from '../utils/mdTable';
import {
  BLOCK_EXAMPLE_KEYS, HEADING_EXAMPLE_KEY, HEADING_LEVELS, WRAP_ACTIONS,
  type FormatId, type HeadingId, type WrapActionId,
} from '../utils/mdActions';
import type { BlockFormatKind } from '../utils/mdLineFormat';
import { expandReplacement, findMatchAt, replaceAll, type FindOptions, type ReplaceRequest } from '../utils/mdReplace';
import { TEMPLATES, type MdTemplate } from '../utils/markdownTemplate';
import { debounce } from '../utils/common';
import { queueDocumentSave, saveTabsForClose } from '../utils/documentSaveQueue';
import { archiveFleetingNote } from '../utils/archiveFleeting';
import { resolveHistoryTarget, restoreHistorySafely } from '../utils/restoreHistory';
import { isPathInside, isWinStylePath, joinPath, joinRelPath } from '../utils/pathJoin';
import { effectiveAppearance, normalizeFolderKey, setFolderAppearanceContext } from '../utils/folderAppearance';
import { useI18n } from '../i18n';

const { t } = useI18n();
const settings = useSettingsStore();
const ws = useWorkspaceStore();
const tabs = useTabsStore();
const editor = useEditorStore();
const search = useSearchStore();
const filePicker = useFilePickerStore();

/** 外部修改检测（composable 内自带窗口聚焦 + 轮询触发）：脏标签撞车时弹对话框让用户裁决 */
const {
  conflict: externalConflict,
  resolveReload: onExternalReload,
  resolveKeep: onExternalKeep,
} = useExternalChangeGuard();

/** 三个引擎各自持 ref（引擎常驻挂载后并存，不能用同名 ref 互踩）；
 *  engineRef 由当前激活标签种类路由到对应实例 */
const codeEngineRef = ref<EngineHandle | null>(null);
const mdEngineRef = ref<EngineHandle | null>(null);
const wangEngineRef = ref<EngineHandle | null>(null);
/** 标签栏组件引用：F2 重命名当前文档经 TabBar.renameActive() 走同一对话框链路 */
const tabBarRef = ref<InstanceType<typeof TabBar> | null>(null);
/** SVG 预览框：右键「导出为图片」要问它当前这一档的画幅（尺寸真相源在框内） */
const svgFrameRef = ref<InstanceType<typeof SvgFrame> | null>(null);

/** 内容区刷新动效：标签右键「刷新」重读完成后短促淡入（先摘 class 再挂回以重启动画） */
const reloadFlash = ref(false);
function flashReloadArea() {
  reloadFlash.value = false;
  void nextTick(() => {
    reloadFlash.value = true;
    setTimeout(() => (reloadFlash.value = false), 480);
  });
}
/** 目录树组件引用：Shift+F 按名称过滤经 FileTree.openFilter() 打开并聚焦 */
const fileTreeRef = ref<InstanceType<typeof FileTree> | null>(null);
/** 标记文档所在目录（相对资源经 asset:// base 解析）。
 *  draftPath 升级（§6.5 V1）：未保存标签（path=null）用意向路径兜底——
 *  反转产物「转换后打开」的相对路径图片据此解析，不再破图 */
const activeDocPath = computed(() => tabs.activeTab?.path ?? tabs.activeTab?.draftPath ?? null);
const showSettings = ref(false);
/** 标签页搜索弹窗开关（功能组2-9）：TabBar 右端搜索按钮唤起，激活复用 tabsStore.activate */
const showTabSearch = ref(false);
/** 命令面板开关（功能清单#21）：Ctrl+Shift+P 唤起；命令执行回本组件动作闭包 */
const showCmdPalette = ref(false);
/** 设置面板打开时落哪一栏：码猫右键菜单直接进「操作」（码猫分组在那里），其余入口默认外观 */
type SettingsSection = 'appearance' | 'editor' | 'actions' | 'export' | 'about';
const settingsSection = ref<SettingsSection>('appearance');
function openSettings(section: SettingsSection = 'appearance') {
  settingsSection.value = section;
  showSettings.value = true;
}

/** 顶栏 GitHub 入口：用系统默认浏览器打开仓库 */
const GITHUB_URL = 'https://github.com/delphuy/FastMD';
function openGithub() {
  void openUrl(GITHUB_URL).catch(() => {
    /* open_url 失败（无默认浏览器等）静默忽略，仓库链接已可手动复制 */
  });
}

/** 顶栏「更新」入口：打开对应 Release 页（有更新时指向最新 Release，否则指向发布列表） */
const GITHUB_RELEASES = 'https://github.com/delphuy/FastMD/releases';
function openReleases(url: string) {
  void openUrl(url || GITHUB_RELEASES).catch(() => {
    /* 失败时静默忽略 */
  });
}
/** 统一搜索面板（SearchHub）模式：'file' 文件内查找 / 'global' 全局搜索 */
const hubMode = ref<'file' | 'global'>('file');
/** 左侧工作区显示/隐藏（隐藏后经顶栏「展开侧边栏」恢复）。
 *  出厂/升级后默认收起：启动恢复 lastWorkspace 时也保持隐藏，只有用户主动打开或切换工作区才展开 */
const sidebarVisible = ref(false);
/** 启动直开闸门（2026-10-24）：从首帧起先不挂欢迎页，等「有没有待打开的启动文件」这一判定回来。
 *  以前取件排在设置/监听注册/工作区全树/会话恢复之后，双击关联文件要等这一长串跑完，
 *  期间中心区一直挂着欢迎页（书桌版还要读最近文件摘要、扫工作区、查更新）——
 *  用户看到的就是"先绕欢迎页一圈"。无启动文件时判定只用几毫秒，正常启动几乎无感。 */
const bootOpening = ref(true);
/** 启动文件名（占位提示用）：只取第一个，多文件时给个代表名即可 */
const bootFileName = ref('');
/** 书桌版欢迎页是否自带左侧目录栏（WelcomeHost 上报）。
 *  为 true 时全局侧栏让位——书桌页里的目录栏与它是同一份数据，同时出现会重复 */
const deskRail = ref(false);
/** 真正生效的判据：欢迎页还在（无活动标签）且它上报了目录栏 */
const deskRailActive = computed(() => deskRail.value && !tabs.activeTab);
/** 工作区侧栏唯一的开合口：工具栏按钮与 Ctrl+Tab 都走这里，别各写一份取反 */
function toggleSidebar(): void {
  sidebarVisible.value = !sidebarVisible.value;
}

/** 轻提示展示层：去重合并 + 分级停留 + 上限 3 条，避免连发刷屏 */
interface ToastItem {
  /** 稳定自增 id：仅作 :key。去重合并时保持不变——若用 seq 做 key，
   *  合并改写 seq 会改变 :key 使 TransitionGroup 销毁重建 DOM、重播进出场动画（P2-31） */
  id: number;
  /** 来源序号（editor.toast.seq）：仅用于 dismiss 查找与定时器归属 */
  seq: number;
  text: string;
  kind: 'info' | 'error' | 'success';
  count: number;
  timer: number;
}
let toastUid = 0;
const MAX_TOASTS = 3;
/** 错误要留时间读，成功一闪而过即可 */
const TOAST_MS: Record<string, number> = { error: 5000, info: 2600, success: 2000 };
const toasts = ref<ToastItem[]>([]);

function dismissToast(seq: number) {
  const hit = toasts.value.find((t) => t.seq === seq);
  if (hit) clearTimeout(hit.timer);
  toasts.value = toasts.value.filter((t) => t.seq !== seq);
}

watch(
  () => editor.toast.seq,
  () => {
    const { seq, text, kind } = editor.toast;
    // 同文案同类型连发：只累加计数并重置倒计时（Ctrl+S 连点、自动保存最常见）
    const dup = toasts.value.find((t) => t.text === text && t.kind === kind);
    if (dup) {
      clearTimeout(dup.timer);
      dup.count += 1;
      dup.seq = seq; // 仅更新 dismiss 查找用的 seq，:key（id）不动，不重播动画
      dup.timer = window.setTimeout(() => dismissToast(seq), TOAST_MS[kind] ?? 2600);
      return;
    }
    const item: ToastItem = { id: ++toastUid, seq, text, kind, count: 1, timer: 0 };
    item.timer = window.setTimeout(() => dismissToast(seq), TOAST_MS[kind] ?? 2600);
    toasts.value.push(item);
    // 超出上限丢最旧的一条
    while (toasts.value.length > MAX_TOASTS) {
      const drop = toasts.value.shift();
      if (drop) clearTimeout(drop.timer);
    }
  },
);

/** 关闭标签确认：tabId=单标签 / batchIds=批量 / 双 null=关窗口 */
const closeConfirm = ref<{ visible: boolean; tabId: string | null; batchIds: string[] | null }>({
  visible: false,
  tabId: null,
  batchIds: null,
});
const closeBatchDirtyCount = computed(
  () => (closeConfirm.value.batchIds ?? []).filter((id) => tabs.tabs.find((t) => t.id === id)?.isDirty).length,
);

// ---------- 内容同步 ----------
function onContentChange(v: string) {
  const tab = tabs.activeTab;
  if (!tab) return;
  const wasDirty = tab.isDirty;
  tabs.markDirty(tab.id, v);
  /* 只有「用户这次确实改了正文」才喂码猫：换文档/程序化同步后内容与基线一致，
     不会变脏，也就不该触发「开始写作」或专注表情 */
  if ((wasDirty || tab.isDirty) && v !== tab.savedContent) pet.notifyInput();
}

/** wangEditor 内容写回门控：引擎常驻（v-show），隐藏期间它承载的是上一份 mh 文档，
 *  此时冒出来的 change 不能写进当前激活标签（多半是 md/code）的内容里 */
function onMhContentChange(v: string) {
  if (!isMhTab.value) return;
  onContentChange(v);
}

/** md / 代码引擎同样常驻，门控口径与上面一致：只认「当前激活标签确实归我管」。
 *  隐藏期事件主要来自切档时的内容替换（引擎把新 doc 当成 change 上报），
 *  不拦住就会把 A 文档的正文写进 B 标签，或把只读预览标签写成脏标签。 */
function onMdContentChange(v: string) {
  if (!isMdTab.value) return;
  onContentChange(v);
}
function onCodeContentChange(v: string) {
  if (!usesCodeEngine.value) return;
  onContentChange(v);
}

/** Ctrl+Shift+F：美化当前文档。Markdown 走规则式美化，SVG 源码走 markup 格式化
 *  （标脏走统一写回链路，大纲/字数自动同步） */
function beautifyActive() {
  const tab = tabs.activeTab;
  if (!tab) {
    editor.showToast(t('workbench.toast.noDoc'), 'error');
    return;
  }
  if (tabs.activeIsPreview) {
    editor.showToast(t('workbench.toast.previewReadonlyBeautify'), 'info');
    return;
  }
  // 锁定阅读（坑 2 裁决）：美化会整篇改写文档，与一切编辑同罪拦截
  if (tab.readLocked) {
    editor.showToast(t('workbench.toast.readLocked'), 'info');
    return;
  }
  // SVG 源码走 markup 的保守格式化（重缩进 + 文本叶子收成一行；混合内容、
  // 未闭合标签整段原样，绝不替源码补结束标签）。
  // ★ 不给 .html：真实网页几乎全是「文本与子元素并存」的混合内容，保守规则
  //   改不动一个字节，用户点了只会收到「已是规范格式」，不如不给这个入口。
  if (tab.kind === 'svg') {
    const formatted = formatXml(tab.content);
    if (!formatted || formatted === tab.content) {
      editor.showToast(t('workbench.toast.alreadyFormatted'), 'info');
      return;
    }
    onContentChange(formatted);
    editor.showToast(t('workbench.toast.markupFormatted'), 'success');
    return;
  }
  // 其余代码文件与富文本不走 Markdown 规则美化，避免规则式改写破坏内容结构
  if (usesCodeEngine.value || isMhTab.value) {
    editor.showToast(t('workbench.toast.codeNoBeautify'), 'info');
    return;
  }
  const formatted = formatMarkdown(tab.content);
  if (formatted === tab.content) {
    editor.showToast(t('workbench.toast.alreadyFormatted'), 'info');
    return;
  }
  onContentChange(formatted);
  syncOutline(formatted);
  editor.showToast(t('workbench.toast.beautified'), 'success');
}

const syncOutline = debounce((v: string) => editor.syncFromContent(v), 120);
watch(
  () => tabs.activeTab?.content ?? '',
  (v) => {
    // 富文本（.mh）：大纲/字数走 HTML 口径（syncFromHtml），不走 Markdown 行解析
    if (tabs.activeTab?.kind === 'mh') editor.syncFromHtml(v);
    else syncOutline(v);
  },
  { immediate: true },
);

/** 大纲上报（仅 md 引擎绑定）：常驻后隐藏引擎也会因内容替换重发，非当前标签的一律丢弃 */
function onOutline(items: OutlineItem[]) {
  if (!isMdTab.value) return;
  editor.outline = items;
}

/** .mh 引擎的大纲上报（HTML 标题序）。三引擎常驻后切档不会重发，
 *  故下方还有一条按 activeId 的补发——两者都只认「当前标签是自己的引擎」 */
function onMhOutline(items: OutlineItem[]) {
  if (!isMhTab.value) return;
  editor.outline = items;
}
// 从 md 标签切回 .mh 标签时引擎不会重发大纲（created/change 才发），面板与全屏浮标
// 会留着上一篇 md 的目录：按当前 HTML 直接补算一次（index 口径与 extractHtmlOutline 同源，
// .mh 的跳转走 headingIndex，见 WangEditorEngine.scrollToLine）
watch(
  () => tabs.activeId,
  () => {
    // 标题折叠（功能组2-8）：collapsedHeadings 记的是行号口径，切标签即对不上新文档——
    // 切走就清空（内存级状态，不持久化；关标签/回到无标签同样走这里）
    editor.expandAllHeadings();
    if (!isMhTab.value) return;
    const html = wangEngineRef.value?.getDisplayHtml?.();
    if (html) editor.outline = extractHtmlOutline(html);
  },
);

/** 预览 HTML 上报（Word 导出真相源）：同上，只认当前 md 标签 */
function onMdHtmlChanged(html: string) {
  if (!isMdTab.value) return;
  editor.previewHtml = html;
}

/** 引擎内 Ctrl+S：隐藏实例理论上收不到按键，门控只是把「谁都能触发保存」这条路堵死 */
function onMdSave() {
  if (isMdTab.value) void saveActive();
}
function onCodeSave() {
  if (usesCodeEngine.value) void saveActive();
}
function onMhSave() {
  if (isMhTab.value) void saveActive();
}

/** 引擎光标上报（md / code 引擎共用）：写状态栏行列。
 *  ★ 参数显式标注：MdEditorV3Engine 的 emits 类型字面量成员增多后，
 *    vue-tsc 对该组件模板绑定丢失上下文推断（解构参数变隐式 any），此处自带类型即不受影响 */
function onEngineCursor({ line, col }: { line: number; col: number }) {
  editor.setCursor(line, col);
}

/** 常驻后按「谁发的」各自门控：隐藏引擎在切档时也会重发一次光标（内容替换归零），
 *  不拦住状态栏行列会被别的文档的值盖掉 */
function onMdCursor(pos: { line: number; col: number }) {
  if (isMdTab.value) onEngineCursor(pos);
}
function onCodeCursor(pos: { line: number; col: number }) {
  if (usesCodeEngine.value) onEngineCursor(pos);
}

// ---------- 打开 / 新建 ----------
/** 用户主动打开/切换/新建工作区：成功后展开侧栏。启动恢复不走这里（保持默认收起） */
async function openWorkspaceAt(dir: string) {
  await ws.openWorkspace(dir);
  sidebarVisible.value = true;
}

/** 应用内文件夹选择（打开工作区）：初始落点沿用当前/上次工作区；
 *  取不到时由后端退回文档 → 主目录。 */
const folderPicker = ref<{ visible: boolean; initial: string }>({
  visible: false,
  initial: '',
});

function pickerStartDir(): string {
  return ws.root || settings.settings.lastWorkspace || '';
}

function openWorkspace() {
  folderPicker.value = { visible: true, initial: pickerStartDir() };
}

async function onFolderPicked(dir: string) {
  folderPicker.value.visible = false;
  try {
    await openWorkspaceAt(dir);
  } catch (err) {
    editor.showToast(err instanceof Error ? err.message : String(err), 'error');
  }
}

/** 新建工作区：名称与存放位置在同一个选择器界面里填写，
 *  默认位置沿用当前/上次工作区所在目录 */
const wsCreate = ref<{ visible: boolean; parent: string; busy: boolean }>({
  visible: false, parent: '', busy: false,
});

/** 取父目录；盘符根（C:\）原样返回，取不到返回空串 */
function parentDirOf(p: string): string {
  const s = p.replace(/[\\/]+$/, '');
  const i = Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/'));
  if (i < 0) return '';
  if (i === 2 && s[1] === ':') return s.slice(0, 3);
  return s.slice(0, i);
}

async function createWorkspace() {
  let parent = parentDirOf(ws.root || settings.settings.lastWorkspace || '');
  if (!parent) {
    try {
      parent = (await getDefaultWorkspaceParent()) ?? '';
    } catch {
      parent = '';
    }
  }
  wsCreate.value = { visible: true, parent, busy: false };
}

async function doCreateWorkspace(parent: string, name: string) {
  wsCreate.value.busy = true;
  let path: string;
  try {
    path = await createWorkspaceDir(parent, name);
  } catch (err) {
    // 重名/非法名/无权限：留在弹窗里改名字或换位置重试
    wsCreate.value.busy = false;
    editor.showToast(
      t('workbench.toast.wsCreateFailed', { msg: err instanceof Error ? err.message : String(err) }),
      'error',
    );
    return;
  }
  wsCreate.value = { visible: false, parent: '', busy: false };
  try {
    await openWorkspaceAt(path);
    editor.showToast(t('workbench.toast.wsCreated', { name }), 'success');
  } catch (err) {
    editor.showToast(err instanceof Error ? err.message : String(err), 'error');
  }
}

/** 工作区切换（树根目录名菜单）：有脏标签先确认，避免静默丢失未保存内容 */
const wsSwitch = ref<{ visible: boolean; dir: string }>({ visible: false, dir: '' });

async function switchWorkspace(dir: string) {
  if (dir === ws.root) return;
  if (tabs.dirtyCount > 0) {
    wsSwitch.value = { visible: true, dir };
    return;
  }
  await doSwitchWorkspace(dir);
}

async function doSwitchWorkspace(dir: string) {
  try {
    tabs.closeAll(); // 切换前已经确认过：老工作区的标签全部关闭
    await openWorkspaceAt(dir);
    editor.showToast(t('workbench.toast.wsSwitched', { name: baseName(dir) }), 'success');
  } catch (err) {
    editor.showToast(err instanceof Error ? err.message : String(err), 'error');
  }
}

function onWsSwitchConfirm() {
  const dir = wsSwitch.value.dir;
  wsSwitch.value = { visible: false, dir: '' };
  void doSwitchWorkspace(dir);
}

/** 全部移除（含当前工作区）：确认后关全部标签、清列表、回欢迎页 */
const wsRemoveAll = ref(false);

function removeAllWorkspaces() {
  wsRemoveAll.value = true;
}

function onWsRemoveAllConfirm() {
  wsRemoveAll.value = false;
  tabs.closeAll(); // 确认对话框已提示放弃未保存内容
  ws.closeWorkspace();
  editor.showToast(t('workbench.toast.wsRemovedAll'), 'success');
}

const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

/**
 * 标记类文本标签（html / svg）：三模式管线——
 * edit=代码引擎源码，split=源码+Frame 渲染，read=Frame 渲染（编辑器隐藏不卸载）。
 */
const isMarkupTab = computed(() => {
  const k = tabs.activeTab?.kind;
  return k === 'html' || k === 'svg';
});
/** 当前是 SVG 源码标签：格式化（markup 保守美化）只给它，.html 不给 */
const isSvgTab = computed(() => tabs.activeTab?.kind === 'svg');
/** 激活标签是否可导出 HTML / Word：md 有预览 HTML 来源，mh 磁盘态即 HTML（D8 起放开） */
const canExportHtml = computed(() => {
  const k = tabs.activeTab?.kind;
  return k === 'md' || k === 'mh';
});
/** 激活标签是否可打印 PDF：md 走内核 ExportPDF，mh 富文本引擎自带导出；代码/标记/预览类无打印宿主 */
const canPrintPdf = computed(() => {
  const k = tabs.activeTab?.kind;
  return k === 'md' || k === 'mh';
});

/** 代码类标签：只支持编辑态（无分栏/阅读），由 CodeEditorEngine 接管 */
const isCodeTab = computed(() => tabs.activeTab?.kind === 'code');
/** 纯文本标签（txt/log/csv/tsv）：同样由代码引擎接管，但它不是「代码」——
 *  右键菜单与复制提示改用「文本」口径（html/svg 等标记语言仍算代码） */
const isPlainTextTab = computed(() => {
  const tab = tabs.activeTab;
  if (!tab || tab.kind !== 'code') return false;
  return fileKind((tab.path ?? tab.title).split(/[\\/]/).pop() ?? '') === 'text';
});
/** 富文本标签（.mh）：由 WangEditorEngine 接管，三模式全支持 */
const isMhTab = computed(() => tabs.activeTab?.kind === 'mh');
/** Markdown 标签：由 md-editor-v3 引擎接管（与代码/富文本引擎并列常驻，见下方挂载注释） */
const isMdTab = computed(() => tabs.activeTab?.kind === 'md');
/** 打字机模式可用标签：仅 CM 系内核（md 编辑窗格 / code 引擎）。
 *  .mh（wangEditor，无 CM 视口）与只读预览标签不消费该设置——顶栏快捷开关
 *  置灰的对齐口径与 EditorCtxMenu 专注模式项一致 */
const typewritable = computed(() => !tabs.activeIsPreview && (isMdTab.value || isCodeTab.value));
/** 锁定阅读入口可用（坑 2 裁决）：非预览标签皆可锁/解锁（预览类本来只读，锁无意义） */
const readLockable = computed(() => !!tabs.activeTab && !tabs.activeIsPreview);
/** 锁定时能切到 read 视图的标签：md/mh 三模式、html/svg 标记类有 Frame 渲染（isMarkupTab 同口径）。
 *  code/text 无 read 档——锁定后保持 edit 形态，由 CM6 扩展（editable+事务过滤）兜底只读 */
const readLockReadCapable = computed(() => {
  const k = tabs.activeTab?.kind;
  return k === 'md' || k === 'mh' || k === 'html' || k === 'svg';
});
/** 按激活标签种类路由到的引擎句柄（code/md/wang 三引擎并存时的统一出口）。
 *  ★ 预览类（docx/xlsx/image/pdf）必须显式返回 null：三引擎改为常驻后，
 *  隐藏的实例仍挂在 ref 上，路由错对象会让 Ctrl+F / 大纲跳转落到看不见的编辑器里
 *  （常驻前 v-if 保证预览态三个 ref 全为 null，这是那层保护消失后补的等价判断） */
const engineRef = computed<EngineHandle | null>(() => {
  if (!tabs.activeTab || tabs.activeIsPreview) return null;
  if (isMhTab.value) return wangEngineRef.value;
  if (usesCodeEngine.value) return codeEngineRef.value;
  return mdEngineRef.value;
});
/** ---- 三引擎常驻（2026-10-17）----
 * 每个引擎「首次被用到才挂，挂了就不再销毁」，可见性走 v-show。
 * 动机：原先 md 引擎是 v-if，md ↔ .mh ↔ 代码 每切一次都销毁重建整个内核
 * （md-editor 连撤销栈、滚动位置、已渲染的 mermaid/katex 一起丢），
 * wangEditor 的 createEditor 更是数百毫秒级——.mh 切换卡顿修完只剩这一半。
 * 常驻后必须同时守住三条，否则会立刻出问题：
 *  1) 隐藏期间不吃外部值（下面的 frozen props）——否则切回来被判定为「外部变更」整篇重建；
 *  2) 隐藏期间冒出来的事件一律丢弃（onMdContentChange / onCodeContentChange 等门控）；
 *  3) 隐藏会把 DOM 滚动位置清 0，位置改由 tabScroll 按标签存、切回时逐帧写回。 */
const mdEverMounted = ref(false);
const codeEverMounted = ref(false);
const wangEverMounted = ref(false);
watch(
  () => tabs.activeTab?.kind,
  (k) => {
    if (!k || tabs.activeIsPreview) return;
    if (k === 'md') mdEverMounted.value = true;
    else if (k === 'mh') wangEverMounted.value = true;
    else codeEverMounted.value = true; // code / html / svg / 旧快照 'text'
  },
  { immediate: true },
);
/** 编辑区由 CodeMirror 代码引擎接管的标签：code 恒编辑；html/svg 三模式中的源码侧；
 *  'text' 为旧会话快照兼容（新打开不再产生，txt/log/csv 等已归 'code'）——
 *  即除 Markdown/富文本外的一切文本都走代码引擎，杜绝 txt 被当 Markdown 渲染。
 *  ★ 预览类显式排除：常驻后它们没有 v-if 帮忙挡了，留着会让事件门控放脏数据进只读标签 */
const usesCodeEngine = computed(() => {
  const k = tabs.activeTab?.kind;
  return !!k && !tabs.activeIsPreview && k !== 'md' && k !== 'mh';
});
/** 交给常驻 md 引擎的内容：只在「激活的是 Markdown 标签」时更新（口径同 mhEditorHtml）。
 *  mode / docPath 同理冻结——隐藏期间跟着别的标签改视图模式会白白触发一次内核重排，
 *  而 docPath 一变动还牵动图片目录全局量。主题、字号、行号、专注模式等应用级设置不冻，
 *  它们只是 class/Compartment 切换，代价可忽略且切回时状态天然正确。 */
const mdEditorContent = ref('');
const mdEditorMode = ref<EditorMode>('edit');
const mdEditorDocPath = ref<string | null>(null);
watch(
  () => (isMdTab.value ? tabs.activeTab?.content ?? null : null),
  (v) => {
    if (v != null) mdEditorContent.value = v;
  },
  { immediate: true },
);
watch(
  () => (isMdTab.value ? editor.mode : null),
  (m) => {
    if (m) mdEditorMode.value = m;
  },
  { immediate: true },
);
watch(
  () => (isMdTab.value ? activeDocPath.value : null),
  (p) => {
    if (p !== null) mdEditorDocPath.value = p;
  },
  { immediate: true },
);
/** 交给常驻代码引擎的内容与文件名：同上，只在代码/标记类标签激活时更新
 *  （文件名决定语言包热切，冻结后切到 md 标签不会把语言洗成 null） */
const codeEditorContent = ref('');
const codeEditorPath = ref<string | null>(null);
watch(
  () => (usesCodeEngine.value ? tabs.activeTab?.content ?? null : null),
  (v) => {
    if (v != null) codeEditorContent.value = v;
  },
  { immediate: true },
);
watch(
  () => (usesCodeEngine.value ? tabs.activeTab?.path ?? tabs.activeTab?.draftPath ?? tabs.activeTab?.title ?? null : null),
  (p) => {
    if (p !== null) codeEditorPath.value = p;
  },
  { immediate: true },
);
/** 交给常驻 wangEditor 的内容：只在「激活的是 mh 标签」时更新。
 *  旧写法在非 mh 标签时喂空串，切回 mh 就被引擎判定为外部变更而整篇 setHtml 重建 Slate；
 *  方案骨架（八章节 + 多个预填表格）下这是数百毫秒起的主线程阻塞，表现为切不动也关不掉。
 *  保持原值后：md ↔ mh 往返不再 setHtml，只有换到另一份 mh 文档才必需重建。 */
const mhEditorHtml = ref('');
watch(
  () => (isMhTab.value ? tabs.activeTab?.content ?? null : null),
  (content) => {
    if (content != null) mhEditorHtml.value = content;
  },
  { immediate: true },
);
// 激活代码标签时全局视图强制编辑态（不写回设置偏好；切回 md 标签用户可再切回）
watch(isCodeTab, (isCode) => {
  if (isCode && editor.mode !== 'edit') editor.setMode('edit');
});
/** 标签切换 → 恢复该标签自己的视图模式（各标签模式态相互独立：
 *  md 的阅读态不会带进 mh，反之亦然）。直接改 editor store，
 *  不走 Workbench.setMode（避免把标签级模式写进全局视图偏好） */
watch(
  () => tabs.activeId,
  () => {
    const tab = tabs.activeTab;
    if (!tab || tabs.activeIsPreview || isCodeTab.value) return;
    const m = tab.mode;
    // 含 split：代码标签（强制 edit）切回 split 存储模式的 md 标签时不恢复（P2-27）
    if (m && editor.mode !== m) {
      editor.setMode(m);
    }
  },
);
/** 激活标签的锁定态 → editor store 镜像（坑 2 裁决）：真源是 DocumentTab.readLocked，
 *  StatusBar 等组件不依赖 tabs 也能读到；activeTab 变化（切标签）会让表达式重求值 */
watch(
  () => tabs.activeTab?.readLocked ?? false,
  (v) => {
    editor.readLocked = v;
  },
  { immediate: true },
);
/** ---- 按标签保存/恢复滚动位置（常驻的配套件，2026-10-17）----
 * 元素被 display:none 时浏览器会丢掉它的滚动位置，切回来读到 0；三引擎改常驻后
 * 不再销毁实例，但显隐仍然是 display:none，所以位置必须由上层按标签存。
 * 顺带把「同类文档互切」也管上了：以前 md A→md B 复用同一实例、scrollTop 原样留着，
 * B 就开在 A 的高度上；现在各回各位。
 * capture 走 flush:'pre'（DOM 变更前），此时上一个引擎还在屏幕上，读到的是真值。 */
const tabScroll = new Map<string, number>();
function engineOfTab(tab: { kind: string } | undefined): EngineHandle | null {
  if (!tab) return null;
  if (tab.kind === 'docx' || tab.kind === 'xlsx' || tab.kind === 'image' || tab.kind === 'pdf') return null;
  if (tab.kind === 'md') return mdEngineRef.value;
  if (tab.kind === 'mh') return wangEngineRef.value;
  return codeEngineRef.value;
}
// 阅读位置记忆（功能组3-13，坑13）：编排全在 useReadingPosition（滚动停顿防抖、
// 首次激活恢复、引擎就绪重试、启动整表载入），本层只注入依赖 + watcher/onSpyScroll 接线
const readingPos = useReadingPosition({
  engineOf: engineOfTab,
  activeEngine: () => engineRef.value,
  isEnabled: () => settings.settings.rememberReadingPos,
});
watch(
  () => tabs.activeId,
  (id, oldId) => {
    const oldTab = oldId ? tabs.tabs.find((t) => t.id === oldId) : undefined;
    if (oldId) {
      const top = engineOfTab(oldTab)?.captureScroll?.() ?? 0;
      if (top) tabScroll.set(oldId, top);
      else tabScroll.delete(oldId); // 停在文档头：删存档，切回来本就从顶部开始
    }
    // 阅读位置：切走即落袋（内部先撤未决的滚动停顿采集，防把新标签的行程记到旧文档头上）
    readingPos.onTabSwitchAway(oldTab);
    // 关掉的标签不留档（Map 只随标签数增长）
    for (const key of [...tabScroll.keys()]) {
      if (!tabs.tabs.some((t) => t.id === key)) tabScroll.delete(key);
    }
    const target = id ? tabScroll.get(id) ?? 0 : 0;
    if (target) engineOfTab(tabs.activeTab)?.restoreScroll?.(target);
    // 跨会话阅读位置恢复：每标签每运行只一次，且让位于上面的会话内像素档
    readingPos.onTabActivated(id, !!target);
  },
);

/** 标记文档所在目录（相对资源经 asset:// base 解析） */
const markupDocDir = computed(() => {
  const p = tabs.activeTab?.path;
  return p ? p.replace(/[\\/][^\\/]*$/, '') : null;
});
/** 大纲面板可见性：预览类与标记类/代码类标签没有 Markdown 大纲概念 */
const showOutline = computed(
  () =>
    !!tabs.activeTab &&
    !tabs.activeIsPreview &&
    tabs.activeTab.kind !== 'html' &&
    tabs.activeTab.kind !== 'svg' &&
    tabs.activeTab.kind !== 'code' &&
    editor.mode !== 'edit',
);

/**
 * 打开类型三分流：'text' 文本类（md/txt/代码/HTML…）由编辑器接管；
 * 'handled' = 已在应用内处理（docx/xlsx/图片/PDF 开预览标签，或已交系统默认程序）；
 * 'rejected' = openSystem=false 且应用内开不了，调用方据此提示/忽略——
 * 目录树单击与拖入因此不会误启外部程序，双击或选择器显式选择才会。
 * 两个判定都在 Rust 侧：probe_text_file（扩展名+嗅探）、probe_preview_kind（预览种类），
 * 前端不猜测扩展名。
 */
async function routeByType(path: string, openSystem = true): Promise<'text' | 'handled' | 'rejected'> {
  try {
    if (await probeTextFile(path)) return 'text';
    const kind = await probePreviewKind(path).catch(() => null);
    // 命中即预览：与 Rust 侧 preview_kind「非 null 即可预览」语义严格一致，
    // 新增预览种类只改 Rust 名单，前端不再补白名单（方案 §5.4 修订）
    if (kind) {
      tabs.openPreviewByPath(path, kind);
      ws.expandTo(path);
      ws.select(path);
      rememberRecent(path);
      // 预览组件经 asset:// 自取文件字节：补授权该文档目录
      const dir = path.replace(/[\\/][^\\/]*$/, '');
      if (dir) void allowAssetDir(dir).catch(() => undefined);
      return 'handled';
    }
    // 非文本非预览 = 交系统默认程序。openSystem=false 时跳过（树内单击不误开外部程序，双击才开）
    if (!openSystem) return 'rejected';
    await openInSystem(path);
    editor.showToast(t('workbench.toast.openedBySystem', { name: baseName(path) }), 'info');
    return 'handled';
  } catch (err) {
    editor.showToast(err instanceof Error ? err.message : String(err), 'error');
    return 'handled';
  }
}

/** `skipTypeCheck`：调用方已做过分流时跳过重复探测。
 *  返回落位的标签（分流未通过/读盘失败返回 null），启动链路据此把激活权留给它 */
async function openFilePath(
  path: string,
  modeOverride?: EditorMode,
  skipTypeCheck = false,
): Promise<DocumentTab | null> {
  if (!skipTypeCheck && (await routeByType(path)) !== 'text') return null;
  try {
    // 打开默认模式：调用方未指定时，源码类（html/svg/代码）进编辑态，其余用用户偏好视图
    const mode = modeOverride ?? (opensInEdit(path) ? 'edit' : settings.settings.editorMode);
    const tab = await tabs.openByPath(path, mode);
    ws.expandTo(path);
    ws.select(path);
    rememberRecent(path);
    // 单文件打开（未开工作区）或跨工作区文件：补授权该文档目录，预览图片才能走 asset://
    const dir = path.replace(/[\\/][^\\/]*$/, '');
    if (dir) void allowAssetDir(dir).catch(() => undefined);
    return tab;
  } catch (err) {
    editor.showToast(err instanceof Error ? err.message : String(err), 'error');
    return null;
  }
}

/** 打开链路的模式预置守卫（坑 2 裁决）：openByPath 按 path 去重，命中已开标签只设
 *  activeId 不动其 mode；若命中的是锁定阅读的标签，这里的 setMode 直写就是绕锁旁路
 *  （目标已是激活标签时后续恢复 watch 也不会触发）。命中锁定标签则不预置，
 *  让「切标签恢复 watch」把视图落回锁定标签存储的 read 模式 */
function presetModeForOpen(mode: EditorMode, path: string) {
  if (tabs.tabs.some((tb) => tb.path === path && tb.readLocked)) return;
  editor.setMode(mode);
}

/** 新建文件直达编辑：全局视图切到编辑态（不改动用户的默认视图偏好） */
async function openFileInEditMode(path: string) {
  presetModeForOpen('edit', path);
  await openFilePath(path, 'edit');
}

/** 源码类文件（html/svg + 代码扩展名）与富文本（.mh）：打开即进编辑态（渲染由分栏/阅读承担） */
const opensInEdit = (p: string): boolean => /\.(html?|svg|mh)$/i.test(p) || isCodeExt(p);

/** 左侧目录单击打开：Markdown/TXT 默认阅读模式；html/svg/代码类默认编辑模式；
 *  docx/xlsx/图片开预览标签；其余（系统默认程序类）单击不动作——双击才开（防误触外部程序） */
async function openFileFromTree(path: string) {
  if ((await routeByType(path, false)) !== 'text') return;
  const mode: EditorMode = opensInEdit(path) ? 'edit' : 'read';
  presetModeForOpen(mode, path);
  await openFilePath(path, mode, true);
}

/** 树内双击：系统默认程序类在此打开；文本/预览类已被单击打开，重复调用按路径去重无害 */
async function openFileFromTreeDbl(path: string) {
  if ((await routeByType(path)) !== 'text') return;
  const mode: EditorMode = opensInEdit(path) ? 'edit' : 'read';
  presetModeForOpen(mode, path);
  await openFilePath(path, mode, true);
}

/** 打开文件：应用内选择器。初始落点 = 当前文档目录，否则当前/上次工作区。
 *  选中文件夹即授权（替代系统对话框的授权点），后续探测、读取、预览才能通过白名单。 */
async function openFileByDialog() {
  try {
    const from = activeDocPath.value ? parentDirOf(activeDocPath.value) : pickerStartDir();
    const p = await filePicker.open({
      mode: 'file',
      title: t('workbench.folderPicker.openFileTitle'),
      initialPath: from,
    });
    if (!p) return;
    await allowAssetDir(parentDirOf(p));
    await openFilePath(p);
  } catch (err) {
    editor.showToast(err instanceof Error ? err.message : String(err), 'error');
  }
}

/** 另存为 / 导出共用的保存目标选择：取消返回 null */
function pickSaveTarget(
  title: string,
  defaultName: string,
  ext: string,
  initialDir = '',
): Promise<string | null> {
  return filePicker.open({
    mode: 'save',
    title,
    initialPath: initialDir || pickerStartDir(),
    defaultName,
    ext,
  });
}

/** 按源文档名推导导出默认文件名（stem + 扩展名） */
function exportTargetName(docPath: string, ext: string): string {
  const stem = (docPath.split(/[\\/]/).pop() ?? docPath).replace(/\.[^.]*$/, '');
  return `${stem || 'export'}.${ext}`;
}

function exportStartDir(): string {
  return tabs.activeTab?.path ? parentDirOf(tabs.activeTab.path) : pickerStartDir();
}

// ---------- 预览区文档互链（[PRD](docs/PRD.md)） ----------
/** 以 baseDir 为基准合并相对段（. / .. / 混合斜杠），产出 Windows 绝对路径 */
function resolveJoin(baseDir: string, rel: string): string {
  const parts = baseDir.replace(/[\\/]+$/, '').split(/[\\/]/);
  for (const seg of rel.split(/[\\/]+/)) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  // 分隔符跟着 baseDir 的形态走：写死 `\` 在 mac/Linux 上拼出的绝对路径不存在，
  // 预览区文档互链（[PRD](docs/PRD.md)）会直接「文件不存在」
  return parts.join(isWinStylePath(baseDir) ? '\\' : '/');
}

/** 预览区文件路径链接：按当前文档目录解析成绝对路径，走统一打开分流。
 *  存在性先经 get_file_meta 校验（顺带过权限闸门），避免不存在的路径被
 *  routeByType 误交系统默认程序。锚点/查询串仅剥除（跨文档锚点定位不做）。 */
async function onOpenDoc(href: string) {
  const tab = tabs.activeTab;
  const docPath = tab?.path ?? tab?.draftPath;
  const baseDir = docPath ? docPath.replace(/[\\/][^\\/]*$/, '') : null;
  let raw = href.split('#')[0].split('?')[0];
  try {
    raw = decodeURIComponent(raw);
  } catch {
    /* 含裸 % 等非法编码时保留原样 */
  }
  if (!raw) return;
  const absolute = /^[a-zA-Z]:[\\/]/.test(raw) || raw.startsWith('\\\\') || raw.startsWith('/');
  if (!absolute && !baseDir) {
    editor.showToast(t('workbench.toast.docLinkNoBase'), 'error');
    return;
  }
  const abs = absolute ? raw : resolveJoin(baseDir!, raw);
  try {
    // 用户主动点击文件链接时授权目标目录；会话重启后仍可打开跨目录链接。
    await allowAssetDir(parentDirOf(abs));
    await getFileMeta(abs);
  } catch {
    editor.showToast(t('workbench.toast.docLinkMiss', { path: abs }), 'error');
    return;
  }
  await openFilePath(abs);
}

function rememberRecent(path: string) {
  const rest = settings.settings.recentFiles.filter((r) => r.path !== path);
  void settings.update({
    recentFiles: [{ path, openedAtMs: Date.now() }, ...rest].slice(0, 20),
  });
}

function newFromTemplate(tpl: MdTemplate) {
  // 编辑内核=富文本：新建 .mh（wangEditor），带出模板 HTML 骨架（contentHtml，双形态见 markdownTemplate.ts）；
  // 空白文档无 HTML 骨架，维持空白起步。其他模板 Markdown 骨架不适用，走 contentHtml。
  if (settings.settings.editorEngine === 'wangeditor') {
    const html = tpl.contentHtml ?? '';
    tabs.newUntitled('', 'edit', 'mh', html);
    editor.setMode('edit');
    editor.showToast(
      html ? t('workbench.toast.createdFromTpl', { name: tpl.name }) : t('engine.createdMh'),
      'success',
    );
    return;
  }
  // 空白文档默认直接进编辑模式；其他模板沿用偏好里的默认视图
  const mode = tpl.id === 'blank' ? 'edit' : settings.settings.editorMode;
  tabs.newUntitled(tpl.content, mode);
  editor.setMode(mode);
  editor.showToast(t('workbench.toast.createdFromTpl', { name: tpl.name }), 'success');
}

/** 书桌「继续写作」与整张纸卡：无论用户的默认视图是什么，落位一律编辑态。
 *  openByPath 命中已开标签时不改它自己的 mode，且切标签的 watcher 会拿 tab.mode 回写全局视图，
 *  所以必须把 tab.mode 也一起改成 edit，否则会被旧标签的阅读态盖掉。 */
async function onWelcomeContinue(path: string) {
  const tab = await openFilePath(path, 'edit');
  if (!tab) return; // 预览类/系统程序类已在 routeByType 分流，没有编辑态
  if (tab.readLocked) return; // 锁定阅读的标签尊重锁（坑 2）：下方两行直写会把锁顶掉
  tab.mode = 'edit';
  editor.setMode('edit');
}

/** 欢迎页「预览」：与「继续写作」对称，强制阅读态（理由同上：改了全局视图还不够，标签本体的模式也要落） */
async function onWelcomePreview(path: string) {
  const tab = await openFilePath(path, 'read');
  if (!tab) return;
  tab.mode = 'read';
  editor.setMode('read');
}

/** 书桌左栏目录树：单击/双击/新建后打开都与全局侧栏同一套动作（不是「最近打开」那条链路）。
 *  同时把全局侧栏接上——用户正在用树，进入编辑器后树不该凭空消失 */
async function openFileFromDeskTree(path: string) {
  sidebarVisible.value = true;
  await openFileFromTree(path);
}
async function openFileFromDeskTreeDbl(path: string) {
  sidebarVisible.value = true;
  await openFileFromTreeDbl(path);
}
async function openFileFromDeskTreeEdit(path: string) {
  sidebarVisible.value = true;
  await openFileInEditMode(path);
}

/** 文件菜单 md/mh 档：与 txt 同口径的直达新建（空文档），内核已由 Toolbar 同步给后续 Ctrl+N */
function newKernelFile(kind: 'md' | 'mh') {
  tabs.newUntitled('', 'edit', kind);
  editor.setMode('edit');
}

/** 文件菜单 txt 档：代码文件要先有后缀才能选语言，未命名阶段先落成 .txt 纯文本，
 *  保存时走「另存为」按新后缀切语言与标签类型 */
function newCodeFile() {
  tabs.newUntitled('', 'edit', 'code');
  editor.setMode('edit');
}

/** 欢迎页（书桌版）的新建磁贴：与文件菜单同一链路，不另开一套建文档逻辑 */
function onWelcomeNewKernel(kind: 'md' | 'mh' | 'code') {
  if (kind === 'code') newCodeFile();
  else newKernelFile(kind);
}

/** 保存失败文案：编码类错误要露出后端的具体原因（哪个编码表示不了哪些字符），
 *  其余走 call() 已本地化的 message（rawMessage 是 Rust 原文，不宜直接给用户看） */
function saveErrorText(err: unknown): string {
  if (err instanceof IpcError && err.code === 'ENCODING_ERROR' && err.rawMessage) {
    return err.rawMessage.replace(/^encoding error:\s*/i, '');
  }
  return err instanceof Error ? err.message : String(err);
}

/** 码猫的失败口径：编码错误要换成「另存 UTF-8」的台词，其余只说没写进去 */
function saveErrKind(err: unknown): 'encoding' | 'other' {
  return err instanceof IpcError && err.code === 'ENCODING_ERROR' ? 'encoding' : 'other';
}

// ---------- 保存流水线 ----------
async function saveActive(): Promise<boolean> {
  const tab = tabs.activeTab;
  if (!tab) return false;
  return saveTab(tab);
}

async function saveTab(tab: DocumentTab): Promise<boolean> {
  // 预览标签（docx/xlsx/图片）没有文本内容，写入会毁掉原文件——硬性拦截
  if (isPreviewKind(tab.kind)) {
    editor.showToast(t('workbench.toast.previewReadonlySave'), 'info');
    return false;
  }
  if (!tab.path) {
    return (await saveTabAs(tab)) !== null && !tab.isDirty;
  }
  editor.saving = true;
  try {
    // 按标签记录的原编码回写：GBK / UTF-16 文档同样能就地保存，
    // 只有「目标编码表示不了正文」（如 GBK 里写 emoji）才由后端拒绝并说明原因
    await queueDocumentSave(tab.id, async () => {
      const path = tab.path;
      if (!path) throw new Error(t('workbench.toast.savePathMissing'));
      const content = tab.content;
      await writeFileAtomic(path, content, tab.hadBom, tab.encoding, tab.hadDecodeErrors);
      tabs.markSaved(tab.id, content);
      void retainVersion(tab.id, path, content, true);
    });
    pet.notifySaved(false);
    editor.showToast(t('workbench.toast.saved', { name: baseName(tab.path!) }), 'success');
    return !tab.isDirty;
  } catch (err) {
    pet.notifySaveError(saveErrKind(err));
    editor.showToast(t('workbench.toast.saveFailed', { msg: saveErrorText(err) }), 'error');
    return false;
  } finally {
    editor.saving = false;
  }
}

/** 另存为的默认扩展名：跟着标签的真实类型走（三引擎之后不再一律落 .md）。
 *  标题尾缀优先，无尾缀（新建文档 / Makefile 这类）按引擎归类。 */
function defaultSaveExt(title: string, kind: TabKind): string {
  const m = /\.([a-z0-9]{1,8})$/i.exec(title);
  if (m) return m[1].toLowerCase();
  if (kind === 'mh') return 'mh';
  return kind === 'md' ? 'md' : 'txt';
}

/** 路径是否落在当前工作区内（决定「写完盘要不要回读目录树」）。
 *  分隔符归一与前缀边界（D:\work 不能匹配 D:\workshop）由 utils/pathJoin 统一处理 */
function isInWorkspace(path: string): boolean {
  return isPathInside(ws.root ?? '', path);
}

async function saveActiveAs(): Promise<string | null> {
  const tab = tabs.activeTab;
  if (!tab) return null;
  return saveTabAs(tab);
}

async function saveTabAs(tab: DocumentTab): Promise<string | null> {
  try {
    const ext = defaultSaveExt(tab.title, tab.kind);
    const p = await pickSaveTarget(
      t('toolbar.saveAs'),
      tab.title,
      ext,
      tab.path ? parentDirOf(tab.path) : '',
    );
    if (!p) return null;
    const res = await queueDocumentSave(tab.id, async () => {
      const content = tab.content;
      const res = await saveTextAt(p, content);
      tabs.updateTab(tab.id, {
        path: res.path,
        title: res.path.split(/[\\/]/).pop() ?? tab.title,
        kind: textKindOf(res.path),
        encoding: 'utf-8',
        hadBom: false,
        isUtf8: true,
        hadDecodeErrors: false,
      });
      tabs.markSaved(tab.id, content);
      return res;
    });
    const newTitle = res.path.split(/[\\/]/).pop() ?? tab.title;
    pet.notifySaved(false);
    // 另存进当前工作区：目录树是打开工作区时的快照，不回读就看不到刚写下的新文件
    //（expandTo 只改展开态，不会凭空长出节点）。刷新失败不该盖掉「已保存」的事实，静默忽略
    if (isInWorkspace(res.path)) {
      await ws.refresh().catch(() => undefined);
    }
    ws.expandTo(res.path);
    rememberRecent(res.path);
    // 另存到新目录同样补授权，保证粘贴图片在阅读态可见
    const dir = res.path.replace(/[\\/][^\\/]*$/, '');
    if (dir) void allowAssetDir(dir).catch(() => undefined);
    editor.showToast(t('workbench.toast.savedAs', { name: newTitle }), 'success');
    return res.path;
  } catch (err) {
    pet.notifySaveError(saveErrKind(err));
    editor.showToast(t('workbench.toast.saveAsFailed', { msg: err instanceof Error ? err.message : String(err) }), 'error');
  }
  return null;
}

// ---------- 版本历史留存（功能组3-11，坑12） ----------
/** 弹窗开关（v-if 懒挂载，WordConvertDialog 同款惯例） */
const historyVisible = ref(false);
const historyTabId = ref<string | null>(null);
const historyPath = ref('');
/** 工具栏入口可用：活动标签是已落盘的文本类（未保存/预览标签无历史语义） */
const historyAvailable = computed(() => {
  const tab = tabs.activeTab;
  return !!tab?.path && !tabs.activeIsPreview;
});
function openHistory(): void {
  if (historyVisible.value) return;
  const tab = tabs.activeTab;
  if (!tab?.path || isPreviewKind(tab.kind)) return;
  historyTabId.value = tab.id;
  historyPath.value = tab.path;
  historyVisible.value = true;
}

// ---------- 闪念（功能清单#22） ----------
/** 抽屉开关（v-if 懒挂载 + 懒加载数据，启动零 IPC） */
const fleetingVisible = ref(false);
const fleetingStore = useFleetingStore();
/** 归档到当前文档（主路径）：insert 走编辑器、条目移除走 store——
 *  insert 失败/无处可写不移除（「搬走」语义，先搬成再销账）。
 *  归到其他文档的通路是 append_fleeting_to_doc 命令（已就绪，UI 入口后续按需接）。
// TODO: [需要人工确认] 归档到「其他文档」暂无 UI 入口（命令与 API 层已实现）；
//  是否补一个文档选择入口（复用文件选择器）由人工定夺。 */
async function onFleetingArchive(note: FleetingNote) {
  const tab = tabs.activeTab;
  if (!tab || tabs.activeIsPreview) {
    editor.showToast(t('fleeting.noActiveDoc'), 'error');
    return;
  }
  if (!engineEditable()) return;
  const engine = engineRef.value;
  try {
    const inserted = await archiveFleetingNote(
      note.text,
      engine ? (text) => engine.insert(text) : null,
      () => tab.content,
      () => fleetingStore.remove(note.id),
    );
    if (!inserted) editor.showToast(t('fleeting.saveFailed'), 'error');
  } catch {
    editor.showToast(t('fleeting.saveFailed'), 'error');
  }
}
/** 各标签上一次留存的锚点（内容 + 时间）：让保存路径不必每次查后端列表 */
const lastRetain = new Map<string, { content: string; at: number }>();

/** 自动保存留档闸门（坑12）：距上版 ≥5 分钟 或 改动量 ≥300 字符才留一版 */
function autoRetainDue(anchorContent: string, anchorAt: number, content: string): boolean {
  return Date.now() - anchorAt >= 5 * 60_000 || Math.abs(content.length - anchorContent.length) >= 300;
}

/** 首次留档前兜底：拉最新留存版比对，套同一闸门语义（无锚点时每标签至多一次 IPC 往返） */
async function firstRetainDue(path: string, content: string): Promise<boolean> {
  const metas = await listDocVersions(path);
  if (!metas.length) return content.length > 0; // 空文档不留版（后端同样拒收空内容）
  const newest = await getDocVersion(path, metas[0].id);
  return autoRetainDue(newest.content, newest.savedAtMs, content);
}

/** 留存判定（坑12）：手动保存有实质变更就留；自动保存过闸门才留。
 *  开关关闭即整段短路（不再新增留档）；留档失败一律静默——历史是旁路能力，绝不阻塞保存 */
async function retainVersion(id: string, path: string, content: string, manual: boolean): Promise<void> {
  if (!settings.settings.versionHistoryEnabled) return;
  try {
    // 顺带清理已关闭标签的锚点：锚点持有整篇内容，不清会随会话累积
    if (lastRetain.size > 8) {
      const live = new Set(tabs.tabs.map((x) => x.id));
      for (const k of lastRetain.keys()) if (!live.has(k)) lastRetain.delete(k);
    }
    const anchor = lastRetain.get(id);
    if (manual) {
      if (anchor && anchor.content === content) return; // 与上版无实质变更
    } else if (anchor ? !autoRetainDue(anchor.content, anchor.at, content) : !(await firstRetainDue(path, content))) {
      return;
    }
    await saveDocVersion(path, content);
    lastRetain.set(id, { content, at: Date.now() });
  } catch {
    // 留档失败不声张：保存主流程已成功，历史缺一版不构成用户可见故障
  }
}

/** 一键恢复（坑12）：恢复前必先把当前内容快照成新版——无条件执行，不受
 *  versionHistoryEnabled 约束（恢复是显式动作，快照是它的撤销退路）。
 *  随后按常规 markDirty → saveActive 走保存流水线：编码/BOM 语义与留档钩子照常生效 */
async function onHistoryRestore(payload: { tabId: string; path: string; content: string }): Promise<void> {
  const tab = resolveHistoryTarget(tabs.tabs, payload.tabId, payload.path);
  if (!tab?.path) {
    editor.showToast(t('history.restoreFailed'), 'error');
    return;
  }
  const path = tab.path;
  const restored = await restoreHistorySafely(
    payload.content,
    () => tab.content,
    (value) => tabs.markDirty(tab.id, value),
    (value) => saveDocVersion(path, value),
    () => saveTab(tab),
    () => resolveHistoryTarget(tabs.tabs, tab.id, path) === tab,
  );
  if (restored) editor.showToast(t('workbench.toast.historyRestored'), 'success');
  else editor.showToast(t('history.restoreFailed'), 'error');
}

// 自动保存（P1-9）：内容停顿后落盘
/** 本次编辑周期内已提示过写盘失败的 tab id：文件被锁/只读/被删时每次停顿都会失败，
 *  不记重会每 1s 弹一次 toast 刷屏（P1-12）。内容再变化（新编辑周期）或保存成功后重置 */
const autoSaveFailed = new Set<string>();
const autoSaveTick = debounce(
  (id: string, content: string) => {
    const tab = tabs.tabs.find((t) => t.id === id);
    if (!tab || !tab.isDirty || !tab.path) return;
    if (tabs.activeId !== id) return;
    void (async () => {
      try {
        const savedPath = await queueDocumentSave(id, async () => {
          if (!tab.path || !tab.isDirty || tab.content !== content) return null;
          const path = tab.path;
          await writeFileAtomic(path, content, tab.hadBom, tab.encoding, tab.hadDecodeErrors);
          tabs.markSaved(id, content);
          void retainVersion(id, path, content, false);
          return path;
        });
        if (!savedPath) return;
        autoSaveFailed.delete(id); // 保存成功：重置，下次失败可再次提示
        pet.notifySaved(true);
        editor.showToast(t('workbench.toast.autoSaved', { name: baseName(savedPath) }), 'info');
      } catch (err) {
        if (autoSaveFailed.has(id)) return; // 本编辑周期已提示过：静默等下次停顿重试
        autoSaveFailed.add(id);
        pet.notifySaveError(saveErrKind(err));
        editor.showToast(
          t('workbench.toast.autoSaveFailed', { msg: saveErrorText(err) }),
          'error',
        );
      }
    })();
  },
  1000,
);
watch(
  () => tabs.activeTab?.content,
  () => {
    const s = settings.settings;
    if (s.autoSave && tabs.activeTab) {
      autoSaveTick.cancel();
      autoSaveFailed.delete(tabs.activeTab.id); // 新的编辑周期：失败提示可再次触发
      const { id, content } = tabs.activeTab;
      autoSaveTick(id, content);
    }
  },
);

// ---------- 标签关闭 ----------
async function requestCloseTab(id: string) {
  const tab = tabs.tabs.find((t) => t.id === id);
  if (!tab) return;
  if (tab.isDirty) {
    closeConfirm.value = { visible: true, tabId: id, batchIds: null };
  } else {
    await tabs.closeTab(id, () => true);
  }
}

/** 批量关闭（标签右键菜单：关闭左侧/右侧/其他/全部） */
async function requestCloseBatch(ids: string[]) {
  if (ids.length === 0) return;
  const hasDirty = ids.some((id) => tabs.tabs.find((t) => t.id === id)?.isDirty);
  if (hasDirty) {
    closeConfirm.value = { visible: true, tabId: null, batchIds: ids };
  } else {
    await tabs.closeTabsBatch(ids);
  }
}

async function confirmCloseTab(discard: boolean) {
  const id = closeConfirm.value.tabId;
  closeConfirm.value = { visible: false, tabId: null, batchIds: null };
  if (!id || !discard) {
    if (id) await tabs.closeTab(id, () => true); // 不保存 → 放弃更改并关闭
    return;
  }
  const tab = tabs.tabs.find((t) => t.id === id);
  if (tab && !(await saveTabsForClose([tab], saveTab))) return;
  await tabs.closeTab(id, () => true);
}

async function confirmCloseBatch(save: boolean) {
  const ids = closeConfirm.value.batchIds ?? [];
  closeConfirm.value = { visible: false, tabId: null, batchIds: null };
  if (save) {
    const closing = tabs.tabs.filter((tab) => ids.includes(tab.id));
    if (!(await saveTabsForClose(closing, saveTab))) return;
  }
  await tabs.closeTabsBatch(ids);
}

/** 关闭确认对话框统一入口（单标签 / 批量 / 关窗口三态） */
function onCloseConfirm() {
  if (closeConfirm.value.tabId) void confirmCloseTab(true);
  else if (closeConfirm.value.batchIds) void confirmCloseBatch(true);
  else void confirmCloseWindowSaveAll();
}
function onCloseCancel() {
  if (closeConfirm.value.tabId) void confirmCloseTab(false);
  else if (closeConfirm.value.batchIds) void confirmCloseBatch(false);
  else void confirmCloseWindow('cancel');
}

// ---------- 工作区隐藏后的左缘复原入口（不可见，仅在标签栏行留 4px 命中区；拖动向右展开，点击顶栏按钮也可） ----------
const WS_RESTORE_AT = 60;
let wsRestoreStartX = 0;
function cleanupWsRestore() {
  document.body.style.cursor = '';
  document.body.style.userSelect = '';
  document.body.classList.remove('mk-col-dragging');
  window.removeEventListener('mousemove', onWsRestoreMove);
  window.removeEventListener('mouseup', onWsRestoreEnd);
}
function onWsRestoreStart(e: MouseEvent) {
  wsRestoreStartX = e.clientX;
  document.body.style.cursor = 'col-resize';
  document.body.style.userSelect = 'none';
  // iframe 会吞掉拖拽中的 mousemove/mouseup（见 global.css mk-col-dragging 注释）
  document.body.classList.add('mk-col-dragging');
  window.addEventListener('mousemove', onWsRestoreMove);
  window.addEventListener('mouseup', onWsRestoreEnd);
}
function onWsRestoreMove(e: MouseEvent) {
  if (e.clientX - wsRestoreStartX > WS_RESTORE_AT) {
    sidebarVisible.value = true;
    cleanupWsRestore();
  }
}
function onWsRestoreEnd() {
  cleanupWsRestore();
}

// ---------- html / svg 分栏：源码区 ⇄ 预览区可拖宽 ----------
const SPLIT_MIN = 15;
const SPLIT_MAX = 85;
/** 预览区最小宽度：够放下那条工具栏（含贴右缘的全屏按钮），按较宽的英文标签
 *  「Open in System」留足，中文更窄自然也够。
 *  ★ 别改成「运行时量 .zoom-bar 的宽度」——它是**列向** flex 容器的子项，默认
 *    align-items:stretch 会把 offsetWidth 拉成整个面板宽，反推出的占比上限直接落到
 *    下限，结果就是分界线完全拖不动（2026-10-20 踩过）。 */
const PREVIEW_MIN_PX = 340;
/** 源码区占比上限：预览区至少保住 PREVIEW_MIN_PX */
function splitMaxPct(boxW: number): number {
  if (boxW <= 0) return SPLIT_MAX;
  return Math.max(SPLIT_MIN, Math.min(SPLIT_MAX, ((boxW - PREVIEW_MIN_PX) / boxW) * 100));
}
/** 源码区占比，预览区吃剩下的。会话内有效（不落设置：只是临时看版式的手感） */
const markupSplitPct = ref(50);
const textAreaRef = ref<HTMLElement | null>(null);
/** 把已存的比例夹回当前允许的范围（窗口变窄、侧栏收展后都要重夹） */
function clampSplitPct(boxW: number) {
  const pct = markupSplitPct.value;
  const next = Math.min(splitMaxPct(boxW), Math.max(SPLIT_MIN, pct));
  if (next !== pct) markupSplitPct.value = next;
}
let splitBoxW = 0;
let splitStartX = 0;
let splitStartPct = 50;
/** 本帧内累积到的最新鼠标 x，与已排队的 rAF 句柄：合并成每帧最多改一次宽度 */
let splitPendingX = 0;
let splitRaf = 0;
function cleanupSplitDrag() {
  if (splitRaf) {
    cancelAnimationFrame(splitRaf);
    splitRaf = 0;
  }
  document.body.style.cursor = '';
  document.body.style.userSelect = '';
  document.body.classList.remove('mk-col-dragging');
  window.removeEventListener('mousemove', onSplitDragMove);
  window.removeEventListener('mouseup', onSplitDragEnd);
}
function onSplitDragStart(e: MouseEvent) {
  const area = (e.currentTarget as HTMLElement).parentElement;
  if (!area || !area.clientWidth) return;
  splitBoxW = area.clientWidth;
  splitStartX = e.clientX;
  clampSplitPct(splitBoxW); // 窗口可能已变窄，先把旧比例夹回允许范围
  splitStartPct = markupSplitPct.value;
  splitPendingX = e.clientX;
  document.body.style.cursor = 'col-resize';
  document.body.style.userSelect = 'none';
  // 预览区是独立文档，拖进 iframe 就收不到 mousemove/mouseup（见 global.css 同名类注释）
  document.body.classList.add('mk-col-dragging');
  window.addEventListener('mousemove', onSplitDragMove);
  window.addEventListener('mouseup', onSplitDragEnd);
}
/** ★ 每个 mousemove 就改一次盒宽，iframe 内部视口跟不上（内层文档的 resize 是异步的），
 *  会先被拉伸再回弹，预览右缘看着就是晃屏。合并到每帧最多一次，内层跟得上，仍然跟手。 */
function onSplitDragMove(e: MouseEvent) {
  splitPendingX = e.clientX;
  if (splitRaf) return;
  splitRaf = requestAnimationFrame(() => {
    splitRaf = 0;
    const pct = splitStartPct + ((splitPendingX - splitStartX) / splitBoxW) * 100;
    markupSplitPct.value = Math.min(splitMaxPct(splitBoxW), Math.max(SPLIT_MIN, pct));
  });
}
function onSplitDragEnd() {
  cleanupSplitDrag();
}
/** 比例经 .text-area 的 --mk-split 下发给 CSS（见 global.css 文本区规则） */
const textAreaStyle = computed<CSSProperties | undefined>(() =>
  isMarkupTab.value && editor.mode === 'split'
    ? ({ '--mk-split': `${markupSplitPct.value}%` } as unknown as CSSProperties)
    : undefined,
);
// 容器变窄（缩窗口 / 收展侧栏 / 拖目录树）后重夹比例：不夹的话预览区会窄过工具栏，
// 按钮被裁；只听 window resize 不够，拖目录树宽度不触发它
let splitAreaRO: ResizeObserver | null = null;
watch(textAreaRef, (el) => {
  splitAreaRO?.disconnect();
  splitAreaRO = null;
  if (!el) return;
  splitAreaRO = new ResizeObserver(() => clampSplitPct(el.clientWidth));
  splitAreaRO.observe(el);
});
onBeforeUnmount(() => {
  splitAreaRO?.disconnect();
  splitAreaRO = null;
  cleanupSplitDrag();
});

// ---------- 模式 / 主题 / 字号 ----------
function setMode(m: EditorMode) {
  // 锁定阅读（坑 2 裁决）：锁定期间拦截一切切回 edit/split 的操作——Alt+E/W 快捷键、
  // 顶栏模式按钮、右键切模式、引擎功能栏上报全汇到这里。read 不拦（锁本就该停在读视图）。
  // 锁定 code 标签按 Alt+E 也拦：它靠 CM6 只读扩展兜底，不代表可以切模式
  if (tabs.activeTab?.readLocked && m !== 'read') {
    editor.showToast(t('workbench.toast.readLocked'), 'info');
    return;
  }
  // 代码标签只支持编辑态：模式按钮已禁用，这里兜底拦截 Alt+E/W/R 快捷键
  if (isCodeTab.value && m !== 'edit') return;
  // 富文本（.mh）双形态：分栏禁用（编辑/阅读两态，阅读态带大纲）
  if (isMhTab.value && m === 'split') return;
  editor.setMode(m);
  // 模式态按标签独立：写回当前标签，切走再切回时恢复
  tabs.setActiveMode(m);
  void settings.update({ editorMode: m });
}
/** 引擎功能栏「分栏预览」上报（页面全屏态里唯一的模式入口）。
 *  ★ 参数显式标注：MdEditorV3Engine 的 emits 成员增多后模板绑定会丢推断，具名 + 自带类型即不受影响 */
function onMdRequestMode(m: EditorMode) {
  if (!isMdTab.value) return;
  setMode(m);
}
/** .mh 功能栏模式按钮上报（阅读态页面全屏里唯一的模式入口），真相源同样在本层 */
function onMhRequestMode(m: EditorMode) {
  if (!isMhTab.value) return;
  setMode(m);
}
/** 锁定阅读开关（坑 2 裁决）：顶栏快捷开关 / 状态栏按钮 / 编辑区右键菜单三路同源。
 *  锁定：先存原视图快照 → 挂锁 → 有 read 档的标签（md/mh/html/svg）切到 read 视图；
 *  无 read 档的 code 标签保持 edit 形态，只读性由 CM6 扩展兜底。
 *  解锁：摘锁 → 恢复锁定前视图（锁定时本就在 read 态的保持 read，不额外动作） */
function toggleReadLock() {
  const tab = tabs.activeTab;
  if (!tab || tabs.activeIsPreview) return;
  if (!tab.readLocked) {
    tab.readLockPrevMode = tab.mode;
    tab.readLocked = true;
    editor.showToast(t('workbench.toast.readLockOn'), 'success');
    if (readLockReadCapable.value && tab.mode !== 'read') setMode('read');
  } else {
    tab.readLocked = false;
    editor.showToast(t('workbench.toast.readLockOff'), 'success');
    const prev = tab.readLockPrevMode;
    // code 标签 prev 恒为 edit 且 editor.mode 已是 edit，prev !== editor.mode 自然排除
    if (prev && prev !== 'read' && editor.mode !== prev) setMode(prev);
  }
}
/** 页面全屏统一入口：F11、标签栏右键「全屏」、内容区右键「全屏」三条路共用。
 *  md 编辑/分栏与 .mh 各自已有内核/自建全屏实现（状态在引擎里，F11 与功能栏按钮同源），
 *  代码引擎与预览类标签没有，故由本层在 .editor-area 上挂类（见 global.css 的 page-full 规则）。
 *  ★ 这份状态放 store 不放本层：预览工具条上的「全屏」按钮要读同一份，否则按钮与 F11 各按各的 */
const areaPageFull = computed(() => usesCodeEngine.value || tabs.activeIsPreview);
function toggleFullscreen() {
  editorCtx.value = null; // 菜单开着时按 F11：先收菜单，否则「全屏/退出全屏」的文案会停在旧状态
  if (areaPageFull.value) {
    editor.pageFull = !editor.pageFull;
    return;
  }
  engineRef.value?.togglePageFullscreen?.();
}
// 全屏类挂在共用的 .editor-area 上：切到自带全屏的引擎（md/.mh）时必须摘掉，
// 否则从代码/预览标签的全屏态经 Ctrl+P（浮层在全屏带之上）跳到 md 标签，会把 md 也留在铺满态
watch(areaPageFull, (own) => {
  if (!own) editor.pageFull = false;
});
/** 标签右键「全屏」：目标标签不是当前标签时先激活再全屏（首次挂载的引擎要等一个 tick 才有 ref） */
async function onTabFullscreen(id: string) {
  if (tabs.activeId !== id) {
    tabs.activate(id);
    await nextTick();
  }
  toggleFullscreen();
}
/** 阅读态页面全屏时，应用层大纲面板被全屏层盖住 → 改由右缘浮标承担目录（状态由引擎上报） */
const mdPageFull = ref(false);
const mhPageFull = ref(false);
// ★ 参数显式标注：避开 MdEditorV3Engine emits 增多后模板绑定的推断塌陷（见 onEngineCursor 注释）
function onMdPageFull(on: boolean) {
  mdPageFull.value = on;
}
function onMhPageFull(on: boolean) {
  mhPageFull.value = on;
}
/** 大纲呈现方式（设置-外观「大纲」）：classic = 右侧面板 / fresh = 视口右缘浮标。
 *  全屏时面板被全屏层整个盖住，所以两种档在全屏阅读态都回落到浮标 */
const outlineFresh = computed(() => settings.settings.outlineStyle === 'fresh');
const outlineRailOn = computed(
  () =>
    (editor.mode === 'read' && (isMhTab.value ? mhPageFull.value : isMdTab.value && mdPageFull.value)) ||
    (outlineFresh.value && showOutline.value),
);
function toggleTheme() {
  /* 顶栏只切「模式」：跟随系统时按下 → 落到与当前相反的固定模式（配色沿用该模式上次的选择） */
  const next: ThemeKind = settings.isDark ? 'light' : 'dark';
  void settings.update({ themeMode: next });
}
// ---------- 文件夹独立外观（功能清单#25） ----------
/** 当前工作区根的覆盖条目（无条目/无工作区 = undefined）：存在即「开」，
 *  字号快捷键链据此决定改条目还是改全局 */
const wsFolderEntry = computed<FolderAppearance | undefined>(() =>
  ws.root ? settings.settings.folderAppearances[normalizeFolderKey(ws.root)] : undefined);
/** 当前生效外观（含字段级回落链的解析结果）：引擎绑定的行距/每行字数/版式/预览
 *  主题全部从这里取，不再直读全局设置——命中文件夹条目的字段自动覆盖全局 */
const effAppearance = computed(() => effectiveAppearance(settings.settings, ws.root, activeDocPath.value));
/** 字号 toast：工作区有条目时显示条目字号并标注「当前文件夹专属」 */
function toastFontSize() {
  const n = wsFolderEntry.value?.fontSize ?? settings.settings.fontSize;
  editor.showToast(
    wsFolderEntry.value ? t('toolbar.fontZoomTipFolder', { n }) : t('toolbar.fontZoomTip', { n }),
    'info',
  );
}
/* 工作区根/活动文档变化：把上下文注入 folderAppearance（settingsStore 不直接
   import workspace/tabs store——那会形成模块环，见 utils/folderAppearance 头注释），
   并立即重刷外观 CSS 变量——切工作区/切标签后 --mk-font-size 等落到新目录口径上 */
watch([() => ws.root, activeDocPath], ([root, doc]) => {
  setFolderAppearanceContext(root, doc);
  settings.applyTheme();
}, { immediate: true });

/** 字号一档 = 0.5px（范围 12~24）。先钳范围、再折到 0.5 网格上：
 *  浮点连加会漂出整半档之外的值（15.1 之类），而设置里的 range 与 --mk-font-size 只认整半档。
 *  基准取生效值：工作区有条目时改的是条目里的文件夹字号，没有条目保持全局原行为 */
function changeFont(delta: number) {
  const base = wsFolderEntry.value?.fontSize ?? settings.settings.fontSize;
  const next = Math.min(FONT_MAX, Math.max(FONT_MIN, base + delta));
  const snapped = Math.round(next * 2) / 2;
  if (wsFolderEntry.value) void settings.applyFolderAppearance({ fontSize: snapped });
  else void settings.update({ fontSize: snapped });
}
/** Ctrl+0：回到默认字号（值取 DEFAULT_SETTINGS，别在这儿重抄默认值）。
 *  有文件夹条目：只把条目字号重置为默认值（删条目是设置页「重置为跟随全局」的职责，
 *  快捷键不动开关） */
function resetFont() {
  if (wsFolderEntry.value) {
    void settings.applyFolderAppearance({ fontSize: DEFAULT_SETTINGS.fontSize });
    editor.showToast(t('toolbar.fontZoomTipFolder', { n: DEFAULT_SETTINGS.fontSize }), 'info');
  } else {
    void settings.update({ fontSize: DEFAULT_SETTINGS.fontSize });
    editor.showToast(t('toolbar.fontZoomTip', { n: DEFAULT_SETTINGS.fontSize }), 'info');
  }
}

/** Ctrl/⌘+滚轮调整全局字号：编辑态/分栏态/阅读态统一走 --mk-font-size
 *  （CM 编辑区与 md 预览区样式都消费该变量，无需按模式分流）。
 *  必须 window capture + passive:false 且 preventDefault：WebView2/WKWebView
 *  默认把 Ctrl+滚轮当页面缩放手势，不拦截会整页缩放而非调字号。
 *  钳制范围与 changeFont（顶栏 +/-、Ctrl+±）一致 12-24，一档 0.5px；持久化由 settings.update 内部防抖。
 *  deltaY<0 = 滚轮向上（远离用户）= 放大，与顶栏 + 按钮同向。 */
function onFontWheel(e: WheelEvent) {
  if (!(e.ctrlKey || e.metaKey)) return;
  e.preventDefault();
  changeFont(e.deltaY < 0 ? FONT_STEP : -FONT_STEP);
  // 轻提示反馈当前字号：滚轮连续滚动时 toast 去重合并（同文案同类型），最多 3 条并存
  toastFontSize();
}

// ---------- 大纲跳转 ----------
function gotoOutline(item: OutlineItem) {
  cancelScrollRestore(); // 显式定位优先：停掉切标签时那次的滚动恢复重试
  engineRef.value?.scrollToLine(item.line, item.index);
  editor.cursorLine = item.line;
}

// ---------- 标题折叠（功能组2-8） ----------
/** 仅 Markdown 标签接折叠（.mh/代码标签大纲不挂折叠入口）。
 *  引擎端折叠正文（编辑/分栏态 CM 区间，阅读态预览 DOM），store 端同步收大纲树：
 *  两端动作绑在同一颗按钮上，点击即一起动。双可选链：老引擎句柄无此方法也不炸。 */
function onFoldAllHeadings() {
  if (!isMdTab.value) return;
  engineRef.value?.foldAllHeadings?.();
  editor.collapseAllHeadings();
}
function onUnfoldAllHeadings() {
  if (!isMdTab.value) return;
  engineRef.value?.unfoldAllHeadings?.();
  editor.expandAllHeadings();
}

/** 会话恢复的光标定位。引擎改成异步组件后，挂载那一帧 ref 还是 null（chunk 正在下载），
 *  单次 nextTick 会扑空——改成重试到引擎出现；约 2 秒仍等不到就放弃，
 *  文档照常打开，只是不落到上次那行。
 *  ★ 按标签 id 守门：等待期间用户可能已经切走，engineRef 那时指向的是别的文档，
 *    不拦就会把新看的那篇滚到旧标签的行号上 */
function scrollToRestoredCursor(tabId: string, line: number): void {
  let tries = 0;
  const step = (): void => {
    if (tabs.activeId !== tabId) return;
    if (engineRef.value?.scrollToLine) {
      engineRef.value.scrollToLine(line);
      return;
    }
    if (++tries > 120) return;
    setTimeout(step, 16);
  };
  void nextTick(step);
}

/* ---- 滚动联动：内容滚到哪个标题，大纲就选中哪一条 ----
   scroll 不冒泡，但捕获阶段能吃到任何后代的滚动 → 一个 document 级监听覆盖三引擎各自的
   滚动宿主（md 分栏的预览栏、md 阅读的 .read-scroll、.mh 的 .w-e-scroll）。
   为什么不挂在 .editor-area 上：那个盒子是 v-if="tabs.activeTab"，Workbench 挂载时会话还没
   恢复出标签，节点根本不存在，监听会静默装不上（实测过）。
   宿主与标题集合由当前引擎自己报（activeHeadingIndex），上层只存一个序号。 */
let spyLast = 0;
let spyTimer: number | undefined;
/** 码猫阅读进度：只在阅读/分栏态上报；进度没变化（例如滚的是侧栏目录树）就不算「在读」 */
let petReadProgress = -1;
function reportPetReading() {
  if (editor.mode === 'edit' || !tabs.activeTab || tabs.activeIsPreview) return;
  const p = engineRef.value?.readingProgress?.() ?? 0;
  if (Math.abs(p - petReadProgress) < 0.002) return;
  petReadProgress = p;
  pet.notifyReading(p);
}
function measureActiveHeading() {
  const i = engineRef.value?.activeHeadingIndex?.() ?? -1;
  if (i !== editor.activeHeading) editor.activeHeading = i;
  reportPetReading();
}
/** 90ms 节流 + 尾随补一次：只为一行高亮变色，不需要每帧量；
 *  也不用 rAF —— 页面切到后台时 rAF 停摆，那种写法会把节流标记永久卡住 */
function onSpyScroll() {
  readingPos.onScrollCapture(); // 阅读位置（功能组3-13，坑13）：滚动停顿后采集
  const wait = 90 - (performance.now() - spyLast);
  if (wait <= 0) {
    spyLast = performance.now();
    measureActiveHeading();
    return;
  }
  if (spyTimer) return;
  spyTimer = window.setTimeout(() => {
    spyTimer = undefined;
    spyLast = performance.now();
    measureActiveHeading();
  }, wait);
}
onMounted(() => document.addEventListener('scroll', onSpyScroll, true));
onBeforeUnmount(() => {
  document.removeEventListener('scroll', onSpyScroll, true);
  if (spyTimer) window.clearTimeout(spyTimer);
});
// 切文档 / 切模式 / 大纲重算后不会有 scroll 事件（滚动位置是恢复出来的），主动补量一次
watch(
  () => [tabs.activeId, editor.mode, editor.outline.length],
  () => {
    petReadProgress = -1;
    void nextTick(measureActiveHeading);
  },
);

/** 文档内超链接 → 应用内独立 WebView 窗口（md 预览与 mh 阅读态共用）。
 *  iframe 内嵌被大量网站 X-Frame-Options 拒绝，改走真 WebView2 实例 */
function onOpenLink(href: string) {
  openWebWindow(href).catch(() => {
    // 创建窗口失败（极少）：回落系统浏览器
    void openUrl(href).catch(() => undefined);
  });
}

/** 文件内定位（搜索面板文件内查找 / 全局搜索命中跳转共用）：直调引擎按行滚动（三态通用）。
 *  kw 约定：undefined = 不动当前高亮；'' = 清除；非空 = 设置高亮。
 *  （面板每次跳转都会 emit goto，若 goto 无条件清除会秒删 emit('find') 刚画的高亮）
 *  opts = 查找口径（大小写/正则/选区范围/当前命中序号），只有文件内查找带；
 *  全局命中跳转跨文件，只带大小写口径、没有序号 */
function gotoLine(line: number, kw?: string, opts?: Partial<FindOptions>) {
  cancelScrollRestore(); // 同上：点击搜索结果时切档的滚动恢复与本次定位同 tick，必须让位
  engineRef.value?.scrollToLine(line);
  // CM 系（md / code）：序号随 highlight 一起下发，当前命中强化标记 + 落成真实选区
  if (kw !== undefined) {
    if (kw) engineRef.value?.highlight(kw, opts);
    else engineRef.value?.clearHighlight();
  }
  // mh（富文本引擎）：不吃 matchIndex，需在 highlight 重算 Range 后按序号单独标记 + 定位
  if (isMhTab.value && opts?.matchIndex != null) engineRef.value?.scrollToMatch?.(opts.matchIndex);
  editor.cursorLine = line;
}

/** Ctrl+F 查找条状态 → 引擎高亮（编辑/分栏 CM6 装饰 + 阅读态预览 mark；
 *  opts 含正则与选区口径：CM 系全部生效，阅读态预览只取大小写） */
function onFind(keyword: string, opts: FindOptions) {
  engineRef.value?.highlight(keyword, opts);
}

/** 可替换范围：只有 CodeMirror 系引擎（md / code / 文本）具备文本级替换。
 *  .mh 的内容模型是 HTML、命中口径不同（面板按去标签纯文本匹配，偏移对不上源码），
 *  阅读态没有可编辑文档，预览类标签无文本语义——三者都不提供替换入口 */
const canReplace = computed(
  () =>
    !!tabs.activeTab &&
    !tabs.activeIsPreview &&
    !isMhTab.value &&
    editor.mode !== 'read' &&
    !tabs.activeTab.readLocked, // 锁定阅读：CM 过滤器会静默丢替换且引擎仍返回成功，必须前置禁入口
);

/** 全文替换：命中偏移在 tab.content 上算（与面板「第 k 处」同序同数，正则模式含 $1/$& 展开），
 *  交引擎带 expect 校验落盘。引擎 dispatch 必带 docChanged → on-change → markDirty → 自动保存，不另开写盘支路 */
function onReplace(req: ReplaceRequest): void {
  const tab = tabs.activeTab;
  if (!tab || !canReplace.value) return;
  const engine = engineRef.value;
  const opts: FindOptions = {
    caseSensitive: req.caseSensitive,
    isRegex: req.isRegex,
    selectionRange: req.selectionRange ?? null,
  };
  if (req.mode === 'all') {
    const res = replaceAll(tab.content, req.keyword, req.replacement, opts);
    if (res.count === 0) {
      editor.showToast(t('search.replaceNone'), 'info');
      return;
    }
    if (!engine?.replaceDocText?.(res.text, tab.content)) {
      editor.showToast(t('search.replaceStale'), 'info');
      return;
    }
    editor.showToast(t('search.replaceDone', { n: res.count }), 'success');
    return;
  }
  // 单发替换：按面板同一口径取第 req.index 处命中（findMatchAt 内部复用 collectLineHits）
  const hit = findMatchAt(tab.content, req.keyword, opts, req.index);
  if (!hit) {
    editor.showToast(t('search.replaceNone'), 'info');
    return;
  }
  const from = hit.lineStart + hit.column - 1;
  const to = from + hit.length;
  // 正则模式展开 $1..$9/$&/$$（缺组替换为空串）；纯文本模式 $ 按字面量（坑5.3）
  const piece = req.isRegex && hit.match ? expandReplacement(hit.match, req.replacement) : req.replacement;
  if (!engine?.replaceRange?.(from, to, piece, tab.content.slice(from, to))) {
    editor.showToast(t('search.replaceStale'), 'info');
  }
}

/** 工具栏搜索按钮：打开统一搜索面板（全局模式） */
function openGlobalSearch() {
  hubMode.value = 'global';
  search.open();
}

function closeHub() {
  search.close();
  engineRef.value?.clearHighlight();
}

/** 选区快照源（坑5.4）：面板 onMounted / 勾选「仅限选区」/ 切回文件模式时同步抓当前引擎选区。
 *  CM 系引擎返回真实选区偏移；.mh/阅读态引擎未实现 → null（面板据此禁用选区范围） */
function captureFindSel(): { from: number; to: number } | null {
  return engineRef.value?.getSelectionRange?.() ?? null;
}

// ---------- 标签 ↔ 文件树联动：切换标签时工作区选中态跟随（展开祖先 + 滚动到可见） ----------
async function syncTreeToActiveTab(): Promise<void> {
  const path = tabs.activeTab?.path;
  // 未保存的新建文档 / 工作区外文件：不改变工作区选中态
  if (!path || !ws.root || !path.startsWith(ws.root)) return;
  ws.expandTo(path);
  ws.select(path);
  await nextTick(); // 等祖先展开渲染出新节点
  // 行是 display:contents 没有盒子，滚它的名字格
  document
    .querySelector(`[data-path="${CSS.escape(path)}"] .cell-name`)
    ?.scrollIntoView({ block: 'nearest' });
}
watch(() => tabs.activeId, () => void syncTreeToActiveTab());

// ---------- 导出 ----------
function wrapExportHtml(body: string): string {
  const title = tabs.activeTab?.title ?? t('workbench.appName');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>${title}</title>
<style>
  body { font-family: "Microsoft YaHei", "PingFang SC", sans-serif; max-width: 860px; margin: 0 auto; padding: 40px 24px; line-height: 1.75; color: #24292f; }
  h1, h2, h3 { border-bottom: 1px solid #eaecef; padding-bottom: 6px; }
  pre { background: #f6f8fa; padding: 12px; border-radius: 6px; overflow: auto; }
  code { background: #f0f1f2; border-radius: 3px; padding: 1px 5px; font-family: Consolas, monospace; }
  pre code { background: transparent; padding: 0; }
  table { border-collapse: collapse; } th, td { border: 1px solid #d0d7de; padding: 6px 12px; }
  img { max-width: 100%; }
  blockquote { border-left: 4px solid #d0d7de; margin: 0; padding: 0 14px; color: #57606a; }
</style>
</head>
<body>${body}</body>
</html>`;
}

/** 导出 HTML 时把 asset:// URL 还原为相对路径，保证 HTML 文件可随 assets 目录分发。
 *  前缀同时兼容两种 convertFileSrc 形态（P2-13）：Windows/WebView2 的
 *  https?://asset.localhost/ 与 macOS/Linux 的 asset://localhost/
 *  （与 WangEditorEngine.htmlToDisk 同一口径） */
function deAssetify(html: string, docPath: string): string {
  const dir = docPath.replace(/[\\/][^\\/]*$/, '');
  return html.replace(/(?:https?:\/\/asset\.localhost|asset:\/\/localhost)\/([^"' )]+)/g, (_m, enc) => {
    try {
      const abs = decodeURIComponent(enc).replace(/\//g, '\\');
      if (abs.toLowerCase().startsWith(dir.toLowerCase())) {
        return abs.slice(dir.length + 1).replaceAll('\\', '/');
      }
      return abs.replaceAll('\\', '/');
    } catch {
      return enc;
    }
  });
}

async function doExportHtml() {
  const tab = tabs.activeTab;
  if (!tab) return;
  if (tabs.activeIsPreview) {
    editor.showToast(t('workbench.toast.previewNoExportHtml'), 'info');
    return;
  }
  // 代码 / html / svg 标签没有渲染 HTML 来源（与 canExportHtml 口径一致：仅 md/mh 可导出）
  if (usesCodeEngine.value || isMarkupTab.value) {
    editor.showToast(t('workbench.toast.codeNoExport'), 'info');
    return;
  }
  if (exportingWord.value) return; // 与 Word/PDF 导出共用任务级互斥锁
  exportingWord.value = true;
  try {
    const out = await pickSaveTarget(
      t('toolbar.exportHtml'),
      exportTargetName(tab.path ?? t('workbench.untitledMd'), 'html'),
      'html',
      exportStartDir(),
    );
    if (!out) return;
    editor.showToast(t('workbench.toast.exporting'), 'info');
    let body: string;
    if (isMhTab.value) {
      // D8：mh 导出 HTML——来源 = tab.content（磁盘态，图片已是相对路径，deAssetify 空转）
      body = tab.content;
    } else {
      body = editor.previewHtml || '';
    }
    const html = deAssetify(wrapExportHtml(body), tab.path ?? t('workbench.untitledMd'));
    const written = await exportHtml(html, out);
    pet.notifyExport('HTML');
    editor.showToast(t('workbench.toast.exported', { path: written }), 'success');
  } catch (err) {
    editor.showToast(t('workbench.toast.exportFailed', { msg: err instanceof Error ? err.message : String(err) }), 'error');
  } finally {
    exportingWord.value = false;
  }
}

/** 导出 Word 中（防重入锁）：Toolbar trigger loading + 菜单项禁用 + 二次点击忽略 */
const exportingWord = ref(false);

/** Word 导出（R1/R2；2026-10-13 增社区引擎试点）：
 *  md + wordExportEngine='community' → mdToDocxCommunity 直接吃 md 原文（原生公式/语法高亮）；
 *  其余（md 内置 / mh 全部）→ HTML 快照 → htmlToDocx（docx 包懒加载）→ exportDocx（写入选择器目标路径） */
async function doExportWord() {
  const tab = tabs.activeTab;
  if (!tab || tabs.activeIsPreview) return;
  if (exportingWord.value) return;
  exportingWord.value = true;
  try {
    const target = await pickSaveTarget(
      t('toolbar.exportWord'),
      exportTargetName(tab.path ?? t('workbench.untitledMd'), 'docx'),
      'docx',
      exportStartDir(),
    );
    if (!target) return;
    editor.showToast(t('workbench.toast.exporting'), 'info');
    const style: WordStyleOpts = {
      fontZh: settings.settings.wordFontZh,
      fontEn: settings.settings.wordFontEn,
      fontSize: settings.settings.wordFontSize,
    };
    if (!isMhTab.value && settings.settings.wordExportEngine === 'community') {
      if (!tab.content.trim()) {
        editor.showToast(t('workbench.toast.wordExportEmpty'), 'error');
        return;
      }
      // 文档目录：解析相对路径图片（./assets/…）的基准
      const baseDir = tab.path?.replace(/[\\/][^\\/]*$/, '') || undefined;
      // ★ 转换/导出模块一律点开导出才动态取：mdToDocxCommunity 静态引用 mdRendererConfig，
      //   留着静态 import 就等于把 mermaid+katex+hljs（约 900KB min）钉死在首屏 chunk 里
      const { mdToDocxCommunity } = await import('../convert/mdToDocxCommunity');
      const { blob, warnings } = await mdToDocxCommunity(tab.content, style, baseDir);
      const data = new Uint8Array(await blob.arrayBuffer());
      const out = await exportDocx(data, target);
      if (out) {
        pet.notifyExport('Word');
        editor.showToast(
          warnings.length
            ? `${t('workbench.toast.exported', { path: out })}（${t('workbench.toast.wordCommunityWarned', { n: warnings.length })}）`
            : t('workbench.toast.exported', { path: out }),
          'success',
        );
      }
      return;
    }
    let html: string;
    if (isMhTab.value) {
      html = wangEngineRef.value?.getDisplayHtml?.() ?? tab.content;
    } else {
      // md：等导出宿主渲染完成（mermaid/katex/图片）再取快照
      html = (await mdEngineRef.value?.getExportPreviewHtml?.()) ?? editor.previewHtml ?? '';
    }
    if (!html.trim()) {
      editor.showToast(t('workbench.toast.wordExportEmpty'), 'error');
      return;
    }
    const { htmlToDocx } = await import('../convert/htmlToDocx');
    const { blob, degradedFormulas, failedImages } = await htmlToDocx(html, style);
    const data = new Uint8Array(await blob.arrayBuffer());
    const out = await exportDocx(data, target);
    if (out) {
      pet.notifyExport('Word');
      const extra: string[] = [];
      if (degradedFormulas > 0) extra.push(t('workbench.toast.wordFormulaDegraded', { n: degradedFormulas }));
      if (failedImages > 0) extra.push(t('workbench.toast.wordImageFailed', { n: failedImages }));
      editor.showToast(
        extra.length
          ? `${t('workbench.toast.exported', { path: out })}（${extra.join('；')}）`
          : t('workbench.toast.exported', { path: out }),
        failedImages > 0 ? 'info' : 'success',
      );
    }
  } catch (err) {
    editor.showToast(t('workbench.toast.exportFailed', { msg: err instanceof Error ? err.message : String(err) }), 'error');
  } finally {
    exportingWord.value = false;
  }
}

/** 单文件 Markdown 导出（功能组4-17）：tab.content 源码里的本地图片引用内嵌为
 *  data: Base64 → saveTextAt 写选择器目标；相对路径按文档目录解析、绝对路径转
 *  asset:// 直读（零 Rust 改动），读不到的保留原引用并 toast 汇总。与其他导出
 *  共用 exportingWord 互斥锁（同一任务级导出语义） */
async function doExportSingleMd() {
  const tab = tabs.activeTab;
  if (!tab || tabs.activeIsPreview) return;
  if (tab.kind !== 'md') return; // 入口仅对 .md 标签开放（Toolbar 已置灰，双保险）
  if (exportingWord.value) return;
  exportingWord.value = true;
  try {
    // 空文档门禁先于选择器（与 Word 社区引擎同口径：没内容就不弹保存框）
    if (!tab.content.trim()) {
      editor.showToast(t('export.singleMd.empty'), 'error');
      return;
    }
    const target = await pickSaveTarget(
      t('toolbar.exportSingleMd'),
      exportTargetName(tab.path ?? t('workbench.untitledMd'), 'md'),
      'md',
      exportStartDir(),
    );
    if (!target) return;
    editor.showToast(t('workbench.toast.exporting'), 'info');
    // ★ 转换模块点开导出才动态取（D4）：bundleSingleMd 静态引用 docxAssets，
    //   留静态 import 会把图片字节处理链提前钉进首屏 chunk
    const { bundleMarkdownDetailed } = await import('../convert/bundleSingleMd');
    const result = await bundleMarkdownDetailed(tab.content, tab.path ?? '');
    const out = await saveTextAt(target, result.md);
    pet.notifyExport('Markdown');
    editor.showToast(t('export.singleMd.exported', { path: out.path, n: result.embedded }), 'success');
    if (result.failed > 0) {
      editor.showToast(t('export.singleMd.imageFailed', { n: result.failed }), 'info');
    }
  } catch (err) {
    editor.showToast(t('workbench.toast.exportFailed', { msg: err instanceof Error ? err.message : String(err) }), 'error');
  } finally {
    exportingWord.value = false;
  }
}

/** EPUB 导出元信息（功能组4-4）：弹窗开关 + 书名/作者预填；拆分级别由弹窗自管上抛 */
const epubExport = ref({ visible: false, title: '', author: '' });

/** EPUB 导出入口（功能组4-4，§2.3 分工线：前端分章+收图 → Rust 生成 OPF/nav/ncx 并 zip）：
 *  菜单点击只做守卫并打开元信息弹窗，弹窗打开期间不占导出锁（确认回调才进临界区），
 *  书名预填文档名 stem（未落盘标签回退未命名词条），确认后走 onEpubExportConfirm */
function doExportEpub() {
  const tab = tabs.activeTab;
  if (!tab || tabs.activeIsPreview) return;
  if (tab.kind !== 'md' && tab.kind !== 'mh') return; // 入口仅文本类标签（Toolbar 已置灰，双保险）
  if (exportingWord.value) return;
  const stem = ((tab.path ?? '').split(/[\\/]/).pop() ?? '').replace(/\.[^.]*$/, '');
  epubExport.value = { visible: true, title: stem || t('workbench.untitledMd'), author: '' };
}

/** EPUB 弹窗确认回调：占导出锁 → 选保存目标 → 快照（md 导出预览 / mh 显示态 HTML）→
 *  buildEpubPayload 前端分章+图片内联（模块动态取，不进首屏 chunk）→ export_epub IPC →
 *  Rust 零盘生成目录文件并 zip 写盘。空快照不设门禁：产出单空章（空书语义），
 *  Rust 侧 chapters 非空校验只拦真正的坏载荷（路径穿越/坏 Base64 等防御位） */
async function onEpubExportConfirm(options: { title: string; author: string; splitLevel: 1 | 2 }) {
  epubExport.value.visible = false;
  const tab = tabs.activeTab;
  if (!tab || tabs.activeIsPreview) return;
  if (tab.kind !== 'md' && tab.kind !== 'mh') return;
  if (exportingWord.value) return;
  exportingWord.value = true;
  try {
    const target = await pickSaveTarget(
      t('toolbar.exportEpub'),
      exportTargetName(tab.path ?? t('workbench.untitledMd'), 'epub'),
      'epub',
      exportStartDir(),
    );
    if (!target) return;
    editor.showToast(t('workbench.toast.exporting'), 'info');
    const html = isMhTab.value
      ? wangEngineRef.value?.getDisplayHtml?.() ?? tab.content
      : (await mdEngineRef.value?.getExportPreviewHtml?.()) ?? editor.previewHtml ?? '';
    const baseDir = tab.path?.replace(/[\\/][^\\/]*$/, '') || undefined;
    // ★ 转换模块点开导出才动态取（D4，同 doExportSingleMd）：DOMParser 分章 +
    //   图片字节内联链路（loadDocxAsset）不钉进首屏 chunk
    const { buildEpubPayload } = await import('../convert/mdToEpub');
    const { payload, imageFailed } = await buildEpubPayload(html, baseDir, options);
    const out = await exportEpub(payload, target);
    pet.notifyExport('EPUB');
    editor.showToast(
      t('export.epub.exported', { path: out, n: payload.chapters.length, m: payload.images.length }),
      'success',
    );
    if (imageFailed > 0) {
      editor.showToast(t('export.epub.imageFailed', { n: imageFailed }), 'info');
    }
  } catch (err) {
    editor.showToast(t('workbench.toast.exportFailed', { msg: err instanceof Error ? err.message : String(err) }), 'error');
  } finally {
    exportingWord.value = false;
  }
}

/** PDF 导出（2026-10-13；Edge 打印引擎版）：md → 导出宿主 innerHTML 快照；mh → getDisplayHtml() 显示态 HTML。
 *  两路 → buildPrintDocument 自包含化（样式/字体/图片全内联，复用 .mk-export-host 打印结构）
 *  → exportPdf（Rust 调系统 Edge headless --print-to-pdf：矢量文字型 PDF + CSS 完整保真 + 智能分页）。
 *  与 doExportWord 共用 exportingWord 互斥锁（同一任务级导出语义） */
async function doExportPdf() {
  const tab = tabs.activeTab;
  if (!tab || tabs.activeIsPreview) return;
  if (exportingWord.value) return;
  exportingWord.value = true;
  try {
    const target = await pickSaveTarget(
      t('toolbar.exportPdf'),
      exportTargetName(tab.path ?? t('workbench.untitledMd'), 'pdf'),
      'pdf',
      exportStartDir(),
    );
    if (!target) return;
    // 过渡提示：mermaid 渲染 + 样式/字体内联 + Edge 打印共数秒，先给 toast + 按钮 loading
    editor.showToast(t('workbench.toast.exporting'), 'info');
    let html: string;
    if (isMhTab.value) {
      html = wangEngineRef.value?.getDisplayHtml?.() ?? tab.content;
    } else {
      // md：等导出宿主渲染完成（mermaid/katex/图片）再取快照（与 Word 导出同链路）
      html = (await mdEngineRef.value?.getExportPreviewHtml?.()) ?? editor.previewHtml ?? '';
    }
    if (!html.trim()) {
      editor.showToast(t('workbench.toast.wordExportEmpty'), 'error');
      return;
    }
    const { buildPrintDocument } = await import('../convert/printDoc');
    const printDoc = await buildPrintDocument(html);
    const out = await exportPdf(printDoc, target);
    pet.notifyExport('PDF');
    editor.showToast(t('workbench.toast.exported', { path: out }), 'success');
  } catch (err) {
    editor.showToast(t('workbench.toast.exportFailed', { msg: err instanceof Error ? err.message : String(err) }), 'error');
  } finally {
    exportingWord.value = false;
  }
}

/** CSS 模板批量导出（功能组4-18）：入口只开弹窗——多选源文件 / CSS 模板 / 格式 /
 *  输出目录 / 串行进度全在 BatchExportDialog 内自管，运行态经 @busy 上抛占导出锁。
 *  「当前文档样式」= 活动 md 标签源码里内嵌的 <style> 块拼接（导出链路 extraCss
 *  原样注入、跨文档复用）；非 md 标签 / 无内嵌样式时为空串（弹窗内存为按钮置灰） */
const batchExport = ref({ visible: false, currentStyleCss: '' });

const BATCH_STYLE_RE = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;

function extractStyleBlocks(source: string): string {
  const parts: string[] = [];
  for (const m of source.matchAll(BATCH_STYLE_RE)) {
    const css = m[1].trim();
    if (css) parts.push(css);
  }
  return parts.join('\n');
}

function doBatchExport() {
  if (exportingWord.value) return;
  const tab = tabs.activeTab;
  const css =
    tab && !tabs.activeIsPreview && tab.kind === 'md'
      ? extractStyleBlocks(tab.content)
      : '';
  batchExport.value = { visible: true, currentStyleCss: css };
}

/** 批量运行态上抛 → 共用 exportingWord 导出互斥锁（运行中菜单导出组置灰） */
function onBatchExportBusy(v: boolean) {
  exportingWord.value = v;
}

/** 长图的 :root 变量：全局字号/字体写在 <html> 行内样式里，headless 文档的
 *  collectStyles 抓不到，必须显式带过去，否则按默认 13px 出图 */
function shotRootVars(): Record<string, string> {
  const cs = getComputedStyle(document.documentElement);
  const out: Record<string, string> = {};
  for (const name of ['--mk-font-size', '--mk-font-family', '--mk-text-font-family']) {
    const v = cs.getPropertyValue(name).trim();
    if (v) out[name] = v;
  }
  return out;
}

/** 导出长图（自适应当前内容版式宽度）：
 *  快照 → buildLongImageDocument（按内容列定宽 + 字号/字体变量 + 图片内联）
 *  → exportLongImage（Rust 侧 Edge headless 两趟：量高度、整页截图）。
 *  与 Word/PDF/HTML 共用 exportingWord 互斥锁 */
async function doExportLongImage() {
  const tab = tabs.activeTab;
  if (!tab || tabs.activeIsPreview) return;
  if (usesCodeEngine.value || isMarkupTab.value) {
    editor.showToast(t('workbench.toast.codeNoExport'), 'info');
    return;
  }
  if (exportingWord.value) return;
  exportingWord.value = true;
  try {
    const target = await pickSaveTarget(
      t('toolbar.exportLongImage'),
      exportTargetName(tab.path ?? t('workbench.untitledMd'), 'png'),
      'png',
      exportStartDir(),
    );
    if (!target) return;
    editor.showToast(t('workbench.toast.exporting'), 'info');
    let html: string;
    let measured: number;
    if (isMhTab.value) {
      html = wangEngineRef.value?.getDisplayHtml?.() ?? tab.content;
      measured = wangEngineRef.value?.getContentWidth?.() ?? 0;
    } else {
      html = (await mdEngineRef.value?.getExportPreviewHtml?.()) ?? editor.previewHtml ?? '';
      measured = mdEngineRef.value?.getContentWidth?.() ?? 0;
    }
    if (!html.trim()) {
      editor.showToast(t('workbench.toast.wordExportEmpty'), 'error');
      return;
    }
    const contentWidth = Math.min(1600, Math.max(420, measured || 940));
    const { buildLongImageDocument } = await import('../convert/longImage');
    const doc = await buildLongImageDocument(html, {
      kind: isMhTab.value ? 'mh' : 'md',
      contentWidth,
      title: tab.title,
      rootVars: shotRootVars(),
    });
    const out = await exportLongImage(doc.html, doc.width, target);
    pet.notifyExport('PNG');
    const extra =
      doc.failedImages > 0 ? `（${t('workbench.toast.wordImageFailed', { n: doc.failedImages })}）` : '';
    editor.showToast(
      `${t('workbench.toast.exported', { path: out })}${extra}`,
      doc.failedImages > 0 ? 'info' : 'success',
    );
  } catch (err) {
    editor.showToast(t('workbench.toast.exportFailed', { msg: err instanceof Error ? err.message : String(err) }), 'error');
  } finally {
    exportingWord.value = false;
  }
}

/** Word 反转入口（R3/R4）：直接打开转换操作页。
 *  弹窗内拖入/选择文件开始转换；激活标签为 docx 预览时由 source-path 预设直转。
 *  sourcePath 仅由 docx 预览栏「转为 Markdown 编辑」（importDocxAsMd）携带；
 *  菜单入口（openWordConvert）恒不预设，回落 activeTag 推断（既有行为）。
 *  并发守卫（V3）：转换进行中忽略二次触发并 toast */
const wordConvert = ref<{ visible: boolean; target: 'md' | 'mh'; sourcePath?: string }>({
  visible: false,
  target: 'md',
});
function openWordConvert(target: 'md' | 'mh') {
  if (wordConvert.value.visible) {
    editor.showToast(t('workbench.wordConvert.convertingBusy'), 'info');
    return;
  }
  // 显式清空预设源：防上次 importDocxAsMd 残留的 sourcePath 污染本次菜单入口
  wordConvert.value = { visible: true, target, sourcePath: undefined };
}

/** docx 预览栏「转为 Markdown 编辑」（功能组4-14）：预设源路径直转唤起弹窗，
 *  并发守卫与 openWordConvert 一致（V3：转换进行中忽略二次触发并 toast） */
function importDocxAsMd(path: string) {
  if (wordConvert.value.visible) {
    editor.showToast(t('workbench.wordConvert.convertingBusy'), 'info');
    return;
  }
  wordConvert.value = { visible: true, target: 'md', sourcePath: path };
  editor.showToast(t('workbench.wordImport.importing'), 'info');
}

async function doPrintPdf() {
  if (tabs.activeIsPreview) {
    editor.showToast(t('workbench.toast.previewNoPrint'), 'info');
    return;
  }
  // 代码 / HTML 标签不实现 exportPdf（无打印宿主），给出明确提示而非静默；.mh 引擎自带导出
  if (usesCodeEngine.value) {
    editor.showToast(t('workbench.toast.codeNoExport'), 'info');
    return;
  }
  // 打印 PDF：引擎内官方 ExportPDF 的 trigger（window.print + 官方 @media print 裁剪，
  // 打印范围 = #export-pdf-preview 导出预览体）。编辑/分栏/阅读三态通用。
  try {
    await engineRef.value?.exportPdf?.();
  } catch (err) {
    editor.showToast(t('workbench.toast.printFailed', { msg: err instanceof Error ? err.message : String(err) }), 'error');
  }
}

/** 编辑区右键菜单：引擎在 contextmenu 上报点击处载荷 → 组件唤起菜单；
 *  表格组回传 onTableOp（按光标执行行/列/规整），格式组回传 onFormatFromMenu（与快捷键同源分发），
 *  刷新转交 TabBar（脏确认与重读链路都在那边）。 */
const editorCtx = ref<EditorCtxPayload | null>(null);
/** 唤起菜单那一刻的全屏快照：菜单首项据此显示「全屏」或「退出全屏」。
 *  三处真相源不同（md 编辑/分栏在内核挂的 .md-editor-fullscreen、md 阅读态与 .mh 在引擎 ref、
 *  代码引擎与预览类在 store 的 pageFull），故按引擎各取各的，取一次即可——菜单项点完即收菜单。 */
const ctxPageFull = ref(false);
function onEditorContext(payload: EditorCtxPayload): void {
  ctxPageFull.value = editor.pageFull || engineRef.value?.isPageFullscreen?.() === true;
  editorCtx.value = payload;
}

/** ←/→ 同目录轮换：预览类（图片/PDF/Word/Excel）恒可用；文本类任何视图都可切，
 *  但焦点在正文编辑区时 onKeydown 放行——方向键归光标。编辑/分栏态点开预览、
 *  工具栏或空白处（编辑区失焦）后即可左右翻文件。 */
function siblingNavOn(): boolean {
  const tab = tabs.activeTab;
  if (!tab?.path || !settings.settings.siblingNav) return false;
  if (isPreviewKind(tab.kind)) return true;
  // 'text' 是旧会话快照遗留的 kind（新打开不再产生），按 code 处理
  return (
    tab.kind === 'md' ||
    tab.kind === 'mh' ||
    tab.kind === 'html' ||
    tab.kind === 'svg' ||
    tab.kind === 'code' ||
    tab.kind === 'text'
  );
}

const navPathKey = (p: string): string => p.replace(/\//g, '\\').toLowerCase();
const navSame = (a: string, b: string): boolean => a === b || navPathKey(a) === navPathKey(b);
const navDirOf = (p: string): string => p.replace(/[\\/][^\\/]*$/, '');

/** 列表按「目录 + 当前标签种类」缓存；目录内增删不实时——切到的文件不在列表里时重拉一次 */
let navCacheKey = '';
let navList: string[] = [];
let navBusy = false;

async function navSiblings(path: string, refresh = false): Promise<string[]> {
  const key = `${navDirOf(path)}\u0000${tabs.activeTab?.kind ?? ''}`;
  if (!refresh && key === navCacheKey) return navList;
  try {
    const list = await listSiblingFiles(path);
    navCacheKey = key;
    navList = list;
    return list;
  } catch {
    return []; // 失败不写缓存：下次按键重试（授权/瞬时 IO 问题恢复后仍能切）
  }
}

/** 沿用当前标签切到同族相邻文件（到头回绕），不新开标签；
 *  目标已开在别的标签里则直接激活，避免同路径两份。
 *  文本类要先读盘再落值；有未保存修改时不切，免得静默丢改动。 */
async function stepSibling(step: 1 | -1): Promise<void> {
  const tab = tabs.activeTab;
  if (!tab?.path || navBusy || !siblingNavOn()) return;
  navBusy = true;
  try {
    let list = await navSiblings(tab.path);
    let idx = list.findIndex((p) => navSame(p, tab.path!));
    if (idx < 0) {
      // 缓存里没有当前文件（刚被删/改名，或换了标签）：重拉一次再找
      list = await navSiblings(tab.path, true);
      idx = list.findIndex((p) => navSame(p, tab.path!));
    }
    if (idx < 0 || list.length < 2) return;
    const next = list[(idx + step + list.length) % list.length];
    if (navSame(next, tab.path)) return;
    const existing = tabs.tabs.find((t) => t.id !== tab.id && t.path && navSame(t.path, next));
    if (existing) {
      tabs.activate(existing.id);
      return;
    }
    if (isPreviewKind(tab.kind)) {
      // 预览类只换路径/标题：组件按新路径自取字节（模板 key 含 path，旧的在途加载随卸载作废）
      tabs.updateTab(tab.id, { path: next, title: baseName(next) });
      void syncTreeToActiveTab();
      return;
    }
    if (tab.isDirty) {
      editor.showToast(t('workbench.toast.siblingDirty'), 'info');
      return;
    }
    const file = await readFile(next);
    // 读盘期间标签可能已被切走/关闭：只在它仍是当前标签时落值
    if (tabs.activeTab?.id !== tab.id) return;
    tabs.updateTab(tab.id, {
      path: next,
      title: baseName(next),
      content: file.content,
      savedContent: file.content,
      isDirty: false,
      encoding: file.encoding,
      hadBom: file.hadBom,
      isUtf8: file.isUtf8,
      hadDecodeErrors: file.hadDecodeErrors,
      cursorLine: 1,
    });
    // 引擎常驻，滚动位置不会随换文档自己归零：下一份文档从头开始
    await nextTick();
    engineRef.value?.scrollToTop?.();
    void syncTreeToActiveTab();
  } catch (err) {
    editor.showToast(err instanceof Error ? err.message : String(err), 'error');
  } finally {
    navBusy = false;
  }
}

/** 帧内方向键（HtmlFrame 注入 / SvgFrame 同源监听）转成切换请求 */
function onFrameSiblingStep(step: 1 | -1): void {
  if (!siblingNavOn()) return;
  void stepSibling(step);
}

function onTableOp(op: 'insert' | TableOp): void {
  editorCtx.value = null;
  if (op === 'insert') {
    engineRef.value?.insertTable?.();
    engineRef.value?.focusEditor?.();
    return;
  }
  // 等宽对齐仅适用于窄表（菜单已置灰兜底）：宽表补列宽会撑出数百字符行，直接降级提示
  if (!engineRef.value?.tableOp?.(op)) {
    editor.showToast(t('workbench.toast.tableAlignUnavailable'), 'info');
    return;
  }
  engineRef.value?.focusEditor?.(); // 菜单项点完焦点在按钮上，交还编辑区才能接着打字
}

/** 右键「刷新」：收掉菜单后转交 TabBar——脏文档丢弃确认与 reloadTab 链路都在那里，避免复制一份 */
function onCtxRefresh(): void {
  editorCtx.value = null;
  tabBarRef.value?.reloadActive();
}

/** 右键「导出为图片」（SVG 预览窗格）：按当前「适应窗口」那一档的画幅栅格化成 PNG，
 *  再选保存位置并写盘。不给 HTML——那份跑在 opaque origin 沙箱里，父页取不到它的画面。 */
/** 导出 PNG 中（防重入）：连点会叠两个选择器，与 doExportWord 的 exportingWord 同策 */
const exportingPng = ref(false);

async function onCtxExportPng(): Promise<void> {
  editorCtx.value = null;
  const tab = tabs.activeTab;
  if (!tab || !svgFrameRef.value || exportingPng.value) return;
  exportingPng.value = true;
  try {
    let bytes: Uint8Array | null = null;
    try {
      bytes = await svgFrameRef.value.exportPng();
    } catch (err) {
      // 图里引用了外部位图 / 外链字体时 canvas 被判脏，toBlob 抛 SecurityError：同源策略，绕不过
      editor.showToast(
        t('workbench.toast.exportFailed', { msg: err instanceof Error ? err.message : String(err) }),
        'error',
      );
      return;
    }
    // 设计尺寸还没定出来（面板当时还没布局完）——不能闷着不响，那就又是"点了没反应"
    if (!bytes) {
      editor.showToast(t('workbench.toast.exportNotReady'), 'info');
      return;
    }
    const target = await pickSaveTarget(
      t('workbench.ctx.exportPng'),
      exportTargetName(tab.path ?? tab.title, 'png'),
      'png',
      exportStartDir(),
    );
    if (!target) return;
    const out = await exportPng(bytes, target);
    pet.notifyExport('PNG');
    editor.showToast(t('workbench.toast.exported', { path: out }), 'success');
  } catch (err) {
    editor.showToast(
      t('workbench.toast.exportFailed', { msg: err instanceof Error ? err.message : String(err) }),
      'error',
    );
  } finally {
    exportingPng.value = false;
  }
}

/** 右键图片预览「复制图片」：读字节 → png 原样交出去、其余先转 PNG → 写系统剪贴板，
 *  贴进 Word / 微信就是当截图用。失败一律报出来别闷着（剪贴板要前台焦点，被拦了就写清楚）。
 *  ★ 不复用面板里那个 `<img>`：它从 asset:// 加载，一进 canvas 就被判脏、toBlob 抛 SecurityError，
 *    所以走"读字节 → Blob → createImageBitmap"这条同源路，见 utils/clipboardImage.ts */
async function onCtxCopyImage(): Promise<void> {
  editorCtx.value = null;
  const path = tabs.activeTab?.path;
  if (!path) return;
  try {
    await copyImageFile(path);
    editor.showToast(t('workbench.toast.imageCopied'), 'success');
  } catch (err) {
    editor.showToast(
      t('workbench.toast.imageCopyFailed', { msg: err instanceof Error ? err.message : String(err) }),
      'error',
    );
  }
}

/** 右键「专注模式」：视图级开关，状态落设置文件（跨文档保持），点完即收菜单 */
function onToggleFocusMode(): void {
  editorCtx.value = null;
  const next = !settings.settings.focusMode;
  void settings.update({ focusMode: next });
  pet.noteFocusMode(next);
}

/** 右键「显示行号」：同上，切换只影响 engine-root 上的 class，不打断输入与撤销栈 */
function onToggleLineNumbers(): void {
  editorCtx.value = null;
  settings.update({ showLineNumbers: !settings.settings.showLineNumbers });
}

/** 右键「自动换行」：代码引擎重配一个 Compartment，光标与撤销栈都不动。
 *  默认关（长行横向滚动），且只给代码引擎——md 编辑窗格的换行由 md-editor-v3 恒开，
 *  这一项对 md/.mh 都不出现（见 EditorCtxMenu） */
function onToggleWordWrap(): void {
  editorCtx.value = null;
  settings.update({ codeLineWrap: !settings.settings.codeLineWrap });
}

/** 文件内查找（Ctrl+F 与代码页右键「搜索代码」共用一条链路：面板已开时=切到文件内模式） */
function openFileFind(): void {
  if (!tabs.activeTab) {
    editor.showToast(t('workbench.toast.openBeforeFind'), 'info');
    return;
  }
  hubMode.value = 'file';
  search.open();
}

/** 右键「搜索」：代码页的「搜索代码」与阅读态的「搜索」同一个入口（文案按上下文取） */
function onCtxSearch(): void {
  editorCtx.value = null;
  openFileFind();
}

/** 右键「复制代码」：选区优先、无选区取全文（口径在代码引擎的 copyScopeText） */
async function onCtxCopyCode(): Promise<void> {
  editorCtx.value = null;
  const text = engineRef.value?.copyScopeText?.() ?? '';
  if (!text) {
    editor.showToast(t('workbench.toast.codeEmpty'), 'info');
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    editor.showToast(t(isPlainTextTab.value ? 'workbench.toast.textCopied' : 'workbench.toast.codeCopied'), 'success');
  } catch {
    // WebView 剪贴板 API 被拒时给明确出路，别让人对着没反应的菜单猜
    editor.showToast(t('workbench.toast.clipboardBlocked', { k: modHint('C') }), 'error');
  }
}

/** 右键「粘贴代码」：剪贴板文本插到光标处，走 CM6 单事务 → Ctrl+Z 一步整体撤回 */
async function onCtxPasteCode(): Promise<void> {
  editorCtx.value = null;
  // 锁定阅读（坑 2）：粘贴属于改文档操作，前置拦截——CM 过滤器只会静默丢弃不报错
  if (!engineEditable()) return;
  let text = '';
  try {
    text = await navigator.clipboard.readText();
  } catch {
    editor.showToast(t('workbench.toast.clipboardBlocked', { k: modHint('V') }), 'error');
    return;
  }
  if (!text) {
    editor.showToast(t('workbench.toast.clipboardEmpty'), 'info');
    return;
  }
  engineRef.value?.insert(text);
}

// ---------------------------------------------------------------------------
// 段落级操作（功能组1-4）：行侧手柄 / Ctrl+Shift+↑↓D 快捷键已在引擎内闭环，
// 本层接管三件事——① 阅读态/分栏预览侧的段落源码浮窗（引擎 show/hideParaSource 事件）；
// ② 右键菜单「上移/下移/复制段落」分发（与快捷键同源动作）；③ 浮窗上的复制/跳编辑。
// ---------------------------------------------------------------------------

/** 当前浮窗载荷：null = 收起。引擎侧 hideParaSource 无载荷也连发，故先判空省事 */
const paraSource = ref<ParaSourcePayload | null>(null);
/** 指针已进入浮窗：屏蔽延迟收起，允许从正文块滑进浮窗继续看 */
const paraKeep = ref(false);
/** 离开块后的延迟收起计时器（180ms：块 → 浮窗之间的过渡空隙不掉线） */
let paraHideTimer: number | undefined;

function cancelParaHide(): void {
  if (paraHideTimer !== undefined) {
    clearTimeout(paraHideTimer);
    paraHideTimer = undefined;
  }
}

/** 引擎上报段落源码切片（悬停正文块）：立即换载荷，浮窗组件自行量尺寸定位 */
function onParaShow(p: ParaSourcePayload): void {
  cancelParaHide();
  paraSource.value = p;
}

/** 引擎上报离开正文块：延迟收起，给指针滑向浮窗留过渡时间 */
function onParaHide(): void {
  if (!paraSource.value) return;
  cancelParaHide();
  paraHideTimer = window.setTimeout(() => {
    paraHideTimer = undefined;
    if (!paraKeep.value) paraSource.value = null;
  }, 180);
}

/** 指针进入浮窗：保持显示并取消待收起 */
function onParaKeep(): void {
  paraKeep.value = true;
  cancelParaHide();
}

/** 指针离开浮窗：与离开正文块同待遇，重新走延迟收起 */
function onParaClose(): void {
  paraKeep.value = false;
  onParaHide();
}

/** 浮窗「复制源码」：与右键「复制代码/复制全文」同一条剪贴板链路与提示口径 */
async function onParaCopy(source: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(source);
    editor.showToast(t('editor.paragraph.copied'), 'success');
  } catch {
    // WebView 剪贴板 API 被拒时给明确出路，别让人对着没反应的按钮猜
    editor.showToast(t('workbench.toast.clipboardBlocked', { k: modHint('C') }), 'error');
  }
}

/** 浮窗「跳到该段编辑」：先收浮窗，切编辑态后等布局就绪（nextTick + rAF）再按行定位
 *  （scrollToLine 直达；cancelScrollRestore 先行让位，与 gotoLine 同节奏） */
function onParaJump(line: number): void {
  paraSource.value = null;
  paraKeep.value = false;
  cancelParaHide();
  if (editor.mode !== 'edit') setMode('edit');
  void nextTick(() => {
    requestAnimationFrame(() => {
      cancelScrollRestore();
      engineRef.value?.scrollToLine(line);
    });
  });
}

// ---------------------------------------------------------------------------
// Wiki 链接（功能组2-10 · 坑 15）：本层接管四件事——
// ① 点击打开：与渲染同一纯函数（resolveWikiTarget）重解析（单一真相源），
//    断链则走确认对话框复用 ws.createEntry 新建流程；
// ② 悬停浮窗：授权检查（工作区 / 当前文档同级目录）→ 读前 2000 字符 → 粗渲染；
// ③ 优先级 ④：无工作区时以当前文档同级目录清单喂给同一纯函数；
// ④ 索引注入：ws.tree 扁平化 .md 列表写入渲染上下文（引擎注入 docPath，此处补 files）。
// ---------------------------------------------------------------------------
/** 工作区 .md 全量索引（树序）；重名解析与 CM 补全共用 */
const wikiFiles = computed(() => buildWikiFileIndex(ws.tree));
watch(
  wikiFiles,
  (f) => setWikiRenderContext({ files: f }),
  { immediate: true },
);

/** 悬停浮窗状态：payload=null 收起；preview 由异步读取填充 */
const wikiHover = ref<WikiHoverPayload | null>(null);
const wikiPreview = ref<WikiPreviewState | null>(null);
const wikiKeep = ref(false);
let wikiHideTimer: number | undefined;

function cancelWikiHide(): void {
  if (wikiHideTimer !== undefined) {
    clearTimeout(wikiHideTimer);
    wikiHideTimer = undefined;
  }
}

function closeWikiPopoverNow(): void {
  cancelWikiHide();
  wikiHover.value = null;
  wikiPreview.value = null;
  wikiKeep.value = false;
}

/** 无工作区时的可检索范围（优先级 ④）：当前文档同级目录 .md 清单 */
async function siblingMdFiles(docPath: string): Promise<string[]> {
  try {
    const siblings = await listSiblingFiles(docPath);
    const dir = parentDirOf(docPath);
    return siblings.filter((n) => /\.md$/i.test(n)).map((n) => joinPath(dir, n));
  } catch {
    return [];
  }
}

/** 点击 wiki 链接：重解析 → 命中即打开（带锚点直达标题）；断链 → 确认新建 */
async function onOpenWiki(target: string, anchor: string): Promise<void> {
  closeWikiPopoverNow();
  const docPath = activeDocPath.value;
  let files = wikiFiles.value;
  if (files.length === 0 && docPath) files = await siblingMdFiles(docPath);
  const res = resolveWikiTarget(target, docPath, files);
  if (res.found && res.path) {
    const tab = await openFilePath(res.path);
    if (tab && anchor) jumpToWikiAnchor(anchor);
    return;
  }
  askCreateWiki(target);
}

/** 锚点直达：大纲文本精确匹配（trim + 大小写不敏感）；新开文档渲染晚于本帧，
 *  双帧 + 400ms 幂等重试兜底（scrollToLine 无副作用，重复调用无害） */
function jumpToWikiAnchor(anchor: string): void {
  const tab = tabs.activeTab;
  if (!tab) return;
  const key = anchor.trim().toLowerCase();
  const hit = extractOutline(tab.content).find((o) => o.text.trim().toLowerCase() === key);
  if (!hit) {
    editor.showToast(t('workbench.wiki.anchorMissing', { name: anchor }), 'error');
    return;
  }
  const attempt = (): void => {
    cancelScrollRestore();
    engineRef.value?.scrollToLine(hit.line, hit.index);
  };
  void nextTick(() => requestAnimationFrame(attempt));
  window.setTimeout(attempt, 400);
}

/** 断链新建确认（坑 15）：复用 ws.createEntry（与左侧树新建同链路） */
const wikiCreate = reactive({ visible: false, target: '', dir: '' });

function askCreateWiki(target: string): void {
  const docPath = activeDocPath.value;
  const dir = docPath ? parentDirOf(docPath) : ws.root || '';
  if (!dir) {
    editor.showToast(t('workbench.wiki.noDir'), 'error');
    return;
  }
  // 越权相对段不提供新建（与 resolveWikiTarget 的拒绝口径一致）
  if (target.split(/[\\/]/).includes('..')) {
    editor.showToast(t('workbench.wiki.noDir'), 'error');
    return;
  }
  wikiCreate.target = target;
  wikiCreate.dir = dir;
  wikiCreate.visible = true;
}

async function onWikiCreateConfirm(): Promise<void> {
  wikiCreate.visible = false;
  const segs = wikiCreate.target.split(/[\\/]/).filter(Boolean);
  const name = `${segs[segs.length - 1].replace(/\.md$/i, '')}.md`;
  // 带路径段的目标：在前缀目录下建（目录不存在由后端报错 → 轻提示）；裸名建在当前文档目录
  const parent =
    segs.length > 1 ? joinRelPath(wikiCreate.dir, segs.slice(0, -1).join('/')) : wikiCreate.dir;
  try {
    const node = await ws.createEntry(parent, name, 'file');
    editor.showToast(t('workbench.wiki.created', { name }), 'success');
    await openFilePath(node.path, 'edit');
  } catch (err) {
    editor.showToast(t('workbench.wiki.createFail', { msg: err instanceof Error ? err.message : String(err) }), 'error');
  }
}

/** 悬停上报：先给 loading 态，授权检查通过才读取（坑 15：不在授权区不发请求） */
function onWikiHover(p: WikiHoverPayload): void {
  cancelWikiHide();
  wikiHover.value = p;
  wikiPreview.value = p.broken ? { kind: 'broken' } : { kind: 'loading' };
  if (p.broken) return;
  const docPath = activeDocPath.value;
  void (async () => {
    let files = wikiFiles.value;
    if (files.length === 0 && docPath) files = await siblingMdFiles(docPath);
    const res = resolveWikiTarget(p.target, docPath, files);
    if (!res.found || !res.path) {
      if (wikiHover.value === p) wikiPreview.value = { kind: 'broken' };
      return;
    }
    // 授权区 = 工作区内 或 当前文档同级目录内（单文件打开模式）
    const docDir = docPath ? parentDirOf(docPath) : null;
    const allowed =
      (!!ws.root && isPathInside(ws.root, res.path)) || (docDir != null && isPathInside(docDir, res.path));
    if (!allowed) {
      if (wikiHover.value === p) wikiPreview.value = { kind: 'denied' };
      return;
    }
    try {
      const fc = await readFile(res.path);
      if (wikiHover.value !== p) return; // 竞态：载荷已换 / 已收起
      const r = renderWikiSummary(fc.content.slice(0, WIKI_PREVIEW_LIMIT));
      wikiPreview.value = { kind: 'ok', html: r.html, truncated: r.truncated };
    } catch {
      if (wikiHover.value === p) wikiPreview.value = { kind: 'denied' };
    }
  })();
}

/** 引擎请求收起：180ms 延迟（与段落浮窗同节奏），给指针滑向浮窗的过渡时间 */
function onWikiHide(): void {
  if (!wikiHover.value) return;
  cancelWikiHide();
  wikiHideTimer = window.setTimeout(() => {
    wikiHideTimer = undefined;
    if (!wikiKeep.value) closeWikiPopoverNow();
  }, 180);
}

function onWikiKeep(): void {
  wikiKeep.value = true;
  cancelWikiHide();
}

function onWikiClose(): void {
  wikiKeep.value = false;
  onWikiHide();
}

onBeforeUnmount(() => closeWikiPopoverNow());

/** 右键「上移/下移段落」：先收菜单 → 引擎门禁（锁定阅读/阅读态在 engineEditable 内拦截）
 *  → 引擎单事务整块移动。失败静默：菜单项只在编辑态出现，块已在边界时的可见无反应即自解释 */
function onCtxParagraphMove(dir: 'up' | 'down'): void {
  editorCtx.value = null;
  if (!engineEditable()) return;
  mdEngineRef.value?.moveParagraph?.(dir);
}

/** 右键「复制段落」：同上链路；失败（光标不在段落块内等）同样静默 */
function onCtxParagraphDuplicate(): void {
  editorCtx.value = null;
  if (!engineEditable()) return;
  mdEngineRef.value?.duplicateParagraph?.();
}

/** 右键「复制全文」（阅读态 / .mh 编辑态）：取文口径在引擎——md 给 Markdown 源码（粘出去仍可编辑），
 *  .mh 给渲染后的纯文本（HTML 源码对读者没用）。选区复制不必给：只读正文本就能直接选中，Ctrl+C 是原生的。
 *  md 编辑/分栏态走下面那条 onCtxCopyAs 的飞窗，这里同时兼任飞窗第一项「复制原文」 */
async function onCtxCopyAll(): Promise<void> {
  editorCtx.value = null;
  const text = engineRef.value?.copyAllText?.() ?? '';
  if (!text) {
    editor.showToast(t('workbench.toast.codeEmpty'), 'info');
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    editor.showToast(t('workbench.toast.docCopied'), 'success');
  } catch {
    editor.showToast(t('workbench.toast.clipboardBlocked', { k: modHint('C') }), 'error');
  }
}

/**
 * 右键「复制为公众号 / 知乎」：渲染快照 → 目标平台富文本 → 双口味剪贴板。
 * 两件事必须说清楚，否则用户会以为「复制成功了但正文少了东西」：
 * 本地图片平台取不到（asset://），图表/公式在平台编辑器里也留不住（内联 svg 与 MathML 被剥），
 * 转换层把它们降级成占位与源码，这里按计数把降级结果写进提示语。
 */
async function onCtxCopyAs(target: CopyTarget): Promise<void> {
  editorCtx.value = null;
  // 这一档只给 md 引擎（菜单侧 showCopyAs 同判据），其余引擎没有这个方法就没有富文本可出
  const engine = engineRef.value;
  if (!engine?.getCopyPreviewHtml) return;
  try {
    const snapshot = await engine.getCopyPreviewHtml();
    const res = buildCopyHtml(snapshot, target);
    if (!res.text.trim()) {
      editor.showToast(t('workbench.toast.codeEmpty'), 'info');
      return;
    }
    await writeClipboardHtml(res.html, res.text);
    const notes: string[] = [];
    if (res.droppedImages) notes.push(t('workbench.toast.copyImageSkipped', { n: res.droppedImages }));
    if (res.chartSources) notes.push(t('workbench.toast.copyChartSource', { n: res.chartSources }));
    if (res.mathSources) notes.push(t('workbench.toast.copyMathSource', { n: res.mathSources }));
    const base = t(target === 'wechat' ? 'workbench.toast.copiedWechat' : 'workbench.toast.copiedZhihu');
    editor.showToast(notes.length ? `${base}（${notes.join('；')}）` : base, 'success');
  } catch (err) {
    // 剪贴板被拒与渲染快照没就位是两回事：前者给 Ctrl+C 出路，后者照实说（与导出 Word 同一口径）
    const msg = err instanceof Error ? err.message : String(err);
    editor.showToast(
      msg === CLIPBOARD_UNAVAILABLE
        ? t('workbench.toast.clipboardBlocked', { k: modHint('C') })
        : t('workbench.toast.exportFailed', { msg }),
      'error',
    );
  } finally {
    engineRef.value?.focusEditor?.(); // 菜单点完焦点交还编辑区，能接着打字
  }
}

/** 右键「编辑 / 分栏」（阅读态）：模式真相源在本层，与 Alt+E / Alt+W 同一套 setMode（含 .mh 禁分栏的守卫） */
function onCtxMode(mode: EditorMode): void {
  editorCtx.value = null;
  setMode(mode);
}

/** 右键「版式」：写设置的 readLayout，与设置面板「内容版式」同一字段；只改 CSS 变量，不重建编辑器。
 *  顺手清零「每行字数」：档位与按字数覆写互斥，点档位即回跟随（同设置面板选档行为） */
function onCtxLayout(layout: ReadLayout): void {
  editorCtx.value = null;
  // 文件夹独立外观（F25）：条目存在时改写工作区覆盖项（与 changeFont 同构）——
  // 引擎绑定走 effAppearance，条目会盖住全局值，写全局等于界面纹丝不动；
  // F23「点档位归零每行字数」语义在条目内同样成立
  if (wsFolderEntry.value) void settings.applyFolderAppearance({ readLayout: layout, charsPerLine: 0 });
  else void settings.update({ readLayout: layout, charsPerLine: 0 });
}

/** 右键「预览主题」：md 预览窗格专用，与设置面板「预览主题」同一字段，写进设置跨重启保持。
 *  主题只是给 .md-editor-preview 换主题类，改完当帧生效（引擎 watch 会顺势重测行高） */
function onCtxPreviewTheme(theme: string): void {
  editorCtx.value = null;
  // 文件夹独立外观（F25）：条目存在时改写工作区覆盖项，理由同 onCtxLayout
  if (wsFolderEntry.value) void settings.applyFolderAppearance({ previewTheme: theme });
  else void settings.update({ previewTheme: theme });
}

/** 右键「预览工具条」三档：图片 / HTML / SVG 共用这一份状态，写进设置跨重启保持。
 *  切到 hidden 后浮块连 hover 都不出、Tab 也够不到——唯一的出口就是这条菜单，
 *  所以图片预览面板也接进了同一套右键（见 ImagePreview 根节点的 contextmenu） */
function onCtxBarMode(mode: PreviewBarMode): void {
  editorCtx.value = null;
  void settings.update({ previewBarMode: mode });
}

/** 右键「回到默认位置」：与浮块上双击空白处同一条落位口径（都取 DEFAULT_SETTINGS） */
function onCtxBarReset(): void {
  editorCtx.value = null;
  void settings.update({
    previewBarX: DEFAULT_SETTINGS.previewBarX,
    previewBarBottom: DEFAULT_SETTINGS.previewBarBottom,
  });
}

/** 右键「格式化」（SVG 源码）：动作与 Ctrl+Shift+F 同一个 beautifyActive */
function onCtxFormatMarkup(): void {
  editorCtx.value = null;
  beautifyActive();
}

// ---------- 快捷键 ----------
/** CM6 编辑器是否持有焦点（v7 内核 = .cm-editor.cm-focused；CM5 的 .CodeMirror-focused 类已不存在） */
const isEditorFocused = () => !!document.querySelector('.cm-editor.cm-focused');

/** 格式类快捷键可编辑前提：文本/HTML 标签 + 非阅读态（MdEditor 已挂载）；阅读态/锁定阅读态给出明确提示 */
function engineEditable(): boolean {
  if (!tabs.activeTab || tabs.activeIsPreview) return false;
  // 锁定阅读（坑 2）：锁定期一切改文档动作在此前置拦截，给锁定专属提示
  // （格式快捷键、右键格式项、右键粘贴代码共用这道门；锁定 code 标签 mode='edit' 也在此被拦下）
  if (tabs.activeTab.readLocked) {
    editor.showToast(t('workbench.toast.readLocked'), 'info');
    return false;
  }
  if (editor.mode === 'read') {
    editor.showToast(t('workbench.toast.readonlyMode'), 'info');
    return false;
  }
  return true;
}

/**
 * 格式类快捷键分发（返回 true = 事件已消费）。
 * 焦点在编辑器内：Ctrl+B/I、Ctrl+1~6、Ctrl+Shift+C 由内核 keymap 原生处理——此时绝不能
 * preventDefault（CM6 runHandlers 见 defaultPrevented 即跳过，拦了反而无响应），直接放行。
 * 焦点在外：内核 keymap 只监听 CM 自身 DOM，按键会落空——由应用层接管，经引擎写入同一保存链路。
 * 特例：Ctrl+K 内核无绑定（内核链接键是 Ctrl+L）；Ctrl+Shift+I 内核走上传弹窗——两者统一由应用层处理，
 * 保证行为与设置面板说明一致。
 */
/** 执行格式动作：右键菜单与快捷键共用这一条分发。
 *  包裹型走内核 insert（无选区补占位文本），标题与块级走引擎逐行改写。
 *  id 归属用 in 判定，末支即块级档（引用/无序/有序/任务/正文）。
 *  refocus 仅菜单路径开启：键盘路径原先不动焦点，Ctrl+B 落在搜索框等处时不该被抢走 */
function runFormat(id: FormatId, refocus = false): void {
  if (!engineEditable()) return;
  const engine = engineRef.value;
  if (id in WRAP_ACTIONS) {
    const wrap = WRAP_ACTIONS[id as WrapActionId];
    // 有选区 → 包裹选区；无选区且所在行非空 → 包裹整行；空行 → 补示例文字（引擎已把示例置于选中态）
    engine?.wrapSelection?.(wrap.prefix, wrap.suffix, t(wrap.placeholderKey));
  } else if (id in HEADING_LEVELS) {
    engine?.setHeading?.(HEADING_LEVELS[id as HeadingId], t(HEADING_EXAMPLE_KEY));
  } else {
    const exampleKey = BLOCK_EXAMPLE_KEYS[id as BlockFormatKind];
    engine?.setBlockFormat?.(id as BlockFormatKind, exampleKey ? t(exampleKey) : undefined);
  }
  if (refocus) engine?.focusEditor?.();
}

/** 右键菜单格式项：执行后把焦点还给编辑区 */
function onFormatFromMenu(id: FormatId): void {
  runFormat(id, true);
}

function handleFormatShortcut(e: KeyboardEvent, k: string): boolean {
  // 代码 / HTML / 富文本标签：格式键全部交还内核/浏览器，不做 Markdown 包裹（防止把源码包进 ** 等）
  if (usesCodeEngine.value || isMhTab.value) return false;
  const kernelBound =
    (!e.shiftKey && (k === 'b' || k === 'i' || (k >= '1' && k <= '6'))) ||
    (e.shiftKey && k === 'c');
  if (kernelBound && isEditorFocused()) return false;

  const run = (id: FormatId): true => {
    e.preventDefault();
    runFormat(id);
    return true;
  };
  if (!e.shiftKey) {
    if (k === 'b') return run('bold');
    if (k === 'i') return run('italic');
    if (k === 'k') return run('link');
    if (k >= '1' && k <= '6') return run(`h${k}` as HeadingId);
  } else {
    if (k === 'c') return run('codeBlock');
    if (k === 'i') return run('image');
  }
  return false;
}

/** 重载界面：白板 / 界面卡死时的逃生口。
 *  先把脏草稿刷进会话快照再 reload——不 flush 的话，防抖 800ms 还没落盘的编辑会在
 *  重载后丢失（热恢复读的正是这份快照）。快照失败也照样重载：卡死的界面更难忍。 */
async function reloadWindow(): Promise<void> {
  try {
    await flushSessionSnapshot();
  } catch {
    /* 忽略：继续重载 */
  }
  window.location.reload();
}

// ---------- 码猫陪伴（编辑器浮层位） ----------
const pet = usePetStore();

/** 把当前文档上下文喂给 petStore：表情、悬停文案、阅读/保存提示全靠这一份。
 *  watch 的 getter 只读原始值，setContext 只写 pet 自己的状态，不会自激 */
watch(
  () => [
    tabs.activeId,
    tabs.activeTab?.title,
    tabs.activeTab?.path,
    tabs.activeTab?.isDirty,
    editor.mode,
    settings.settings.autoSave,
    editor.wordCount,
    editor.activeHeading,
  ],
  () => {
    const tab = tabs.activeTab;
    pet.setContext({
      tabId: tab?.id ?? '',
      hasDoc: !!tab && !tabs.activeIsPreview,
      name: tab?.title ?? '',
      path: tab?.path ?? '',
      mode: editor.mode,
      dirty: !!tab?.isDirty,
      autoSave: settings.settings.autoSave,
      hasPath: !!tab?.path,
      wordCount: editor.wordCount,
      heading: editor.outline[editor.activeHeading]?.text ?? '',
    });
  },
  { immediate: true },
);
/** 有弹窗/浮层占据注意力时猫闭嘴：不抢设置面板、搜索、确认框的焦点 */
const petBlocked = computed(
  () =>
    showSettings.value ||
    search.visible ||
    wordConvert.value.visible ||
    closeConfirm.value.visible ||
    wsSwitch.value.visible ||
    wsCreate.value.visible ||
    folderPicker.value.visible ||
    filePicker.visible ||
    batchExport.value.visible ||
    wsRemoveAll.value ||
    !!externalConflict.value,
);
watch(petBlocked, (v) => pet.setBlocked(v), { immediate: true });

/** 标签数第一次到 3 个时提一次 Ctrl+Tab；old=0 是启动时的整批恢复，不算用户操作 */
watch(
  () => tabs.tabs.length,
  (n, old) => {
    if (old > 0 && n > old) pet.notifyTabs(n);
  },
);
/** 页面全屏（md/.mh 内核层或 .editor-area 层）：进入时提一次 F11 / Esc */
const pageFullAny = computed(() => editor.pageFull || mdPageFull.value || mhPageFull.value);
watch(pageFullAny, (on) => {
  if (on) pet.notifyFullscreen();
});

/** 码猫说要回顶：优先走引擎自带缓动（与右下角回顶钮同一手感） */
function petBackToTop() {
  const eng = engineRef.value;
  if (eng?.smoothBackToTop) eng.smoothBackToTop();
  else eng?.scrollToTop?.();
  pet.noteBackTop();
}

/** 编辑器里双击码猫：阅读态回顶，写作/分栏态切专注模式 */
function onPetPrimary() {
  if (!tabs.activeTab || tabs.activeIsPreview) return;
  if (editor.mode === 'read') petBackToTop();
  else onToggleFocusMode();
}

function onPetAction(action: 'focus' | 'top' | 'settings') {
  if (action === 'focus') onToggleFocusMode();
  else if (action === 'top') petBackToTop();
  else openSettings('actions');
}

// ---------- 命令面板（功能清单#21）：命令数据面与动作闭包在同一处注册，杜绝两表漂移 ----------
// 动作全部复用本组件既有函数（与对应快捷键/菜单同一链路，零重复逻辑）；导出类自带
// exportingWord 锁与标签类型检查，关标签类内部走脏页确认，无需在此二次判可用性。
// keywords = 拼音首字母 + 英文同义词，手动声明（零依赖，不引拼音库）。
const commandEntries: { item: CommandItem; run: () => void }[] = [
  // —— 文件 ——
  { item: { id: 'newDoc', group: 'file', labelKey: 'cmd.newDoc', keywords: 'xjwd new doc create' },
    run: () => newFromTemplate(TEMPLATES[0]) }, // 复用 newFromTemplate（Ctrl+N 同链路）
  { item: { id: 'newMdKernel', group: 'file', labelKey: 'cmd.newMdKernel', keywords: 'xjmd md doc markdown kernel' },
    run: () => newKernelFile('md') }, // 复用 newKernelFile（工具栏「新建内核」同链路）
  { item: { id: 'newMhKernel', group: 'file', labelKey: 'cmd.newMhKernel', keywords: 'xjmh mh doc markhtml kernel' },
    run: () => newKernelFile('mh') }, // 复用 newKernelFile（工具栏「新建内核」同链路）
  { item: { id: 'newCodeFile', group: 'file', labelKey: 'cmd.newCodeFile', keywords: 'xjdmwj code file txt new' },
    run: () => newCodeFile() }, // 复用 newCodeFile（工具栏「新建代码文件」同链路）
  { item: { id: 'openFile', group: 'file', labelKey: 'cmd.openFile', keywords: 'dkwj open file' },
    run: () => void openFileByDialog() }, // 复用 openFileByDialog（Ctrl+O 同链路）
  { item: { id: 'openWorkspace', group: 'file', labelKey: 'cmd.openWorkspace', keywords: 'dkgzq open workspace folder' },
    run: () => openWorkspace() }, // 复用 openWorkspace（Ctrl+Shift+O 同链路）
  { item: { id: 'newWorkspace', group: 'file', labelKey: 'cmd.newWorkspace', keywords: 'xjgzq new workspace create' },
    run: () => void createWorkspace() }, // 复用 createWorkspace（Ctrl+Shift+N 同链路）
  { item: { id: 'save', group: 'file', labelKey: 'cmd.save', keywords: 'bc save' },
    run: () => void saveActive() }, // 复用 saveActive（Ctrl+S 同链路）
  { item: { id: 'saveAs', group: 'file', labelKey: 'cmd.saveAs', keywords: 'lcw save as' },
    run: () => void saveActiveAs() }, // 复用 saveActiveAs（工具栏「另存为」同链路）
  { item: { id: 'closeTab', group: 'file', labelKey: 'cmd.closeTab', keywords: 'gbbq close tab' },
    run: () => { if (tabs.activeTab) void requestCloseTab(tabs.activeTab.id); } }, // 复用 requestCloseTab（Ctrl+W 同链路）
  { item: { id: 'closeAllTabs', group: 'file', labelKey: 'cmd.closeAllTabs', keywords: 'gbqbbq close all tabs' },
    run: () => { if (tabs.tabs.length > 0) void requestCloseBatch(tabs.tabs.map((tab) => tab.id)); } }, // 复用 requestCloseBatch（Ctrl+Shift+W 同链路）
  { item: { id: 'history', group: 'file', labelKey: 'cmd.history', keywords: 'bbbs version history' },
    run: openHistory },
  { item: { id: 'fleeting', group: 'file', labelKey: 'cmd.fleeting', keywords: 'sl fleeting note quick capture' },
    run: () => { fleetingVisible.value = true; } }, // 复用 fleetingVisible 开关（工具栏「闪念」同链路）
  { item: { id: 'wordToMd', group: 'file', labelKey: 'cmd.wordToMd', keywords: 'wordzmd word md convert import' },
    run: () => openWordConvert('md') }, // 复用 openWordConvert（Ctrl+Shift+M 同链路）
  { item: { id: 'wordToMh', group: 'file', labelKey: 'cmd.wordToMh', keywords: 'wordzmh word mh convert import' },
    run: () => openWordConvert('mh') }, // 复用 openWordConvert（Ctrl+Shift+H 同链路）
  // —— 视图 ——
  { item: { id: 'modeEdit', group: 'view', labelKey: 'cmd.modeEdit', keywords: 'bsms edit mode' },
    run: () => setMode('edit') }, // 复用 setMode（Alt+E / 工具栏模式切换同链路）
  { item: { id: 'modeSplit', group: 'view', labelKey: 'cmd.modeSplit', keywords: 'flms split mode' },
    run: () => setMode('split') }, // 复用 setMode（Alt+W 同链路）
  { item: { id: 'modeRead', group: 'view', labelKey: 'cmd.modeRead', keywords: 'ydms read mode' },
    run: () => setMode('read') }, // 复用 setMode（Alt+R 同链路）
  { item: { id: 'focusMode', group: 'view', labelKey: 'cmd.focusMode', keywords: 'zzms focus zen' },
    run: () => onToggleFocusMode() }, // 复用 onToggleFocusMode（工具栏专注模式同链路）
  { item: { id: 'typewriter', group: 'view', labelKey: 'cmd.typewriter', keywords: 'dzj typewriter mode' },
    run: () => { void settings.update({ typewriterMode: !settings.settings.typewriterMode }); } }, // 复用 settings.update（Toolbar 打字机开关同一调用）
  { item: { id: 'readLock', group: 'view', labelKey: 'cmd.readLock', keywords: 'sdyd read lock' },
    run: () => toggleReadLock() }, // 复用 toggleReadLock（工具栏锁定阅读同链路）
  { item: { id: 'lineNumbers', group: 'view', labelKey: 'cmd.lineNumbers', keywords: 'xshh line numbers show' },
    run: () => onToggleLineNumbers() }, // 复用 onToggleLineNumbers（编辑器右键菜单同链路）
  { item: { id: 'wordWrap', group: 'view', labelKey: 'cmd.wordWrap', keywords: 'zdhx word wrap' },
    run: () => onToggleWordWrap() }, // 复用 onToggleWordWrap（编辑器右键菜单同链路）
  { item: { id: 'foldAll', group: 'view', labelKey: 'cmd.foldAll', keywords: 'zdqbbt fold collapse headings' },
    run: () => onFoldAllHeadings() }, // 复用 onFoldAllHeadings（大纲面板「折叠全部」同链路）
  { item: { id: 'unfoldAll', group: 'view', labelKey: 'cmd.unfoldAll', keywords: 'zkqbbt unfold expand headings' },
    run: () => onUnfoldAllHeadings() }, // 复用 onUnfoldAllHeadings（大纲面板「展开全部」同链路）
  { item: { id: 'toggleSidebar', group: 'view', labelKey: 'cmd.toggleSidebar', keywords: 'cl sidebar toggle tree workbench' },
    run: () => toggleSidebar() }, // 复用 toggleSidebar（Ctrl+Tab / 工具栏同链路）
  { item: { id: 'fullscreen', group: 'view', labelKey: 'cmd.fullscreen', keywords: 'qp fullscreen' },
    run: () => toggleFullscreen() }, // 复用 toggleFullscreen（F11 / 工具栏全屏同链路）
  // —— 查找 ——
  { item: { id: 'fileFind', group: 'find', labelKey: 'cmd.fileFind', keywords: 'wjc find file document search' },
    run: () => openFileFind() }, // 复用 openFileFind（Ctrl+F 同链路）
  { item: { id: 'globalSearch', group: 'find', labelKey: 'cmd.globalSearch', keywords: 'qjss global search grep all' },
    run: () => { hubMode.value = 'global'; search.open(); } }, // 复用 search.open 全局搜索（Ctrl+P 同链路）
  { item: { id: 'tabSearch', group: 'find', labelKey: 'cmd.tabSearch', keywords: 'ssbq search tabs tabbar' },
    run: () => { showTabSearch.value = true; } }, // 复用 showTabSearch 开关（TabBar 搜索按钮同链路）
  // —— 编辑 ——
  { item: { id: 'beautify', group: 'edit', labelKey: 'cmd.beautify', keywords: 'mhmd beautify format markdown' },
    run: () => beautifyActive() }, // 复用 beautifyActive（Ctrl+Shift+F 同链路）
  // —— 导出 ——
  { item: { id: 'exportHtml', group: 'export', labelKey: 'cmd.exportHtml', keywords: 'dchtml export html' },
    run: () => void doExportHtml() }, // 复用 doExportHtml（工具栏导出 HTML 同链路）
  { item: { id: 'exportWord', group: 'export', labelKey: 'cmd.exportWord', keywords: 'dcword export word docx' },
    run: () => void doExportWord() }, // 复用 doExportWord（工具栏导出 Word 同链路）
  { item: { id: 'exportSingleMd', group: 'export', labelKey: 'cmd.exportSingleMd', keywords: 'dcwjmd export single markdown bundle' },
    run: () => void doExportSingleMd() }, // 复用 doExportSingleMd（工具栏同链路）
  { item: { id: 'exportEpub', group: 'export', labelKey: 'cmd.exportEpub', keywords: 'dcepub export epub ebook' },
    run: () => doExportEpub() }, // 复用 doExportEpub（打开 EPUB 元信息弹窗，工具栏同链路）
  { item: { id: 'batchExport', group: 'export', labelKey: 'cmd.batchExport', keywords: 'pldc batch export css templates' },
    run: () => doBatchExport() }, // 复用 doBatchExport（打开批量导出弹窗，工具栏同链路）
  { item: { id: 'exportPdf', group: 'export', labelKey: 'cmd.exportPdf', keywords: 'dcpdf export pdf' },
    run: () => void doExportPdf() }, // 复用 doExportPdf（工具栏导出 PDF 同链路）
  { item: { id: 'exportLongImage', group: 'export', labelKey: 'cmd.exportLongImage', keywords: 'dcct export long image png' },
    run: () => void doExportLongImage() }, // 复用 doExportLongImage（工具栏导出长图同链路）
  { item: { id: 'printPdf', group: 'export', labelKey: 'cmd.printPdf', keywords: 'dypdf print pdf' },
    run: () => void doPrintPdf() }, // 复用 doPrintPdf（工具栏打印 PDF 同链路）
  // —— 外观 ——
  { item: { id: 'toggleTheme', group: 'appearance', labelKey: 'cmd.toggleTheme', keywords: 'qhzt toggle theme dark light' },
    run: () => toggleTheme() }, // 复用 toggleTheme（工具栏深浅切换同链路）
  { item: { id: 'fontLarger', group: 'appearance', labelKey: 'cmd.fontLarger', keywords: 'dzh font larger zoom in' },
    run: () => { changeFont(FONT_STEP); toastFontSize(); } }, // 复用 changeFont + toastFontSize（Ctrl+= 同链路）
  { item: { id: 'fontSmaller', group: 'appearance', labelKey: 'cmd.fontSmaller', keywords: 'xzh font smaller zoom out' },
    run: () => { changeFont(-FONT_STEP); toastFontSize(); } }, // 复用 changeFont + toastFontSize（Ctrl+- 同链路）
  { item: { id: 'fontReset', group: 'appearance', labelKey: 'cmd.fontReset', keywords: 'hfzh font reset default' },
    run: () => resetFont() }, // 复用 resetFont（Ctrl+0 同链路）
  { item: { id: 'settings', group: 'appearance', labelKey: 'cmd.settings', keywords: 'dksz open settings options' },
    run: () => openSettings() }, // 复用 openSettings（F1 同链路）
];

/** 面板数据面：词条键 + 分组 + 关键词（动作不在其上，选中回传 id 再查表执行） */
const commandItems: CommandItem[] = commandEntries.map((entry) => entry.item);

/** 面板选中回传：先收面板再执行（动作可能再开遮罩弹窗，不叠在面板上）；未登记 id 静默忽略 */
function onCommandRun(id: string): void {
  showCmdPalette.value = false;
  commandEntries.find((entry) => entry.item.id === id)?.run();
}

function onKeydown(e: KeyboardEvent) {
  const ctrl = e.ctrlKey || e.metaKey;
  // ←/→：同目录同族轮换。正文编辑区有焦点时一律放行（方向键归光标），编辑/分栏态
  // 失焦后即可翻文件；输入控件、搜索/设置浮层、右键菜单里的方向键也归它们自己
  //（iframe 焦点由帧内转发上来）
  if (
    !ctrl && !e.altKey && !e.shiftKey &&
    (e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
    !e.defaultPrevented && !e.isComposing
  ) {
    const tgt = e.target as HTMLElement | null;
    if (
      siblingNavOn() &&
      !isEditorFocused() &&
      !tgt?.closest?.('input, textarea, select, [contenteditable="true"], [contenteditable=""]') &&
      !document.querySelector('.mask, .hub, .mk-menu')
    ) {
      e.preventDefault();
      void stepSibling(e.key === 'ArrowRight' ? 1 : -1);
    }
    return;
  }
  // Ctrl+Tab：开合工作区侧栏（与工具栏那颗按钮同一个函数）。Mac 上 ⌘Tab 被系统截去
  // 切程序，实际只有 Ctrl 能到这里。按 e.code 匹配——Tab 的 code 恒为 'Tab'，不受输入法影响
  if (ctrl && e.code === 'Tab' && !e.altKey) {
    e.preventDefault();
    toggleSidebar();
    return;
  }
  // 模式快捷键：Alt+E 编辑 / Alt+W 分栏 / Alt+R 阅读。
  // Mac 的 Option+字母是死字符输入（e.key 变 '´' 等），必须按 e.code 匹配物理键位
  if (e.altKey && !ctrl) {
    const codeMap: Record<string, string> = { KeyE: 'e', KeyW: 'w', KeyR: 'r' };
    const ak = codeMap[e.code] ?? e.key.toLowerCase();
    if (ak === 'e') { e.preventDefault(); setMode('edit'); return; }
    if (ak === 'w') { e.preventDefault(); setMode('split'); return; }
    if (ak === 'r') { e.preventDefault(); setMode('read'); return; }
    return;
  }
  if (!ctrl) {
    // F5：重载界面（白板 / 界面卡死时的逃生口）。用 F5 而不是 Ctrl+Shift+R——
    // 后者在文件树里是「打开位置」，而本函数的 keydown 挂在捕获阶段（早于树），
    // 判 defaultPrevented 拦不住冲突，只能换一个没人占的键。
    if (e.key === 'F5' && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      void reloadWindow();
      return;
    }
    if (e.key === 'F1') {
      e.preventDefault();
      if (showSettings.value) showSettings.value = false;
      else openSettings();
      return;
    }
    if (e.key === 'F2') {
      // 重命名就近派发：最近交互在目录树且选中了非根节点 → 重命名树节点（与树右键同一对话框）；
      // 其余情况重命名当前标签（无路径的新文档由 TabBar 忽略）。一句 F2 只作用于看得见的那一层
      e.preventDefault();
      if (fileTreeRef.value?.renameSelected?.()) return;
      tabBarRef.value?.renameActive();
      return;
    }
    if (e.key === 'F11') {
      // 编辑器全屏（页面内全屏，同工具栏 pageFullscreen）：阻止 WebView 原生全屏。
      // 编辑/阅读两态都可用（对齐 md pageFullscreen），全屏态强制显示功能区
      e.preventDefault();
      toggleFullscreen();
      return;
    }
    // Shift+F：目录树按名称过滤（跨平台统一，Mac=⇧F；⌘⇧F 已被美化占用故不带 Cmd）。
    // 按 e.code 匹配防中文输入法 e.key 异化；焦点在编辑器/输入框时放行——此时 Shift+F 是正常的大写 F 输入
    if (e.shiftKey && e.code === 'KeyF' && !e.altKey) {
      const tgt = e.target as HTMLElement | null;
      const inEditable = isEditorFocused() || !!tgt?.closest?.('input, textarea, [contenteditable="true"]');
      if (inEditable) return;
      e.preventDefault();
      if (sidebarVisible.value) {
        fileTreeRef.value?.openFilter();
      } else {
        // 侧栏已隐藏：先展开，等挂载完成后开过滤
        sidebarVisible.value = true;
        void nextTick(() => fileTreeRef.value?.openFilter());
      }
      return;
    }
    return;
  }
  const k = e.key.toLowerCase();
  if (handleFormatShortcut(e, k)) return;
  // Ctrl+Shift+N/O/M/H：新建工作区 / 打开工作区 / Word 转 MD / Word 转 MH。
  // 这几个都会再开一层弹窗，已有遮罩（选择器/对话框）时不叠加
  if (e.shiftKey && !e.altKey && (k === 'n' || k === 'o' || k === 'm' || k === 'h')) {
    if (document.querySelector('.mask')) return;
    e.preventDefault();
    if (k === 'n') void createWorkspace();
    else if (k === 'o') openWorkspace();
    else openWordConvert(k === 'm' ? 'md' : 'mh');
    return;
  }
  // Ctrl+Shift+J：开关闪念抽屉（功能清单#22）。按 e.code 匹配物理键位（中文输入法下
  // e.key 可能异化，同 Ctrl+P 口径）；抽屉开着再按一次 = 收起，其余遮罩弹窗开着不叠加。
  // （Ctrl+Shift+I 已被「插入图片」占用，不走那个键）
  if (e.shiftKey && !e.altKey && (k === 'j' || e.code === 'KeyJ')) {
    if (fleetingVisible.value) {
      e.preventDefault();
      fleetingVisible.value = false;
      return;
    }
    if (document.querySelector('.mask')) return;
    e.preventDefault();
    fleetingVisible.value = true;
    return;
  }
  if (k === 's') {
    // 编辑器内核已处理编辑态 Ctrl+S；这里兜底（阅读态/焦点在外时）
    if (editor.mode !== 'edit' || !isEditorFocused()) {
      e.preventDefault();
      void saveActive();
    }
    return;
  }
  if (k === 'w') {
    // Ctrl+W 关闭当前标签 / Ctrl+Shift+W 关闭全部（与标签右键菜单同链路，脏页统一确认）
    e.preventDefault();
    if (e.shiftKey) {
      if (tabs.tabs.length > 0) void requestCloseBatch(tabs.tabs.map((t) => t.id));
    } else if (tabs.activeTab) {
      void requestCloseTab(tabs.activeTab.id);
    }
    return;
  }
  if (k === 'n') { e.preventDefault(); newFromTemplate(TEMPLATES[0]); return; }
  if (k === 'o') { e.preventDefault(); void openFileByDialog(); return; }
  if (k === 'f' && !e.altKey) {
    e.preventDefault();
    if (e.shiftKey) {
      beautifyActive(); // Ctrl+Shift+F 美化 Markdown
      return;
    }
    // Ctrl+F：文件内查找（面板已开时=切到文件内模式）
    openFileFind();
    return;
  }
  // Ctrl+P / Ctrl+Shift+P：全局搜索 / 命令面板（功能清单#21）。按 e.code 匹配物理
  // 键位（中文输入法下 e.key 可能异化，同 Shift+F 口径）。坑1 修复点：原实现漏判
  // shiftKey，Ctrl+Shift+P 会被吞成全局搜索——现在先分流命令面板再回落原语义
  if (k === 'p' || e.code === 'KeyP') {
    if (e.shiftKey && !e.altKey) {
      // Ctrl+Shift+P：命令面板（已开 = 再按一次收起）
      if (showCmdPalette.value) {
        e.preventDefault();
        showCmdPalette.value = false;
        return;
      }
      // 已有遮罩弹窗开着不叠加（对齐上面 Ctrl+Shift+N/O/M/H 的互斥口径）
      if (document.querySelector('.mask')) return;
      e.preventDefault();
      showCmdPalette.value = true;
      return;
    }
    if (!e.shiftKey) {
      e.preventDefault();
      hubMode.value = 'global'; // Ctrl+P：全局搜索（面板已开时=切到全局模式；原语义不变）
      search.open();
    }
    return;
  }
  // 字号键鼠同源：Ctrl+= 放大一档 / Ctrl+- 缩小一档 / Ctrl+0 回默认，一档 0.5px，与 Ctrl+滚轮同向同量。
  // 一律按 e.code 匹配物理键位：Mac 上 ⌘+ 实为 ⌘⇧=（e.key 会变成 '+'），中文输入法下 e.key 也会异化
  if (e.code === 'Equal' || e.code === 'NumpadAdd') {
    e.preventDefault();
    changeFont(FONT_STEP);
    toastFontSize();
    return;
  }
  if (e.code === 'Minus' || e.code === 'NumpadSubtract') {
    e.preventDefault();
    changeFont(-FONT_STEP);
    toastFontSize();
    return;
  }
  if (e.code === 'Digit0' || e.code === 'Numpad0') {
    e.preventDefault();
    resetFont();
    return;
  }
}

// ---------- 窗口关闭保护（P0-11） ----------
let forceClose = false;
async function onCloseRequested(e: { preventDefault: () => void }) {
  if (forceClose) return;
  if (tabs.dirtyCount > 0) {
    e.preventDefault();
    closeConfirm.value = { visible: true, tabId: null, batchIds: null };
  }
}
async function confirmCloseWindow(action: 'discard' | 'cancel') {
  if (action === 'cancel') {
    closeConfirm.value = { visible: false, tabId: null, batchIds: null };
    return;
  }
  forceClose = true;
  // 用户已明确放弃脏草稿：快照剔除脏页后再落盘，防止"已放弃的内容"重启后还魂
  if (!(await flushSessionSnapshot({ dropDirty: true }))) {
    forceClose = false;
    resumeSessionSnapshot();
    editor.showToast(t('workbench.toast.sessionSnapshotFailed'), 'error');
    return;
  }
  try {
    await getCurrentWebviewWindow().destroy();
  } catch (err) {
    forceClose = false;
    resumeSessionSnapshot();
    throw err;
  }
}

/** 关窗口确认（对话框承诺"保存全部并退出"，P1-1）：先遍历全部可保存脏标签
 *  （isDirty && path）按各自原编码落盘；任一变失败 → 提示并中止关闭（留在窗口，
 *  标签与草稿俱在，用户可改用单标签保存/另存处理）；全部成功后再走丢弃路径关闭。 */
async function confirmCloseWindowSaveAll() {
  closeConfirm.value = { visible: false, tabId: null, batchIds: null };
  if (!(await saveTabsForClose([...tabs.tabs], saveTab))) return;
  if (tabs.dirtyCount > 0) return;
  await confirmCloseWindow('discard');
}

// ---------- 拖拽文件到窗口打开（阅读模式） ----------
// Tauri v2 默认 dragDropEnabled=true 会拦截原生 HTML5 DnD，必须走 onDragDropEvent
let unlistenDrop: (() => void) | null = null;
function onDragDrop(ev: { payload: { type: string; paths?: string[] } }) {
  // 转换弹窗打开时让位：拖拽由弹窗内拖拽区接管（docx 转换源），不触发打开文件
  if (wordConvert.value.visible) return;
  if (ev.payload.type !== 'drop' || !ev.payload.paths) return;
  const paths = ev.payload.paths;
  // 能不能在应用内打开一律问后端（routeByType），这里不再抄一份扩展名白名单——
  // 那份名单曾把 docx/xlsx/图片/PDF 挡在门外，而它们在目录树里点击是能开预览的。
  void (async () => {
    const texts: string[] = [];
    let rejected = 0;
    for (const p of paths) {
      const r = await routeByType(p, false);
      if (r === 'text') texts.push(p);
      // 'handled' = 预览标签已由 routeByType 开好；只有应用内真开不了的才计数
      else if (r === 'rejected') rejected += 1;
    }
    if (rejected > 0)
      editor.showToast(t('workbench.toast.skippedUnopenable', { n: rejected }), 'info');
    if (texts.length === 0) return;
    // 拖入默认模式：首个文件为源码类（html/svg/代码）→ 编辑态；Markdown/TXT → 阅读态
    editor.setMode(opensInEdit(texts[0]) ? 'edit' : 'read');
    // skipTypeCheck：分流刚做过，不必重复探测
    for (const p of texts) await openFilePath(p, opensInEdit(p) ? 'edit' : 'read', true);
  })();
}

// ---------- 「打开方式」/ 双击关联文件 ----------
// Windows：启动参数 / 单实例插件转发；macOS：Finder 递交的 Apple Event（RunEvent::Opened）。
// 两条通路都由 Rust 统一派发——前端就绪前入队、挂载后经命令取走；就绪后走 open-file-args 事件。
/** 外部打开（资源管理器双击、文件关联、命令行带路径）都走这一条。
 *  ★ 图片按「查看器」用：直接进页面全屏，别让人先看见编辑器外壳再自己按 F11。
 *    只挂这一条路径——从目录树或标签里点图片仍按当前形态显示，
 *    否则在工作区里瞄一眼图就把整个壳全屏掉，回不去。
 *  返回最后一个落位的标签（启动链路用来在会话恢复后夺回激活权）。 */
async function openArgsFiles(paths: string[]): Promise<DocumentTab | null> {
  if (!paths?.length) return null;
  let last: DocumentTab | null = null;
  for (const p of paths) {
    // 预览类（docx/xlsx/图片/pdf）由 routeByType 直接开好标签、openFilePath 返回 null，
    // 故以「当前激活标签」兜底
    last = (await openFilePath(p)) ?? tabs.activeTab ?? last;
  }
  if (tabs.activeTab?.kind === 'image') editor.pageFull = true;
  return last;
}

/** 启动文件的引擎 chunk 提前拉起：探测 + 读盘这几毫秒里把内核下载与求值并行掉。
 *  只按扩展名猜，猜错最多白拉一个 chunk（与空闲预载的重叠是无害的）。
 *  预览类（docx/xlsx/图片/PDF）没有编辑器内核，不预载。 */
function preloadEngineForPath(path: string): void {
  const kind = textKindOf(path);
  if (kind === 'md') void import('../adapters/MdEditorV3Engine.vue');
  else if (kind === 'mh') void import('../adapters/WangEditorEngine.vue');
  else if (kind === 'html' || kind === 'svg' || isCodeExt(path) || fileKind(baseName(path)) === 'text') {
    void import('../adapters/CodeEditorEngine.vue');
  }
}
let unlistenOpenArgs: (() => void) | null = null;

// ---------- 生命周期 ----------
onMounted(async () => {
  // ---- 启动直开（2026-10-24）----
  // 取启动参数只依赖「打开文件事件监听」这一条最短路径。监听必须先于取件注册：
  // 取件即把前端标记为就绪（Rust state.rs），此后到达的文件只走事件，不会重复入队。
  // 其余启动收尾（工作区全树、会话恢复、关窗/拖放监听）照旧并行，不再挡在文件前面。
  const pendingArgsTask = (async (): Promise<string[]> => {
    try {
      unlistenOpenArgs = await listen<string[]>('open-file-args', (e) => {
        void openArgsFiles(e.payload);
      });
    } catch {
      /* 非 Tauri 环境忽略 */
    }
    try {
      return await takePendingOpenArgs();
    } catch {
      return [];
    }
  })();
  const settingsTask = settings.load();
  const pending = await pendingArgsTask;
  // 无启动文件：欢迎页立刻放行，不必等设置读完
  if (pending.length) bootFileName.value = baseName(pending[0]);
  else bootOpening.value = false;
  await settingsTask;
  editor.setMode(settings.settings.editorMode);
  // 有启动文件：内核 chunk 先拉起来，与探测/读盘并行（见 preloadEngineForPath）
  for (const p of pending) preloadEngineForPath(p);
  // 空闲预载三引擎 chunk（~280KB gzip 的 wangEditor 那条已有，2026-10-20 补齐另外两个）：
  // 首屏只下载外壳，内核改成点开文档时才按需取——那一下最容易被感知（md 栈 2.2MB min，
  // 求值要几百毫秒）。放到空闲切片里预载，既消掉「欢迎页首次打开文档」的首切延迟，
  // 又不跟启动抢主线程；会话已恢复出对应类型标签时引擎早已挂载，这几行就是空转。
  const idlePreload = (cb: () => void) =>
    'requestIdleCallback' in window
      ? requestIdleCallback(cb, { timeout: 5000 })
      : (setTimeout(cb, 3000) as unknown as number);
  idlePreload(() => {
    void import('../adapters/MdEditorV3Engine.vue');
    void import('../adapters/CodeEditorEngine.vue');
    void import('../adapters/WangEditorEngine.vue');
  });
  window.addEventListener('keydown', onKeydown, true);
  window.addEventListener('wheel', onFontWheel, { passive: false, capture: true });
  window.addEventListener('beforeunload', (e) => {
    if (tabs.dirtyCount > 0) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  const win = getCurrentWebviewWindow();
  // ---- 启动收尾并行走（2026-10-20 启动提速 P1）----
  // 原先四段逐条 await：窗口事件注册 → 工作区全树遍历 → 会话标签逐个读盘 → 取启动参数。
  // 内容区只依赖第三段，工作区树晚到一点不过是目录树后填一帧，没必要让首屏排队等它。
  // 2026-10-24：取件已提到最前面（见上），这里只剩关窗/拖放监听；仍不挡启动文件。
  const windowListenersTask = (async () => {
    try {
      await win.onCloseRequested(onCloseRequested);
    } catch {
      /* 非 Tauri 环境忽略：不能让监听注册失败连累工作区与会话恢复 */
    }
    try {
      unlistenDrop = await win.onDragDropEvent(onDragDrop);
    } catch {
      /* 非 Tauri 环境（浏览器/无头验证）无此事件，忽略 */
    }
  })();
  const wsTask = settings.settings.lastWorkspace
    ? ws.openWorkspace(settings.settings.lastWorkspace).catch(() => {
        editor.showToast(t('workbench.toast.lastWsUnavailable'), 'info');
      })
    : Promise.resolve();
  // 会话恢复（更新重启/崩溃后还原标签页与未保存草稿）：干净页读盘，脏页用快照草稿。
  // 回调把会话活动标签预标为「已恢复」：它的定位由下方光标行还原（scrollToRestoredCursor）
  // 独占——两套恢复同帧互拽会抖，阅读位置恢复让位（功能组3-13，坑13）
  const sessionTask = hydrateSession((id) => readingPos.markRestored(id)).catch(() => null);
  // 阅读位置表先进缓存（功能组3-13，坑13）：必须赶在启动文件打开之前——openArgsFiles
  // 激活标签会触发上面 activeId watcher 的恢复分支，晚一拍恢复就只能吃闭门羹。
  // 读不到（首启无文件 / IO 故障）按「无历史」工作，不阻塞启动
  await readingPos.loadCache();

  // 启动文件先开：不再等工作区树与会话恢复（两者照常并行，完成后补联动）。
  // 打开失败或全被分流时 opened 为 null，闸门放开回落欢迎页（toast 已由 openFilePath 给出）。
  let opened: DocumentTab | null = null;
  if (pending.length) {
    opened = await openArgsFiles(pending);
    bootOpening.value = false;
  }
  const [,, hydrate] = await Promise.all([windowListenersTask, wsTask, sessionTask]);

  if (hydrate?.restored) {
    applyActiveTabMode(hydrate.activeTab);
    // 草稿找回横幅（功能组3-12）：恢复了脏草稿时点亮，用户点「知道了」后归零收起。
    // 只读计数一次：横幅是恢复提示，不参与后续任何持久化链路
    if (hydrate.restoredDraftCount > 0) editor.restoredDraftCount = hydrate.restoredDraftCount;
    // 恢复活动文本标签的光标位置（预览标签无编辑器，跳过）
    const at = hydrate.activeTab;
    if (at && at.cursorLine > 1 && !tabs.activeIsPreview) scrollToRestoredCursor(at.id, at.cursorLine);
  }
  // 会话恢复会把 activeId 抢回上次的标签；启动文件必须拿回激活权。
  // 顺序也还原成"启动文件落最后"（原来是恢复完再开文件，标签天然在末尾）
  const openedTab = opened;
  if (openedTab && tabs.tabs.some((t) => t.id === openedTab.id)) {
    const lastTab = tabs.tabs[tabs.tabs.length - 1];
    if (lastTab && lastTab.id !== openedTab.id) tabs.moveTab(openedTab.id, lastTab.id, 'after');
    // 激活即可：视图模式由 activeId / isCodeTab 那两条既有 watcher 按标签恢复
    if (tabs.activeId !== openedTab.id) tabs.activate(openedTab.id);
    // 图片按「查看器」用：会话恢复若重置过全屏态，这里补回来（正常打开路径已设过）
    if (openedTab.kind === 'image') editor.pageFull = true;
  }
  // 树与会话并行后，首个恢复标签激活时 ws.root 可能还没落地（联动函数当时直接 return），
  // 这里补一次，保证目录树选中/展开跟得到位
  void syncTreeToActiveTab();
  // 快照 watcher 最后启动：此后任何标签/内容变更都会防抖落盘
  startSessionSnapshot();
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true);
  window.removeEventListener('wheel', onFontWheel, { capture: true });
  unlistenDrop?.();
  unlistenDrop = null;
  unlistenOpenArgs?.();
  unlistenOpenArgs = null;
  // 组件销毁时清掉未触发的提示定时器，避免回调访问已卸载的响应式状态
  for (const t of toasts.value) clearTimeout(t.timer);
  toasts.value = [];
  cancelParaHide(); // 段落源码浮窗的延迟收起计时器同理
});

// 编辑器模式与 editorStore 保持一致
watch(() => editor.mode, (m) => {
  const tab = tabs.activeTab;
  if (tab) tabs.updateTab(tab.id, { mode: m });
  // 段落源码浮窗 fixed 定位不跟随模式切换后的滚动重排，切档即收起
  paraSource.value = null;
  paraKeep.value = false;
  cancelParaHide();
});
</script>

<template>
  <div class="workbench" :class="{ dark: settings.isDark }">
    <Toolbar
      :mode="editor.mode"
      :theme="settings.themeMode"
      :has-active="!!tabs.activeTab"
      :search-active="search.visible"
      :sidebar-hidden="!sidebarVisible"
      :sidebar-toggle-hidden="deskRailActive"
      :code-tab="isCodeTab"
      :no-split="isMhTab"
      :typewritable="typewritable"
      :read-locked="!!tabs.activeTab?.readLocked"
      :read-lockable="readLockable"
      :history-available="historyAvailable"
      :exportable="canExportHtml"
      :single-md-exportable="isMdTab"
      :printable="canPrintPdf"
      :exporting="exportingWord"
      :mode-bar-position="settings.settings.modeBarPosition"
      @toggle-sidebar="toggleSidebar"
      @open-file="openFileByDialog"
      @open-workspace="openWorkspace"
      @new-workspace="createWorkspace"
      @open-recent="openFilePath"
      @new="newFromTemplate(TEMPLATES[0])"
      @new-kernel="newKernelFile"
      @new-code="newCodeFile"
      @save="saveActive"
      @save-as="saveActiveAs"
      @history="openHistory"
      @fleeting="fleetingVisible = true"
      @set-mode="setMode"
      @toggle-read-lock="toggleReadLock"
      @toggle-theme="toggleTheme"
      @font="changeFont"
      @search="openGlobalSearch"
      @export-html="doExportHtml"
      @export-word="doExportWord"
      @export-single-md="doExportSingleMd"
      @export-epub="doExportEpub"
      @batch-export="doBatchExport"
      @export-pdf="doExportPdf"
      @export-long-image="doExportLongImage"
      @print-pdf="doPrintPdf"
      @word-to-md="openWordConvert('md')"
      @word-to-mh="openWordConvert('mh')"
      @settings="openSettings()"
      @github="openGithub"
      @update="openReleases"
    />

    <!-- 崩溃/异常退出后的草稿找回横幅（功能组3-12）：只提示恢复结果，不阻断操作；
         点「知道了」归零收起，本次会话不再出现（草稿本体仍走既有 800ms 防抖快照） -->
    <DraftRecoveryBanner />

    <div class="main">
      <!-- 书桌版欢迎页自带目录栏时，全局侧栏让位（否则同一棵树会出现两次）。
           进入编辑器（有活动标签）或宽度不够时 deskRail 自动为 false，侧栏照常回来 -->
      <FileTree
        v-if="sidebarVisible && !deskRailActive"
        ref="fileTreeRef"
        @open-file="openFileFromTree"
        @open-file-dbl="openFileFromTreeDbl"
        @open-file-edit="openFileInEditMode"
        @open-favorite="openFilePath"
        @hide="sidebarVisible = false"
        @switch-workspace="switchWorkspace"
        @open-workspace="openWorkspace"
        @create-workspace="createWorkspace"
        @remove-all-workspaces="removeAllWorkspaces"
      />
      <!-- 工作区隐藏后的左缘复原入口：不可见，仅在标签栏行留 4px 命中区，拖动向右展开 -->
      <div
        v-else-if="!deskRailActive"
        class="ws-restore"
        :title="t('workbench.dragToRestore')"
        @mousedown="onWsRestoreStart"
      />
      <div class="center">
        <TabBar ref="tabBarRef" @close="requestCloseTab" @close-batch="requestCloseBatch" @reloaded="flashReloadArea" @fullscreen="onTabFullscreen" @search="showTabSearch = true" />
        <!-- 欢迎页 → 标签内容的切换过渡（2026-10-24）：只给「进标签」这一侧挂动效，
             回欢迎页仍即时切换。进场元素留在正常流里，离场的欢迎页绝对定位淡出，两屏不抢高度 -->
        <div class="center-body">
          <Transition :name="tabs.activeTab ? 'mk-view-in' : 'mk-view-out'">
            <div
              class="editor-area"
              :class="{ 'area-reloading': reloadFlash, 'page-full': editor.pageFull }"
              :style="{ '--mk-rail-pad': outlineRailOn ? '44px' : '20px' }"
              v-if="tabs.activeTab"
            >
              <!-- 预览类标签（docx/xlsx/图片/pdf）：只读预览，不进编辑器。
                   :key=path|reloadSeq：左右键换文件时按新路径重挂；右键「刷新」bump 后重挂，
                   两条路都让旧的在途加载随卸载作废，避免串图/串页 -->
              <DocxPreview v-if="tabs.activeTab.kind === 'docx'" :key="(tabs.activeTab.path ?? '') + '|' + (tabs.activeTab.reloadSeq ?? 0)" :path="tabs.activeTab.path ?? ''" @import-as-md="importDocxAsMd" />
              <SheetPreview v-else-if="tabs.activeTab.kind === 'xlsx'" :key="(tabs.activeTab.path ?? '') + '|' + (tabs.activeTab.reloadSeq ?? 0)" :path="tabs.activeTab.path ?? ''" />
              <ImagePreview v-else-if="tabs.activeTab.kind === 'image'" :key="(tabs.activeTab.path ?? '') + '|' + (tabs.activeTab.reloadSeq ?? 0)" :path="tabs.activeTab.path ?? ''" @editor-context="onEditorContext" />
              <PdfPreview v-else-if="tabs.activeTab.kind === 'pdf'" :key="(tabs.activeTab.path ?? '') + '|' + (tabs.activeTab.reloadSeq ?? 0)" :path="tabs.activeTab.path ?? ''" />
              <!-- 文本类标签：md 由 Markdown 引擎、html/svg/code/txt 由代码引擎、.mh 由富文本引擎接管。
                   html/svg 三模式：edit=代码编辑器，split=代码编辑器+Frame，read=Frame。
                   ★ 三引擎均为「首次用到才挂、此后常驻」，显隐走 v-show（script 段有整套约束说明）；
                   布局不再用 .text-area > :first-child 认主引擎（三个根节点会同时在 DOM 里，
                   隐藏的那个依然是 first-child），改按各自根类命中，见 global.css 文本区规则 -->
              <div
                v-else
                ref="textAreaRef"
                class="text-area"
                :class="[{ 'html-mode': isMarkupTab }, editor.mode]"
                :style="textAreaStyle"
              >
                <!-- code / html / svg 标签：CodeMirror 6 代码引擎（html/svg 的 split/read 渲染由 Frame 承担） -->
                <CodeEditorEngine
                  v-if="codeEverMounted"
                  v-show="usesCodeEngine"
                  ref="codeEngineRef"
                  :model-value="codeEditorContent"
                  :theme="settings.themeMode"
                  :focus-mode="settings.settings.focusMode"
                  :focus-scope="settings.settings.focusScope"
                  :typewriter-mode="settings.settings.typewriterMode"
                  :read-locked="!!tabs.activeTab?.readLocked"
                  :line-wrap="settings.settings.codeLineWrap"
                  :path="codeEditorPath"
                  @update:model-value="onCodeContentChange"
                  @save="onCodeSave"
                  @cursor="onCodeCursor"
                  @editor-context="onEditorContext"
                />
                <!-- Markdown 引擎：与代码/富文本引擎并列常驻。model-value / mode / doc-path 走
                     mdEditor* 三个冻结值（隐藏期间不吃外部值，切回来才不被误判成外部变更整篇重建），
                     active 供引擎自己跳过隐藏期的几何重测与打印宿主挂载（Teleport 出的宿主
                     不受父级 v-show 管，靠它从 @media print 里摘出去） -->
                <MdEditorV3Engine
                  v-if="mdEverMounted"
                  v-show="isMdTab"
                  ref="mdEngineRef"
                  :model-value="mdEditorContent"
                  :mode="mdEditorMode"
                  :active="isMdTab"
                  :theme="settings.themeMode"
                  :preview-theme="effAppearance.previewTheme"
                  :read-layout="effAppearance.readLayout"
                  :line-height="effAppearance.lineHeight"
                  :chars-per-line="effAppearance.charsPerLine"
                  :show-toolbar="settings.settings.showToolbar"
                  :focus-mode="settings.settings.focusMode"
                  :focus-scope="settings.settings.focusScope"
                  :typewriter-mode="settings.settings.typewriterMode"
                  :show-line-numbers="settings.settings.showLineNumbers"
                  :smart-paste-html="settings.settings.smartPasteHtml"
                  :scroll-sync="settings.settings.scrollSync"
                  :doc-path="mdEditorDocPath"
                  :document-key="tabs.activeTab?.id"
                  :language="settings.settings.language"
                  editor-id="fastmd-editor"
                  @update:model-value="onMdContentChange"
                  @save="onMdSave"
                  @outline="onOutline"
                  @cursor="onMdCursor"
                  @html-changed="onMdHtmlChanged"
                  @request-mode="onMdRequestMode"
                  @page-fullscreen="onMdPageFull"
                  @toast="(t: string) => editor.showToast(t, 'error')"
                  @open-link="onOpenLink"
                  @open-doc="onOpenDoc"
                  @open-wiki="onOpenWiki"
                  @hover-wiki="onWikiHover"
                  @hide-wiki="onWikiHide"
                  @editor-context="onEditorContext"
                  @show-para-source="onParaShow"
                  @hide-para-source="onParaHide"
                />
                <WangEditorEngine
                  v-if="wangEverMounted"
                  v-show="isMhTab"
                  ref="wangEngineRef"
                  :model-value="mhEditorHtml"
                  :mode="editor.mode"
                  :theme="settings.themeMode"
                  :focus-mode="settings.settings.focusMode"
                  :doc-path="activeDocPath"
                  :language="settings.settings.language"
                  :read-layout="effAppearance.readLayout"
                  :chars-per-line="effAppearance.charsPerLine"
                  :show-toolbar="settings.settings.showToolbar"
                  @update:model-value="onMhContentChange"
                  @save="onMhSave"
                  @outline="onMhOutline"
                  @editor-context="onEditorContext"
                  @page-fullscreen="onMhPageFull"
                  @request-mode="onMhRequestMode"
                  @toast="(msg: string) => editor.showToast(msg, 'error')"
                  @open-link="onOpenLink"
                />
                <HtmlFrame
                  v-if="tabs.activeTab.kind === 'html' && editor.mode !== 'edit'"
                  :key="tabs.activeTab.path ?? ''"
                  class="html-frame-host"
                  :content="tabs.activeTab.content"
                  :dir="markupDocDir"
                  :path="tabs.activeTab.path"
                  :dark="settings.isDark"
                  @editor-context="onEditorContext"
                  @sibling-step="onFrameSiblingStep"
                />
                <SvgFrame
                  v-else-if="tabs.activeTab.kind === 'svg' && editor.mode !== 'edit'"
                  :key="tabs.activeTab.path ?? ''"
                  ref="svgFrameRef"
                  class="html-frame-host"
                  :content="tabs.activeTab.content"
                  :dir="markupDocDir"
                  :path="tabs.activeTab.path"
                  :dark="settings.isDark"
                  @editor-context="onEditorContext"
                  @sibling-step="onFrameSiblingStep"
                />
                <!-- 分栏拖拽把手：骑在源码区与预览区那条 1px 分隔线上，绝对定位不占 flex 流 -->
                <div
                  v-if="isMarkupTab && editor.mode === 'split'"
                  class="markup-split-handle"
                  @mousedown="onSplitDragStart"
                ></div>
              </div>
            </div>
            <!-- 启动直开占位：判定有启动文件到标签挂上之间只留这一行字，既不放欢迎页也不留白板 -->
            <div v-else-if="bootOpening" class="boot-opening" aria-live="polite">
              <span class="boot-opening-dot" aria-hidden="true"></span>
              <span class="boot-opening-text">{{
                bootFileName ? t('workbench.openingFile', { name: bootFileName }) : t('workbench.opening')
              }}</span>
            </div>
            <!-- 欢迎页：两版共用同一套动作（书桌版多出「新建内核 / 全局搜索」两个入口） -->
            <WelcomeHost
              v-else
              :templates="TEMPLATES"
              @open-workspace="openWorkspace"
              @create-workspace="createWorkspace"
              @open-file="openFileByDialog"
              @new-template="newFromTemplate"
              @new-kernel="onWelcomeNewKernel"
              @open-recent="openFilePath"
              @open-recent-preview="onWelcomePreview"
              @continue-edit="onWelcomeContinue"
              @switch-workspace="switchWorkspace"
              @remove-all-workspaces="removeAllWorkspaces"
              @update:rail="deskRail = $event"
              @search="openGlobalSearch"
              @open-tree-file="openFileFromDeskTree"
              @open-tree-file-dbl="openFileFromDeskTreeDbl"
              @open-tree-file-edit="openFileFromDeskTreeEdit"
              @pet-settings="openSettings('actions')"
            />
          </Transition>
        </div>
      </div>
      <OutlinePanel
        v-if="showOutline && !outlineFresh"
        :foldable="isMdTab"
        @goto="gotoOutline"
        @fold-all="onFoldAllHeadings"
        @unfold-all="onUnfoldAllHeadings"
      />
      <!-- 右缘大纲浮标（自带 Teleport 到 body）：清新档常驻，传统档只在全屏阅读态顶替被盖住的面板 -->
      <OutlineRail
        v-if="outlineRailOn"
        :items="editor.outline"
        :foldable="isMdTab"
        @goto="gotoOutline"
        @fold-all="onFoldAllHeadings"
        @unfold-all="onUnfoldAllHeadings"
      />
    </div>

    <StatusBar :mode="editor.mode" @toggle-read-lock="toggleReadLock" />

    <!-- 码猫跟随到编辑器：只给有正文的标签（预览类没有编辑/阅读语义）。
         欢迎页由 WelcomeDesk 自己那只负责，两个 v-if 互斥，不会同屏出现两只 -->
    <DeskPet
      v-if="tabs.activeTab && !tabs.activeIsPreview"
      placement="float"
      @primary="onPetPrimary"
      @action="onPetAction"
    />

    <SearchHub
      v-if="search.visible"
      :mode="hubMode"
      :can-replace="canReplace"
      :capture-sel="captureFindSel"
      @update:mode="hubMode = $event"
      @close="closeHub"
      @goto="gotoLine"
      @find="onFind"
      @replace="onReplace"
    />
    <SettingsDialog v-if="showSettings" :section="settingsSection" @close="showSettings = false" />

    <!-- 标签页搜索弹窗（功能组2-9）：v-if + visible 双绑（WordConvertDialog 同款挂载惯例） -->
    <TabSearchModal v-if="showTabSearch" :visible="showTabSearch" @close="showTabSearch = false" />

    <!-- 命令面板（功能清单#21）：v-if + visible 双绑（同款挂载惯例）；命令清单由本组件
         注册，@run 回传 id 在本组件执行动作闭包，面板不自实现动作 -->
    <CommandPalette
      v-if="showCmdPalette"
      :visible="showCmdPalette"
      :items="commandItems"
      @close="showCmdPalette = false"
      @run="onCommandRun"
    />

    <!-- Word 反转「转换操作页面」（R3/R4，§9.2）：sourcePath 预设优先（预览栏一键转入，
         功能组4-14），为空回落 activeTab 推断（菜单入口既有行为） -->
    <WordConvertDialog
      v-if="wordConvert.visible"
      :visible="wordConvert.visible"
      :source-path="wordConvert.sourcePath || (tabs.activeTab?.kind === 'docx' ? (tabs.activeTab.path ?? '') : '')"
      :target="wordConvert.target"
      @close="wordConvert.visible = false"
    />

    <!-- 版本历史（功能组3-11）：v-if + visible 双绑；恢复动作上抛走保存流水线 -->
    <VersionHistoryDialog
      v-if="historyVisible"
      :visible="historyVisible"
      :path="historyPath"
      :tab-id="historyTabId ?? ''"
      @close="historyVisible = false"
      @restore="onHistoryRestore"
    />

    <!-- 闪念抽屉（功能清单#22）：v-if + visible 双绑；归档动作上抛，
         当前文档可用时 insert 后再删列表项（「搬走」语义），否则 toast 拦截 -->
    <FleetingDrawer
      v-if="fleetingVisible"
      :visible="fleetingVisible"
      @close="fleetingVisible = false"
      @archive="onFleetingArchive"
    />

    <!-- EPUB 导出元信息弹窗（功能组4-4）：v-if + visible 双绑（同款挂载惯例）；
         确认上抛 {title, author, splitLevel}，实际导出全链路在 onEpubExportConfirm -->
    <EpubExportDialog
      v-if="epubExport.visible"
      :visible="epubExport.visible"
      :title="epubExport.title"
      :author="epubExport.author"
      @close="epubExport.visible = false"
      @confirm="onEpubExportConfirm"
    />

    <!-- CSS 模板批量导出弹窗（功能组4-18）：v-if + visible 双绑（同款挂载惯例）；
         多选 / 模板 / 串行进度全在弹窗内，运行态 @busy 上抛占导出锁 -->
    <BatchExportDialog
      v-if="batchExport.visible"
      :visible="batchExport.visible"
      :current-style-css="batchExport.currentStyleCss"
      @close="batchExport.visible = false"
      @busy="onBatchExportBusy"
    />

    <!-- 关闭确认（单标签 / 批量关闭 / 关窗口 三态共用） -->
    <AppDialog
      :visible="closeConfirm.visible"
      :title="closeConfirm.tabId || closeConfirm.batchIds ? t('workbench.close.unsavedTitle') : t('workbench.close.windowTitle')"
      :message="closeConfirm.tabId
        ? t('workbench.close.tabMsg')
        : closeConfirm.batchIds
          ? t('workbench.close.batchMsg', { n: closeBatchDirtyCount })
          : t('workbench.close.windowMsg')"
      :confirm-text="closeConfirm.tabId ? t('workbench.close.saveClose') : closeConfirm.batchIds ? t('workbench.close.saveAllClose') : t('workbench.close.saveExit')"
      :cancel-text="closeConfirm.tabId ? t('workbench.close.discard') : closeConfirm.batchIds ? t('workbench.close.discardAllClose') : t('workbench.cancel')"
      @confirm="onCloseConfirm"
      @cancel="onCloseCancel"
    />

    <!-- 切换工作区确认（有脏标签时） -->
    <AppDialog
      :visible="wsSwitch.visible"
      :title="t('workbench.close.wsSwitchTitle')"
      :message="t('workbench.close.wsSwitchMsg')"
      :confirm-text="t('workbench.close.wsSwitchConfirm')"
      :cancel-text="t('workbench.close.wsSwitchCancel')"
      @confirm="onWsSwitchConfirm"
      @cancel="wsSwitch.visible = false"
    />

    <!-- Wiki 断链新建确认（功能组2-10）：复用 ws.createEntry 建文件后直接进编辑 -->
    <AppDialog
      :visible="wikiCreate.visible"
      :title="t('workbench.wiki.createTitle')"
      :message="t('workbench.wiki.createMsg', { name: wikiCreate.target })"
      :confirm-text="t('workbench.wiki.createConfirm')"
      :cancel-text="t('workbench.cancel')"
      @confirm="onWikiCreateConfirm"
      @cancel="wikiCreate.visible = false"
    />

    <!-- 新建工作区：名称 + 存放位置在同一个选择器界面完成，不再分两步 -->
    <FolderPicker
      :visible="wsCreate.visible"
      mode="create"
      :title="t('workbench.wsCreate.title')"
      :initial-path="wsCreate.parent"
      :default-name="t('workbench.wsCreate.defaultName')"
      :busy="wsCreate.busy"
      @create="doCreateWorkspace"
      @cancel="wsCreate.visible = false"
    />

    <!-- 打开工作区：应用内文件夹选择器，不再调系统资源管理器 -->
    <FolderPicker
      :visible="folderPicker.visible"
      :title="t('workbench.folderPicker.openTitle')"
      :initial-path="folderPicker.initial"
      @select="onFolderPicked"
      @cancel="folderPicker.visible = false"
    />

    <!-- 打开文件 / 另存为 / 导出：同一套应用内选择器（Workbench 与 Word 反转弹窗共用） -->
    <FolderPicker
      :visible="filePicker.visible"
      :mode="filePicker.request.mode"
      :title="filePicker.request.title"
      :initial-path="filePicker.request.initialPath ?? ''"
      :default-name="filePicker.request.defaultName ?? ''"
      :ext="filePicker.request.ext ?? ''"
      :exts="filePicker.request.exts ?? []"
      @select="filePicker.close($event)"
      @save="filePicker.close($event)"
      @select-multi="filePicker.closeMulti($event)"
      @cancel="filePicker.close(null)"
    />

    <!-- 全部移除工作区确认（含当前，回到欢迎页） -->
    <AppDialog
      :visible="wsRemoveAll"
      :title="t('workbench.close.removeAllTitle')"
      :message="tabs.dirtyCount > 0
        ? t('workbench.close.removeAllDirtyMsg', { n: tabs.dirtyCount })
        : t('workbench.close.removeAllMsg')"
      :confirm-text="t('workbench.close.removeAllConfirm')"
      :cancel-text="t('workbench.cancel')"
      @confirm="onWsRemoveAllConfirm"
      @cancel="wsRemoveAll = false"
    />

    <!-- 外部修改冲突：磁盘内容与本地基线(savedContent)不一致，且本地有未保存改动。
         重新加载 = 丢弃本地采纳磁盘；保留我的改动 = 双方都不动，同一磁盘版本本会话内不再重复提示 -->
    <AppDialog
      :visible="!!externalConflict"
      :title="t('workbench.external.title')"
      :message="externalConflict
        ? t('workbench.external.message', { name: externalConflict.title })
        : ''"
      :confirm-text="t('workbench.external.reload')"
      :cancel-text="t('workbench.external.keep')"
      danger
      @confirm="onExternalReload"
      @cancel="onExternalKeep"
    />

    <!-- 轻提示 -->
    <Teleport to="body">
      <TransitionGroup name="toast" tag="div" class="toast-host">        <div
        v-for="toast in toasts"
        :key="toast.id"
          class="toast"
          :class="toast.kind"
          :title="t('workbench.clickToClose')"
          @click="dismissToast(toast.seq)"
        >
          <CheckCircle2 v-if="toast.kind === 'success'" class="toast-ic" />
          <AlertCircle v-else-if="toast.kind === 'error'" class="toast-ic" />
          <Info v-else class="toast-ic" />
          <span class="toast-text">{{ toast.text }}</span>
          <span v-if="toast.count > 1" class="toast-count">×{{ toast.count }}</span>
        </div>
      </TransitionGroup>
    </Teleport>

    <!-- 编辑区右键菜单：MdEditorV3Engine 右键拦截上报，格式项与快捷键共用 runFormat 分发 -->
    <EditorCtxMenu
      :ctx="editorCtx"
      :can-reload="!!tabs.activeTab?.path"
      :page-full="ctxPageFull"
      :focus-mode="settings.settings.focusMode"
      :show-line-numbers="settings.settings.showLineNumbers"
      :line-wrap="settings.settings.codeLineWrap"
      :plain-text="isPlainTextTab"
      :svg="isSvgTab"
      :read-layout="effAppearance.readLayout"
      :preview-theme="effAppearance.previewTheme"
      :bar-mode="settings.settings.previewBarMode"
      :mode="editor.mode"
      :read-locked="!!tabs.activeTab?.readLocked"
      @op="onTableOp"
      @format="onFormatFromMenu"
      @refresh="onCtxRefresh"
      @fullscreen="toggleFullscreen"
      @toggle-focus="onToggleFocusMode"
      @toggle-line-numbers="onToggleLineNumbers"
      @toggle-wrap="onToggleWordWrap"
      @format-markup="onCtxFormatMarkup"
      @export-png="onCtxExportPng"
      @copy-image="onCtxCopyImage"
      @search="onCtxSearch"
      @copy-all="onCtxCopyAll"
      @copy-as="onCtxCopyAs"
      @mode="onCtxMode"
      @toggle-read-lock="toggleReadLock"
      @layout="onCtxLayout"
      @preview-theme="onCtxPreviewTheme"
      @bar-mode="onCtxBarMode"
      @bar-reset="onCtxBarReset"
      @copy-code="onCtxCopyCode"
      @paste-code="onCtxPasteCode"
      @paragraph-move="onCtxParagraphMove"
      @paragraph-duplicate="onCtxParagraphDuplicate"
      @dismiss="editorCtx = null"
    />

    <!-- 段落源码浮窗（功能组1-4）：阅读态/分栏预览侧悬停段落块触发；锁定阅读仍可看，
         但不给「跳到该段编辑」（canEdit 隐藏该按钮，防锁定态被绕道切编辑） -->
    <ParagraphSourcePopover
      :payload="paraSource"
      :can-edit="!tabs.activeTab?.readLocked"
      @keep="onParaKeep"
      @close="onParaClose"
      @copy="onParaCopy"
      @jump="onParaJump"
    />

    <!-- Wiki 链接悬停预览浮窗（功能组2-10）：编辑窗格 / 预览区两条悬停链同源，
         内容读取与授权检查在 Workbench（见 onWikiHover），组件只负责定位与展示 -->
    <WikiPreviewPopover
      :payload="wikiHover"
      :preview="wikiPreview"
      @keep="onWikiKeep"
      @close="onWikiClose"
    />

    <!-- 全局浮动气泡提示（data-tip 委托） -->
    <FloatTip />
  </div>
</template>

