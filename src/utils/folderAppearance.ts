/**
 * 文件夹独立外观（功能清单#25）：不同文件夹各自记住字体、字号、行距等外观设置。
 *
 * 存取口径（坑9「零污染」）：覆盖条目全部存在 AppSettings.folderAppearances，
 * 键是「目录的规范化绝对路径」；**绝不在用户笔记目录里落任何隐藏配置文件**。
 *
 * 键规范化（写入与匹配两侧同一口径）：
 *  - 小写：Windows 目录名大小写不敏感（Mac/Linux 保守跟随——键只由本应用写入，
 *    同一目录反复写入结果一致，不会自己打自己）；
 *  - 去掉结尾路径分隔符：`D:\资料\` 与 `D:\资料` 是同一个目录；
 *  - 分隔符不互转：存取同源，`\` 不会变 `/`，避免跨平台混存产生双份条目。
 *  空串键不合法（Rust 侧 settings_service::save 的 sanitize 会过滤）。
 *
 * 匹配链：从活动文档所在目录（无活动文档则从工作区根）起逐级向上找**最近**配置的
 * 条目——工作区根天然在祖先链里；文档在哪个已配置父文件夹下就吃哪份配置，层级越深
 * 优先级越高。命中条目只覆盖已设置的字段（全部字段可选），其余字段回全局值。
 *
 * 循环依赖规避：settingsStore 不能静态 import workspaceStore/tabsStore（两者顶层
 * 已 import settingsStore，会形成模块环），因此「当前工作区根 / 活动文档」由
 * Workbench（两边 store 都已持有）在变化时经 setFolderAppearanceContext 注入进来；
 * 无人注入时按纯全局解析（启动早期 / 无工作区场景）。
 */
import type { AppSettings, FolderAppearance, ReadLayout } from '../api/types';

/** 目录键规范化：小写 + 去结尾分隔符（`D:\资料\` → `d:\资料`） */
export function normalizeFolderKey(path: string): string {
  return path.replace(/[\\/]+$/, '').toLowerCase();
}

/** 生效外观：六个字段全部解析完成后的最终值（未覆盖字段 = 全局值） */
export interface EffectiveAppearance {
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  charsPerLine: number;
  readLayout: ReadLayout;
  previewTheme: string;
  /** 命中的目录键：null = 没有任何文件夹条目生效，全部值来自全局 */
  folderKey: string | null;
  /** 每个字段是否来自文件夹覆盖（设置页徽标、字号 toast 标注用） */
  overridden: {
    fontFamily: boolean;
    fontSize: boolean;
    lineHeight: boolean;
    charsPerLine: boolean;
    readLayout: boolean;
    previewTheme: boolean;
  };
}

/* ---- 当前上下文注入（见文件头「循环依赖规避」） ---- */
let folderCtx: { root: string | null; doc: string | null } = { root: null, doc: null };

/** Workbench 在工作区根 / 活动文档变化时同步调用 */
export function setFolderAppearanceContext(root: string | null, doc: string | null): void {
  folderCtx = { root, doc };
}

/** settingsStore 在 applyTheme 等动作运行期读取（未注入 = 启动早期 / 无工作区） */
export function getFolderAppearanceContext(): { root: string | null; doc: string | null } {
  return folderCtx;
}

/**
 * 计算当前生效外观。匹配从 `activeDocPath` 的最近祖先目录（无则 `workspaceRoot`）
 * 逐级向上：命中最近一级的条目即停，条目上未设置的字段回全局（字段级覆盖）。
 * 盘符根（如 `C:`）可命中；剥到空串（POSIX 根之上）即止。
 */
export function effectiveAppearance(
  globalSettings: AppSettings,
  workspaceRoot: string | null,
  activeDocPath: string | null,
): EffectiveAppearance {
  const map = globalSettings.folderAppearances ?? {};
  /* 有文档：从其所在目录起向上（文档本身是文件不是目录，先剥掉文件名）；
     无文档：从工作区根起向上（首步即工作区根自身） */
  let cur = activeDocPath ? activeDocPath.replace(/[\\/][^\\/]*$/, '') : workspaceRoot;
  let hit: { key: string; entry: FolderAppearance } | null = null;
  while (cur) {
    const key = normalizeFolderKey(cur);
    if (Object.prototype.hasOwnProperty.call(map, key)) {
      hit = { key, entry: map[key] };
      break;
    }
    const parent = cur.replace(/[\\/][^\\/]*$/, '');
    /* 剥不动（盘符根）或剥成空（POSIX 根之上）：祖先链走完 */
    if (parent === cur || !parent) break;
    cur = parent;
  }
  const e = hit?.entry;
  return {
    fontFamily: e?.fontFamily ?? globalSettings.fontFamily,
    fontSize: e?.fontSize ?? globalSettings.fontSize,
    lineHeight: e?.lineHeight ?? globalSettings.lineHeight,
    charsPerLine: e?.charsPerLine ?? globalSettings.charsPerLine,
    readLayout: e?.readLayout ?? globalSettings.readLayout,
    previewTheme: e?.previewTheme ?? globalSettings.previewTheme,
    folderKey: hit?.key ?? null,
    overridden: {
      fontFamily: e?.fontFamily !== undefined,
      fontSize: e?.fontSize !== undefined,
      lineHeight: e?.lineHeight !== undefined,
      charsPerLine: e?.charsPerLine !== undefined,
      readLayout: e?.readLayout !== undefined,
      previewTheme: e?.previewTheme !== undefined,
    },
  };
}
