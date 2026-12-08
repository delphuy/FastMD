import { defineStore } from 'pinia';
import { getSettings, setSettings } from '../api/settingsApi';
import { debounce } from '../utils/common';
import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type FolderAppearance,
  type ThemeKind,
  type ThemePalette,
} from '../api/types';
import { useI18n } from '../i18n';
import { resolveFontFamily } from '../utils/fontFamily';
import {
  effectiveAppearance,
  getFolderAppearanceContext,
  normalizeFolderKey,
} from '../utils/folderAppearance';
import { useEditorStore } from './editorStore';

const persist = debounce((s: AppSettings) => {
  void setSettings(s).catch(() => {
    /* 回写失败不阻塞 UI，下次变更会重试；但必须 toast 让用户感知（P2-12），
       否则无后续变更时设置静默丢失。提示走 editorStore 全局轻提示通道 */
    try {
      useEditorStore().showToast(useI18n().t('settings.persistFailed'), 'error');
    } catch {
      /* 启动期 store 未就绪：跳过提示，不阻塞 */
    }
  });
}, 500);

/* 系统亮暗监听（模块级单例，与 store 实例解耦）：
   只有 themeMode='system' 时才真正影响外观，切到手动模式后监听仍在，
   只是 applyTheme 不再被它触发 */
let mq: MediaQueryList | null = null;

export const useSettingsStore = defineStore('settings', {
  state: () => ({
    settings: { ...DEFAULT_SETTINGS } as AppSettings,
    loaded: false,
    /** 系统是否为暗色（matchMedia 实时值；system 模式的解析依据） */
    osDark: false,
  }),
  getters: {
    /** 解析后的模式：全应用「是否暗色」的唯一判据（驱动 data-theme） */
    themeMode(state): ThemeKind {
      const pref = state.settings.themeMode;
      if (pref === 'light' || pref === 'dark') return pref;
      return state.osDark ? 'dark' : 'light';
    },
    isDark(): boolean {
      return this.themeMode === 'dark';
    },
    /** 当前模式对应的配色 id（驱动 data-palette）：明暗各记各的，互不覆盖 */
    palette(state): ThemePalette {
      return this.themeMode === 'dark'
        ? state.settings.themePaletteDark || 'graphite'
        : state.settings.themePaletteLight || 'paper';
    },
    fontSize: (s) => s.settings.fontSize,
    editorMode: (s) => s.settings.editorMode,
  },
  actions: {
    async load() {
      this.initSystemTheme();
      try {
        const s = await getSettings();
        const merged = { ...DEFAULT_SETTINGS, ...s } as AppSettings;
        /* 旧配置迁移：本版之前只有 theme: 'light' | 'dark'，themeMode 为空字符串
           （Rust 侧 Default 给 ""）→ 按旧的 theme 落成手动模式，行为与升级前一致 */
        if (!merged.themeMode) merged.themeMode = merged.theme === 'dark' ? 'dark' : 'light';
        if (!merged.themePaletteLight) merged.themePaletteLight = 'paper';
        if (!merged.themePaletteDark) merged.themePaletteDark = 'graphite';
        this.settings = merged;
      } catch {
        this.settings = { ...DEFAULT_SETTINGS };
      }
      this.loaded = true;
      this.applyTheme();
    },
    async update(patch: Partial<AppSettings>) {
      this.settings = { ...this.settings, ...patch };
      /* ★ 只有真的改到这几项才写 <html>：applyTheme 动的是 documentElement 的
         data-theme / data-palette 与 --mk-font-size，哪怕值没变，属性一写整棵树的
         主题/字号样式就全部失效重算——预览类设置（浮块落位、显隐档、行号……）每改一次
         都白付一次全页面重排，拖动松手那一下还能把预览 iframe 的盒尺寸顶动，看起来就是闪一下 */
      const themePatch =
        'theme' in patch ||
        'themeMode' in patch ||
        'themePaletteLight' in patch ||
        'themePaletteDark' in patch;
      if (themePatch || 'fontSize' in patch || 'fontFamily' in patch || 'lineHeight' in patch || 'charsPerLine' in patch || 'folderAppearances' in patch)
        this.applyTheme();
      persist(this.settings);
    },
    /** 监听系统亮暗：仅在 system 模式下属「真变更」，需要重刷 <html> */
    initSystemTheme() {
      if (mq) return;
      try {
        mq = window.matchMedia('(prefers-color-scheme: dark)');
      } catch {
        mq = null;
        return;
      }
      this.osDark = mq.matches;
      const onChange = (e: MediaQueryListEvent) => {
        this.osDark = e.matches;
        if (this.settings.themeMode === 'system') this.applyTheme();
      };
      /* WebView2（Chromium 109+）走 addEventListener；旧内核回退 addListener */
      if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange);
      else (mq as MediaQueryList & { addListener(cb: (e: MediaQueryListEvent) => void): void }).addListener(onChange);
    },
    applyTheme() {
      const root = document.documentElement;
      /* 双属性：data-theme 只表达「明/暗」，data-palette 只表达「配色」。
         这样 codeTheme / CM 选区 / WangEditor 等 8 处 `theme === 'dark'` 硬判定、
         以及 md 内核的 :root[data-theme='dark'] 选择器全部不用改 */
      root.dataset.theme = this.themeMode;
      root.dataset.palette = this.palette;
      /* 文件夹独立外观（功能清单#25）：字号/行距/每行字数/字体不直读全局设置，
         过 effectiveAppearance——当前文档命中最近的已配置父目录时用条目值
         （字段级覆盖），否则回落全局。工作区根/当前文档由 Workbench 经
         setFolderAppearanceContext 注入（settingsStore 不 import workspace/
         tabs store，那会形成模块环，见 utils/folderAppearance 头注释）；
         启动早期无人注入 → 全局口径，Workbench 挂载后 watch immediate 立即补刷 */
      const ctx = getFolderAppearanceContext();
      const eff = effectiveAppearance(this.settings, ctx.root, ctx.doc);
      root.style.setProperty('--mk-font-size', `${eff.fontSize}px`);
      /* 排版自定义（功能清单#23）：行距直写全局变量（编辑/预览/导出宿主统一消费）；
         每行字数恒写数值——0 也写「0」，消费端由 chars-ovr 类门控（0 时类不挂、版式档位生效） */
      root.style.setProperty('--mk-line-height', String(eff.lineHeight));
      root.style.setProperty('--mk-chars-per-line', String(eff.charsPerLine));
      /* 全局字体：--mk-font-family 给界面与预览；--mk-text-font-family 只在用户真正选了
         字体时写入，编辑区/win 预览这些自带字体栈的地方用它做「有则覆盖、无则保持原样」
         —— 默认值因此仍是各区域升级前的字体，不会因为加了这项设置就整片换脸。
         文件夹字体走同一条判定：条目设了字体即视为「真正选了」 */
      const font = resolveFontFamily(eff.fontFamily);
      root.style.setProperty('--mk-font-family', font.css);
      if (font.custom) root.style.setProperty('--mk-text-font-family', font.css);
      else root.style.removeProperty('--mk-text-font-family');
      /* 旧字段跟随解析结果回写：回滚到旧版本时仍能读到一个正确的 light/dark */
      if (this.settings.theme !== this.themeMode) this.settings.theme = this.themeMode;
    },
    /** 文件夹独立外观（功能清单#25）：把 fields 合并进当前工作区根的覆盖条目。
        开关打开时先落空条目 {}（开 = 有条目），之后逐控件逐字段叠加 */
    applyFolderAppearance(fields: Partial<FolderAppearance>) {
      const root = getFolderAppearanceContext().root;
      if (!root) return;
      const key = normalizeFolderKey(root);
      const map = { ...this.settings.folderAppearances };
      map[key] = { ...(map[key] ?? {}), ...fields };
      void this.update({ folderAppearances: map });
    },
    /** 关闭「应用于当前文件夹」/「重置为跟随全局」：删条目即完全恢复跟随全局
        （字段级覆盖下没有「关了还残留隐藏值」的口径，坑9「清晰」） */
    clearFolderAppearance() {
      const root = getFolderAppearanceContext().root;
      if (!root) return;
      const key = normalizeFolderKey(root);
      const map = { ...this.settings.folderAppearances };
      if (!Object.prototype.hasOwnProperty.call(map, key)) return;
      delete map[key];
      void this.update({ folderAppearances: map });
    },
  },
});
