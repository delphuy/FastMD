import { defineStore } from 'pinia';
import { getFleetingNotes, saveFleetingNotes } from '../api/fleetingApi';
import type { FleetingNote } from '../api/types';
import { queueDocumentSave } from '../utils/documentSaveQueue';

/**
 * 闪念（功能清单#22）状态：内存即真相源，任何增删后立即整表落盘（全量覆盖语义）。
 * 懒加载：抽屉首次打开才拉数据，启动零 IPC。load/persist 的失败不在 store 内
 * 提示（文案归 UI 层 i18n），错误原样上抛由组件 toast。
 */

/** 条目 id：优先 crypto.randomUUID（跨会话稳定）；不可用时时间戳 + 随机段兜底 */
function nextNoteId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `note-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export const useFleetingStore = defineStore('fleeting', {
  state: () => ({
    /** 闪念列表（新的在前；磁盘序即内存序） */
    notes: [] as FleetingNote[],
    /** 已加载标记：防止抽屉反复开关时重复拉数据 */
    loaded: false,
    loading: false,
  }),
  actions: {
    /** 懒加载整表（已加载且非 force 直接跳过）。失败时保持未加载态，下次再试 */
    async load(force = false) {
      if ((this.loaded && !force) || this.loading) return;
      this.loading = true;
      try {
        await queueDocumentSave('fleeting-notes', async () => {
          const notes = await getFleetingNotes();
          notes.sort((a, b) => b.createdAtMs - a.createdAtMs);
          this.notes = notes;
          this.loaded = true;
        });
      } finally {
        this.loading = false;
      }
    },
    /** 整表落盘（增删后由 add/remove 内部调用，全量覆盖） */
    async persist() {
      await saveFleetingNotes(this.notes.slice());
    },
    /** 新增一条（新的在前）。落盘失败回滚内存态再上抛，内存与磁盘不脱节 */
    async add(text: string) {
      const note: FleetingNote = { id: nextNoteId(), text, createdAtMs: Date.now() };
      await queueDocumentSave('fleeting-notes', async () => {
        if (!this.loaded) throw new Error('闪念尚未加载');
        const next = [note, ...this.notes];
        await saveFleetingNotes(next);
        this.notes = next;
      });
    },
    /** 删除一条。落盘失败把条目插回原位再上抛 */
    async remove(id: string) {
      await queueDocumentSave('fleeting-notes', async () => {
        if (!this.loaded) throw new Error('闪念尚未加载');
        const next = this.notes.filter((note) => note.id !== id);
        if (next.length === this.notes.length) return;
        await saveFleetingNotes(next);
        this.notes = next;
      });
    },
  },
});
