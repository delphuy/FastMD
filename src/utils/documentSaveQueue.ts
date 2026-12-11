/** 同一标签的落盘请求按提交顺序执行，失败不会阻塞后续保存。 */
const pending = new Map<string, Promise<void>>();

export function queueDocumentSave<T>(id: string, operation: () => Promise<T>): Promise<T> {
  const previous = pending.get(id) ?? Promise.resolve();
  const result = previous.then(operation);
  const settled = result.then(() => undefined, () => undefined);
  pending.set(id, settled);
  void settled.then(() => {
    if (pending.get(id) === settled) pending.delete(id);
  });
  return result;
}

/** 关闭前逐个保存，取消、失败或保存期间再次修改均保留标签。 */
export async function saveTabsForClose<T extends { isDirty: boolean }>(
  tabs: T[],
  save: (tab: T) => Promise<boolean>,
): Promise<boolean> {
  for (const tab of tabs) {
    if (tab.isDirty && !(await save(tab))) return false;
  }
  return tabs.every((tab) => !tab.isDirty);
}
