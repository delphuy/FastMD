import { call } from './ipc';
import type { FleetingNote } from './types';

/**
 * 闪念（功能清单#22）：整表读写应用数据目录的 fleeting-notes.json
 * （安装态 $APPCONFIG / 便携态 EXE 同级 fastmd-data），前端零文件 IO。
 *
 * appendFleetingToDoc 写用户文档路径（后端先过 ADR-01 授权白名单再做
 * 编码安全的尾部追加），是「归档到其他文档」的通路；当前文档归档
 * 走编辑器 insert，不经此命令。
 */

/** 读整表（抽屉打开时懒加载；空 = 还没有闪念） */
export const getFleetingNotes = () =>
  call<FleetingNote[]>('get_fleeting_notes');

/** 写整表（全量覆盖语义：增删归档后立即整表落盘） */
export const saveFleetingNotes = (notes: FleetingNote[]) =>
  call<void>('save_fleeting_notes', { notes });

/** 把一条闪念文本追加进指定文档（编码安全：UTF-8 原样 / GBK、UTF-16 按原编码转码） */
export const appendFleetingToDoc = (path: string, text: string) =>
  call<void>('append_fleeting_to_doc', { path, text });
