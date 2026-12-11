/** 将历史记录固定到打开弹窗时的标签和路径，避免切换标签后写错文档。 */
export function resolveHistoryTarget<T extends { id: string; path: string | null }>(
  tabs: T[], id: string | null, path: string,
): T | null {
  return tabs.find((tab) => tab.id === id && tab.path === path) ?? null;
}

/** 恢复前先留档；等待期间正文或目标变化时中止，避免覆盖新输入。 */
export async function restoreHistorySafely(
  version: string,
  read: () => string,
  update: (content: string) => void,
  snapshot: (content: string) => Promise<unknown>,
  save: () => Promise<boolean>,
  isValid: () => boolean = () => true,
): Promise<boolean> {
  const before = read();
  try {
    await snapshot(before);
  } catch {
    return false;
  }
  if (!isValid() || read() !== before) return false;
  update(version);
  return save();
}
