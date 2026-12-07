import { call } from './ipc';
import type { DocVersionContent, DocVersionMeta } from './types';

/**
 * 版本历史（功能组3-11，坑12）。快照存应用内部数据目录（app_config_dir/history），
 * 这里的 `path` 仅作定位哈希键，后端不读写用户盘上的文档本身。
 */

/** 列出某文档全部版本（新版在前；空 = 从未留存） */
export const listDocVersions = (path: string) =>
  call<DocVersionMeta[]>('list_doc_versions', { path });

/** 读取单版完整内容 */
export const getDocVersion = (path: string, id: string) =>
  call<DocVersionContent>('get_doc_version', { path, id });

/** 留存一版：后端按设置上限自动淘汰最旧未锁定条目 */
export const saveDocVersion = (path: string, content: string) =>
  call<DocVersionMeta>('save_doc_version', { path, content });

/** 删除单版 */
export const deleteDocVersion = (path: string, id: string) =>
  call<void>('delete_doc_version', { path, id });

/** 按当前设置上限立即整档修剪（调小上限后对存量版本生效） */
export const pruneDocVersions = (path: string) =>
  call<void>('prune_doc_versions', { path });
