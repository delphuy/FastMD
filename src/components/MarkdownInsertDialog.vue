<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { FolderOpen, Plus, Minus, X } from '@lucide/vue';
import { useI18n } from '../i18n';
import { useFilePickerStore } from '../stores/filePickerStore';
import { useDialogClose } from '../composables/useDialogClose';
import type { TableAlign } from '../utils/mdTable';

interface InsertTableData { header: string[]; rows: string[][]; align: TableAlign[] }
const props = defineProps<{ kind: 'table' | 'link' | 'image' | 'file'; table?: InsertTableData; selected?: string; docPath: string | null }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'submit', value: { text: string; address: string; table?: InsertTableData }): void }>();
const { t } = useI18n();
const { maskCloses } = useDialogClose();
const picker = useFilePickerStore();
const dialog = ref<HTMLElement | null>(null);
const text = ref(props.selected ?? '');
const address = ref('');
const error = ref('');
const columns = props.table ? Math.max(props.table.header.length, ...props.table.rows.map(row => row.length)) : 3;
const header = ref<string[]>(props.table ? [...props.table.header, ...Array(columns - props.table.header.length).fill('')] : ['', '', '']);
const rows = ref<string[][]>(props.table ? props.table.rows.map(row => [...row, ...Array(columns - row.length).fill('')]) : [['', '', ''], ['', '', '']]);
const align = ref<TableAlign[]>(props.table ? [...props.table.align, ...Array(columns - props.table.align.length).fill('none')] : ['none', 'none', 'none']);
const title = computed(() => t(`insertTools.${props.kind === 'table' && props.table ? 'editTable' : props.kind}`));

async function browse(): Promise<void> {
  const p = await picker.open({ mode: 'file', title: t('insertTools.browse'), initialPath: props.docPath?.replace(/[\\/][^\\/]*$/, '') ?? '' });
  if (!p) return;
  address.value = p;
  if (!text.value) text.value = p.split(/[\\/]/).pop() ?? p;
}
function addRow(): void { rows.value.push(header.value.map(() => '')); }
function removeRow(): void { if (rows.value.length) rows.value.pop(); }
function addColumn(): void { header.value.push(''); align.value.push('none'); rows.value.forEach(row => row.push('')); }
function removeColumn(): void { if (header.value.length <= 1) return; header.value.pop(); align.value.pop(); rows.value.forEach(row => row.pop()); }
function submit(): void {
  if (props.kind === 'table') {
    emit('submit', { text: '', address: '', table: { header: header.value, rows: rows.value, align: align.value } });
    return;
  }
  const dest = address.value.trim();
  if (!dest) { error.value = t('insertTools.required'); return; }
  if ((props.kind === 'image' && !/^https?:\/\//i.test(dest)) || (props.kind === 'link' && !/^(https?:\/\/|mailto:|#)/i.test(dest))) {
    error.value = t('insertTools.invalidUrl'); return;
  }
  emit('submit', { text: text.value.trim(), address: dest });
}
function onKey(e: KeyboardEvent): void {
  if (picker.visible) return;
  if (e.key === 'Escape') { e.stopPropagation(); emit('close'); }
  if (e.key === 'Tab') {
    const items = dialog.value?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)');
    if (!items?.length) return;
    if (e.shiftKey && document.activeElement === items[0]) { e.preventDefault(); items[items.length - 1].focus(); }
    else if (!e.shiftKey && document.activeElement === items[items.length - 1]) { e.preventDefault(); items[0].focus(); }
  }
}
watch(() => props.kind, () => { error.value = ''; });
document.addEventListener('keydown', onKey, true);
void nextTick(() => dialog.value?.querySelector<HTMLInputElement>('input')?.focus());
onBeforeUnmount(() => document.removeEventListener('keydown', onKey, true));
</script>

<template>
  <Teleport to="body">
    <div class="insert-mask" @click.self="maskCloses() && emit('close')">
      <section ref="dialog" class="insert-dialog" role="dialog" aria-modal="true" :aria-label="title">
        <header><strong>{{ title }}</strong><button class="icon" :aria-label="t('insertTools.cancel')" @click="emit('close')"><X :size="18" /></button></header>
        <div v-if="kind === 'table'" class="table-content">
          <div class="table-actions">
            <button @click="addRow"><Plus :size="14" />{{ t('insertTools.addRow') }}</button>
            <button :disabled="!rows.length" @click="removeRow"><Minus :size="14" />{{ t('insertTools.removeRow') }}</button>
            <button @click="addColumn"><Plus :size="14" />{{ t('insertTools.addColumn') }}</button>
            <button :disabled="header.length <= 1" @click="removeColumn"><Minus :size="14" />{{ t('insertTools.removeColumn') }}</button>
          </div>
          <div class="grid-scroll"><table><tbody>
            <tr><th>{{ t('insertTools.header') }}</th><td v-for="(_, c) in header" :key="c"><input v-model="header[c]" :aria-label="`${t('insertTools.header')} ${c + 1}`" /></td></tr>
            <tr v-for="(row, r) in rows" :key="r"><th>{{ t('insertTools.row', { n: r + 1 }) }}</th><td v-for="(_, c) in header" :key="c"><input v-model="row[c]" :aria-label="`${t('insertTools.row', { n: r + 1 })} ${c + 1}`" /></td></tr>
          </tbody></table></div>
        </div>
        <form v-else class="fields" @submit.prevent="submit">
          <label>{{ t('insertTools.text') }}<input v-model="text" /></label>
          <label>{{ t(kind === 'image' ? 'insertTools.imageAddress' : kind === 'file' ? 'insertTools.fileAddress' : 'insertTools.address') }}
            <span class="address"><input v-model="address" /><button v-if="kind === 'file'" type="button" @click="browse"><FolderOpen :size="15" />{{ t('insertTools.browse') }}</button></span>
          </label>
          <p v-if="error" class="error" role="alert">{{ error }}</p>
        </form>
        <footer><button @click="emit('close')">{{ t('insertTools.cancel') }}</button><button class="primary" @click="submit">{{ t('insertTools.confirm') }}</button></footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.insert-mask { position: fixed; inset: 0; z-index: calc(var(--mk-z-dialog) - 1); display: grid; place-items: center; background: rgb(0 0 0 / 0.38); padding: 24px; }
.insert-dialog { width: min(720px, 100%); max-height: min(82vh, 800px); overflow: auto; background: var(--mk-bg); color: var(--mk-fg); border: 1px solid var(--mk-border); border-radius: 12px; box-shadow: 0 18px 55px rgb(0 0 0 / 0.25); }
header, footer { display: flex; align-items: center; gap: 10px; padding: 16px 20px; }
header { justify-content: space-between; border-bottom: 1px solid var(--mk-border); }
footer { justify-content: flex-end; border-top: 1px solid var(--mk-border); }
button { display: inline-flex; align-items: center; justify-content: center; gap: 5px; border: 1px solid var(--mk-border); border-radius: 6px; padding: 7px 10px; background: var(--mk-bg); color: var(--mk-fg); cursor: pointer; }
button:hover { background: var(--mk-hover); } button:disabled { opacity: .45; cursor: default; } .icon { border: 0; padding: 4px; }
.primary { background: var(--mk-accent); color: var(--mk-accent-fg); } .primary:hover { background: var(--mk-accent); opacity: .85; }
.fields, .table-content { padding: 20px; } .fields { display: grid; gap: 16px; }
label { display: grid; gap: 7px; font-size: 13px; } input { width: 100%; min-width: 0; padding: 8px; border: 1px solid var(--mk-border); border-radius: 6px; background: var(--mk-bg); color: var(--mk-fg); }
input:focus { outline: var(--mk-focus-ring); } .address { display: flex; gap: 8px; } .address button { white-space: nowrap; }
.error { color: var(--mk-danger); margin: 0; font-size: 12px; }
.table-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 14px; } .table-actions button { font-size: 12px; }
.grid-scroll { overflow: auto; max-height: 45vh; } table { border-collapse: separate; border-spacing: 5px; } th { font-size: 12px; white-space: nowrap; text-align: left; color: var(--mk-fg-muted); } td { min-width: 145px; }
</style>
