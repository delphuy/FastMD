import { call } from './ipc';
import type { ReadingPosMap } from './types';

/**
 * 阅读位置记忆（功能组3-13，坑13）：reading-pos.json 的 IPC 封装。
 * 命令名锁定 AGENTS.md §1.3 契约表第 13 行：get_reading_positions /
 * set_reading_positions（复数 = 整表 set）。
 *
 * 数据流（upsert / 200 条 LRU 淘汰 / 入参夹紧全在前端内存表里做，
 * 见 src/composables/useReadingPosition.ts；Rust 侧是无状态存储）：
 * - 启动时整表拉取进内存（get 一次），之后恢复 / 记录都不再读盘；
 * - 采集时本地 upsert 内存表，按文件路径为 Key 防抖 1500ms 后整表写回；
 * - 切走标签时取消未决定策器并立即整表落袋（覆盖「停在文中直接关程序」）。
 * IPC 失败一律由上层静默吞掉——位置记忆是锦上添花，不值得弹错打断用户。
 */

/** 全量拉取阅读位置表（启动时一次载入内存缓存，之后不再读盘） */
export const getReadingPositions = () => call<ReadingPosMap>('get_reading_positions', {});

/** 整表写回存档（防抖停顿 / 切标签落袋时调用；Rust 侧原子写盘） */
export const setReadingPositions = (map: ReadingPosMap) =>
  call<void>('set_reading_positions', { map });
