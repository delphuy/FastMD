import { nextTick } from 'vue';

/** 只有编辑器的内容确实变化后，才移除原闪念；无法确认时保留原文。 */
export async function archiveFleetingNote(
  text: string,
  insert: ((text: string) => boolean) | null,
  content: () => string,
  remove: () => Promise<void>,
): Promise<boolean> {
  if (!insert || !text) return false;
  const before = content();
  if (!insert(text)) return false;
  await nextTick();
  if (content() === before) return false;
  await remove();
  return true;
}
