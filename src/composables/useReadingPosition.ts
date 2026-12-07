/**
 * 阅读位置记忆（功能组3-13，坑13）：重开文档回到上次读到的位置。
 * 本文件是唯一的编排落点（契约 §3.1/§6：Workbench 只留初始化与接线）；
 * 下方前半是纯函数内核（clamp/upsert/LRU，esbuild+node 可单测），后半是 composable。
 *
 * 数据流（命令名锁定 AGENTS.md §1.3 第 13 行：get/set_reading_positions 整表读写）：
 * - 启动时整表拉进内存表（get 一次，赶在启动文件打开之前），之后恢复 / 记录不读盘；
 * - 采集两处：切走标签时立即落袋（watcher flush:'pre'，引擎还显示旧标签，读到真值）
 *   与滚动停顿（onSpyScroll 顺路，按文件路径为 Key 防抖 1500ms 后写回——覆盖
 *   「停在文中直接关程序」）；
 * - 每次采集 = 本地 upsert（夹紧 ratio 0~1、line≥1、atMs=now）+ 200 条 LRU 淘汰
 *   （超量按 atMs 去最旧），然后整表 set 写回；写盘失败静默（锦上添花，不弹错）。
 *
 * 优先级链条（不可破坏）：
 * - 会话内像素档（Workbench 的 tabScroll）优先于本跨会话比例档——像素粒度更细，
 *   有像素档时比例档只标记「已恢复」不执行（onTabActivated 的 hasSessionPixel 参数）；
 * - 会话活动标签的光标定位（scrollToRestoredCursor）独占：hydrateSession 回调经
 *   markRestored 预标该标签，两套恢复同帧互拽会抖；
 * - 显式定位（搜索命中 gotoLine、大纲跳转、F10 wiki 锚点）优先：比例恢复走引擎的
 *   restoreReadingRatio → scrollRestore.ts 的共享恢复代次表，任何显式定位
 *   cancelScrollRestore 一声令下，在飞循环自动让位；
 * - 恢复每次运行每标签只做一次（doneTabs），之后切回尊重用户当前进度；
 * - 设置开关关掉：停止采集且停止恢复，已存数据保留不删。
 */
import { nextTick } from 'vue';

import type { ReadingPosEntry, ReadingPosMap } from '../api/types';
import { getReadingPositions, setReadingPositions } from '../api/readingPosApi';
import { useTabsStore, isPreviewKind, type DocumentTab } from '../stores/tabsStore';
import type { EngineHandle } from '../adapters/IMarkdownEngine';

// ———————————————— 纯函数内核（不碰 DOM / store / IPC，供单测） ————————————

/** 存档上限：坑13 原文「上限记忆最近 200 篇文档，LRU 淘汰」 */
export const READING_POS_MAX_ENTRIES = 200;
/** 滚动停顿防抖：坑13 原文「按文件路径为 Key 防抖（1500ms）写入」 */
export const READING_POS_DEBOUNCE_MS = 1500;

/** 夹紧单条记录：ratio 夹 0~1（NaN / 负数归 0，越界归边界）；line 至少 1
 *  （0 = 没拿到行号），小数行截断 */
export function clampReadingEntry(ratio: number, line: number, atMs: number): ReadingPosEntry {
  const r = Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 0;
  const l = Math.trunc(line);
  return { ratio: r, line: Number.isFinite(l) && l >= 1 ? l : 1, atMs };
}

/** 单条 upsert（纯函数：返回新表，不动入参）：同路径覆盖 = merge 语义，
 *  入表即超量检查（200 条 LRU） */
export function upsertReadingEntry(
  map: ReadingPosMap,
  path: string,
  ratio: number,
  line: number,
  atMs: number,
): ReadingPosMap {
  const next: ReadingPosMap = { ...map };
  next[path] = clampReadingEntry(ratio, line, atMs);
  return evictReadingOldest(next);
}

/** 超量淘汰（纯函数）：按 atMs 升序去掉最旧条目，未超量原样返回；
 *  atMs 相同任取，无稳定性要求（只防无界增长，不追求确定性次序） */
export function evictReadingOldest(
  map: ReadingPosMap,
  cap = READING_POS_MAX_ENTRIES,
): ReadingPosMap {
  const keys = Object.keys(map);
  if (keys.length <= cap) return map;
  const dropped = new Set(
    keys.sort((a, b) => map[a].atMs - map[b].atMs).slice(0, keys.length - cap),
  );
  const next: ReadingPosMap = {};
  for (const k of keys) if (!dropped.has(k)) next[k] = map[k];
  return next;
}

// ———————————————————————————— composable 编排 ————————————————————————————

export interface UseReadingPositionOptions {
  /** 按标签取引擎句柄（Workbench 的 engineOfTab：预览类返回 null） */
  engineOf: (tab: DocumentTab | undefined) => EngineHandle | null;
  /** 当前激活标签的引擎（异步组件挂载前为 null；恢复在其上执行） */
  activeEngine: () => EngineHandle | null;
  /** 设置开关（settings.rememberReadingPos）：关掉即停止采集与恢复，数据保留 */
  isEnabled: () => boolean;
}

export function useReadingPosition(opts: UseReadingPositionOptions) {
  const tabs = useTabsStore();
  /** 内存表：启动时整表拉取，之后 upsert / LRU 淘汰都在它上面做，落库整表写回 */
  let cache: ReadingPosMap = {};
  /** 每标签只恢复一次：恢复后用户再滚是新的阅读意志，切回来尊重当前进度 */
  const doneTabs = new Set<string>();
  /** 按路径为 Key 的防抖计时器：每份文档独立 1500ms，滚动 A 再去滚 B 互不挤兑 */
  const pendingByPath = new Map<string, ReturnType<typeof setTimeout>>();

  /** 撤掉全部未决的滚动停顿采集（切标签时调用：到点执行时 activeTab 已是新标签，
   *  不撤会把新标签的行程记到旧文档头上） */
  function cancelPending(): void {
    for (const t of pendingByPath.values()) clearTimeout(t);
    pendingByPath.clear();
  }

  /** 整表写回：失败静默——位置记忆不值得为 IO 故障弹错打断用户 */
  function writeBack(): void {
    void setReadingPositions(cache).catch(() => undefined);
  }

  /** 立即采集落袋（切走标签 / 滚动停顿到点时调用）：
   *  开关关掉、预览类、引擎未挂载（量出来必是 0，存了只会覆盖真值）一律跳过；
   *  停在文档头（比例量不出 + 行号 1）不写——不拿「顶部」覆盖更深的旧位置；
   *  值没动（Δ<0.005 且行号相同）也不写——防写盘风暴 */
  function persistNow(tab: DocumentTab | undefined): void {
    if (!tab?.path || !opts.isEnabled()) return;
    if (isPreviewKind(tab.kind)) return; // 预览类没有稳定文本布局，比例没有意义
    const engine = opts.engineOf(tab);
    if (!engine) return;
    const ratio = engine.captureReadingRatio?.() ?? 0;
    const line = tab.cursorLine > 0 ? tab.cursorLine : 1;
    if (ratio <= 0 && line <= 1) return;
    const known = cache[tab.path];
    if (known && Math.abs(known.ratio - ratio) < 0.005 && known.line === line) return;
    cache = upsertReadingEntry(cache, tab.path, ratio, line, Date.now());
    writeBack();
  }

  /** 引擎是异步组件，激活那一帧 ref 可能为 null：照会话光标还原的套路重试等挂载
   *  （≤120 次 × 16ms ≈ 2s），等不到就放弃——文档照常打开，只是不定位。
   *  按标签 id 守门：等待期间用户切走时 activeId 已变，不拦会把新看的文档滚到
   *  旧标签的位置上 */
  function whenEngineReady(tabId: string, run: (engine: EngineHandle) => void): void {
    let tries = 0;
    const step = (): void => {
      if (tabs.activeId !== tabId) return; // 等待期间用户已切走：不再指手画脚
      const engine = opts.activeEngine();
      if (engine) {
        run(engine);
        return;
      }
      if (++tries > 120) return;
      setTimeout(step, 16);
    };
    void nextTick(step);
  }

  /** 恢复入口：ratio 优先（每帧按当前布局反算，跨窗口尺寸/字号仍指同一相对位置）；
   *  短文比例量不出（内容不足一屏被记 0）时行号兜底，走引擎既有 scrollToLine 通道。
   *  比例恢复经引擎内部的 scrollRestore 共享代次表，显式定位可随时作废它 */
  function tryRestore(tab: DocumentTab | undefined): void {
    if (!tab?.path || !opts.isEnabled()) return; // 开掉即不再恢复（已存数据保留）
    if (isPreviewKind(tab.kind)) return;
    const entry = cache[tab.path];
    if (!entry) return;
    if (entry.ratio > 0) {
      whenEngineReady(tab.id, (engine) => engine.restoreReadingRatio?.(entry.ratio));
    } else if (entry.line > 1) {
      whenEngineReady(tab.id, (engine) => engine.scrollToLine(entry.line));
    }
  }

  /** 启动时整表拉取进内存（必须赶在启动文件打开之前——openArgsFiles 激活标签会
   *  触发 onTabActivated 的恢复分支，晚一拍恢复就只能吃闭门羹）。
   *  读不到（首启无文件 / IO 故障）按「无历史」工作，不阻塞启动 */
  async function loadCache(): Promise<void> {
    try {
      cache = await getReadingPositions();
    } catch {
      cache = {};
    }
  }

  /** 会话活动标签预标「已恢复」：hydrateSession 回调在 activate 前调用——
   *  该标签的定位由会话光标还原（scrollToRestoredCursor）独占，两套恢复同帧互拽会抖 */
  function markRestored(tabId: string): void {
    doneTabs.add(tabId);
  }

  /** 切走即落袋（activeId watcher 第一段）：先撤未决定策器，再立即采旧标签真值 */
  function onTabSwitchAway(oldTab: DocumentTab | undefined): void {
    cancelPending();
    persistNow(oldTab);
  }

  /** 跨会话恢复入口（activeId watcher 第二段）：每次运行每标签只做一次；
   *  会话内像素档粒度更细，有像素档就让位——但无论让不让位都标记「已恢复」，
   *  再切回来时尊重用户当前进度，不把人拽回旧位置 */
  function onTabActivated(id: string | null, hasSessionPixel: boolean): void {
    if (!id || doneTabs.has(id)) return;
    doneTabs.add(id);
    if (hasSessionPixel) return;
    tryRestore(tabs.activeTab);
  }

  /** 滚动停顿采集（onSpyScroll 顺路）：按文件路径为 Key 防抖 1500ms——
   *  太频会写盘风暴（scroll 事件一直在跑），太迟则「停在文中直接关程序」来不及落袋 */
  function onScrollCapture(): void {
    if (!opts.isEnabled()) return; // 关掉连计时都不跑（数据保留，不删）
    const tab = tabs.activeTab;
    if (!tab?.path || isPreviewKind(tab.kind)) return;
    const path = tab.path;
    const prev = pendingByPath.get(path);
    if (prev !== undefined) clearTimeout(prev);
    pendingByPath.set(
      path,
      setTimeout(() => {
        pendingByPath.delete(path);
        // 计时期间用户可能已切走：活动路径对不上就放弃（真值已由 onTabSwitchAway 落袋）
        const current = tabs.activeTab;
        if (current?.path !== path) return;
        persistNow(current);
      }, READING_POS_DEBOUNCE_MS),
    );
  }

  return { loadCache, markRestored, onTabSwitchAway, onTabActivated, onScrollCapture };
}
