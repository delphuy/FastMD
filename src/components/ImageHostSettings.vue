<script setup lang="ts">
import { ref, watch } from 'vue';
import { useI18n } from '../i18n';
import { useSettingsStore } from '../stores/settingsStore';
import { ImageHostValidationError, importInstalledImageHost, importedImageHostKinds, mergeImportedImageHost, normalizeImageHost, switchImageHost, testImageHost, updateImageHost, type ImageHostKind } from '../utils/imageHost';

const { t } = useI18n();
const settings = useSettingsStore();
const draft = ref(normalizeImageHost(settings.settings.imageHost));
const busy = ref(false);
const message = ref('');
const failed = ref(false);
watch(() => settings.settings.imageHost, value => { draft.value = normalizeImageHost(value); }, { deep: false });
function changeProvider(event: Event): void { draft.value = switchImageHost(draft.value, (event.target as HTMLSelectElement).value as ImageHostKind); message.value = ''; }
async function save(): Promise<void> {
  await settings.update({ imageHost: updateImageHost(draft.value, {}) });
  failed.value = false; message.value = t('imageHost.saved');
}
async function importPrevious(): Promise<void> {
  busy.value = true; message.value = '';
  try {
    const value = await importInstalledImageHost();
    if (!value) { failed.value = true; message.value = t('imageHost.noConfig'); return; }
    const kinds = importedImageHostKinds(value);
    if (!kinds.length) { failed.value = true; message.value = t('imageHost.noConfig'); return; }
    draft.value = mergeImportedImageHost(draft.value, value);
    failed.value = false;
    const names: Record<ImageHostKind, string> = { gitee: 'Gitee', github: 'GitHub', oss: t('imageHost.oss') };
    message.value = t('imageHost.importedProviders', { providers: kinds.map(kind => names[kind]).join(', ') });
    const missing = (['gitee', 'github', 'oss'] as const).filter(kind => !kinds.includes(kind));
    if (missing.length) message.value += ` ${t('imageHost.importedMissing', { providers: missing.map(kind => names[kind]).join(', ') })}`;
  } catch { failed.value = true; message.value = t('imageHost.failed'); }
  finally { busy.value = false; }
}
async function test(): Promise<void> {
  busy.value = true; message.value = '';
  try { await testImageHost(draft.value); failed.value = false; message.value = t('imageHost.tested'); }
  catch (err) { failed.value = true; message.value = err instanceof ImageHostValidationError ? t(err.code === 'INVALID_STORAGE_PATH' ? 'imageHost.invalidPath' : 'imageHost.invalidCdn') : t('imageHost.failed'); }
  finally { busy.value = false; }
}
</script>
<template>
  <section class="image-host-settings">
    <h3>{{ t('imageHost.title') }}</h3>
    <label><span>{{ t('imageHost.mode') }}</span><select v-model="draft.uploadMode"><option value="local">{{ t('imageHost.local') }}</option><option value="host">{{ t('imageHost.host') }}</option></select></label>
    <p class="hint">{{ t('imageHost.modeHint') }}</p>
    <template v-if="draft.uploadMode === 'host'">
      <label><span>{{ t('imageHost.provider') }}</span><select :value="draft.kind" @change="changeProvider"><option value="gitee">Gitee</option><option value="github">GitHub</option><option value="oss">{{ t('imageHost.oss') }}</option></select></label>
      <template v-if="draft.kind !== 'oss'">
        <label><span>{{ t('imageHost.username') }}</span><input v-model.trim="draft.username" autocomplete="off" /></label>
        <label><span>{{ t('imageHost.repo') }}</span><input v-model.trim="draft.repo" autocomplete="off" /></label>
        <label><span>{{ t('imageHost.branch') }}</span><input v-model.trim="draft.branch" autocomplete="off" /></label>
        <label><span>{{ t('imageHost.token') }}</span><input v-model="draft.token" type="password" autocomplete="new-password" /></label>
        <label v-if="draft.kind === 'github'"><span>{{ t('imageHost.useCdn') }}</span><input v-model="draft.useCdn" type="checkbox" /></label>
      </template>
      <template v-else>
        <label><span>{{ t('imageHost.region') }}</span><input v-model.trim="draft.region" placeholder="cn-hangzhou" autocomplete="off" /></label>
        <label><span>{{ t('imageHost.bucket') }}</span><input v-model.trim="draft.bucket" autocomplete="off" /></label>
        <label><span>{{ t('imageHost.accessKeyId') }}</span><input v-model.trim="draft.accessKeyId" type="password" autocomplete="new-password" /></label>
        <label><span>{{ t('imageHost.accessKeySecret') }}</span><input v-model="draft.accessKeySecret" type="password" autocomplete="new-password" /></label>
        <label><span>{{ t('imageHost.cdnHost') }}</span><input v-model.trim="draft.cdnHost" placeholder="https://" autocomplete="off" /></label>
        <p class="hint">{{ t('imageHost.cdnHostHint') }}</p>
      </template>
      <label><span>{{ t('imageHost.path') }}</span><input v-model.trim="draft.path" autocomplete="off" /></label>
      <p class="hint">{{ t('imageHost.testHint') }}</p>
    </template>
    <div class="actions">
      <button :disabled="busy" @click="importPrevious">{{ t('imageHost.import') }}</button>
      <button v-if="draft.uploadMode === 'host'" :disabled="busy" @click="test">{{ busy ? t('imageHost.testing') : t('imageHost.test') }}</button>
      <button :disabled="busy" class="primary" @click="save">{{ t('imageHost.save') }}</button>
    </div>
    <p v-if="message" class="message" :class="{ failed }" role="status">{{ message }}</p>
  </section>
</template>
<style scoped>
.image-host-settings { border-top: 1px solid var(--mk-border); margin-top: 20px; padding-top: 14px; }
h3 { font-size: 14px; margin: 0 0 12px; } label { display: flex; align-items: center; justify-content: space-between; gap: 14px; min-height: 38px; font-size: 13px; }
input:not([type='checkbox']), select { width: min(55%, 300px); padding: 6px 8px; border: 1px solid var(--mk-border); border-radius: 5px; color: var(--mk-fg); background: var(--mk-bg); }
.hint { font-size: 12px; color: var(--mk-fg-muted); margin: 5px 0 12px; line-height: 1.5; }
.actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 7px; margin-top: 12px; }
button { padding: 6px 10px; border: 1px solid var(--mk-border); border-radius: 5px; background: var(--mk-bg); color: var(--mk-fg); cursor: pointer; } button:hover { background: var(--mk-hover); } button:disabled { opacity: .5; }
.primary { background: var(--mk-accent); color: var(--mk-accent-fg); }.message { font-size: 12px; color: var(--mk-fg); }.message.failed { color: var(--mk-danger); }
</style>
