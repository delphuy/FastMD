<script setup lang="ts">
import { computed, ref } from 'vue';
import { ChevronDown, ChevronRight, File, Link2, List, Hash } from '@lucide/vue';
import { useI18n } from '../i18n';

const props = defineProps<{ html: string }>();
const emit = defineEmits<{ (e: 'open', href: string, wikiTarget: string, wikiAnchor: string): void }>();
const { t } = useI18n();
const expanded = ref(false);
const groups = ref({ web: true, files: true, anchors: true });
const links = computed(() => {
  const result: Record<'web' | 'files' | 'anchors', Array<{ href: string; label: string; wikiTarget: string; wikiAnchor: string }>> = { web: [], files: [], anchors: [] };
  const doc = new DOMParser().parseFromString(props.html, 'text/html');
  for (const a of doc.querySelectorAll('a')) {
    const href = a.getAttribute('href') ?? '';
    const wikiTarget = a.getAttribute('data-wiki-target') ?? '';
    if (!href && !wikiTarget) continue;
    const kind = href.startsWith('#') ? 'anchors' : /^(https?:\/\/|mailto:)/i.test(href) ? 'web' : 'files';
    if (!wikiTarget && kind === 'files' && /^[a-z][a-z0-9+.-]*:/i.test(href) && !/^[a-z]:/i.test(href)) continue;
    result[kind].push({ href, label: a.textContent?.trim() || wikiTarget || href, wikiTarget, wikiAnchor: a.getAttribute('data-wiki-anchor') ?? '' });
  }
  return result;
});
</script>
<template>
  <aside class="links-panel">
    <button class="panel-toggle" :aria-expanded="expanded" @click="expanded = !expanded"><List :size="16" />{{ t('insertTools.links') }}<ChevronDown v-if="expanded" :size="15" /><ChevronRight v-else :size="15" /></button>
    <div v-if="expanded" class="panel-body">
      <p v-if="!links.web.length && !links.files.length && !links.anchors.length" class="empty">{{ t('insertTools.empty') }}</p>
      <section v-for="group in (['web', 'files', 'anchors'] as const)" :key="group" v-show="links[group].length">
        <button class="group" :aria-expanded="groups[group]" @click="groups[group] = !groups[group]"><ChevronDown v-if="groups[group]" :size="14" /><ChevronRight v-else :size="14" /><Link2 v-if="group === 'web'" :size="14" /><File v-else-if="group === 'files'" :size="14" /><Hash v-else :size="14" />{{ t(`insertTools.${group}`) }} <span>{{ links[group].length }}</span></button>
        <div v-if="groups[group]" class="entries"><button v-for="(link, i) in links[group]" :key="i" :title="link.href || link.wikiTarget" @click="emit('open', link.href, link.wikiTarget, link.wikiAnchor)">{{ link.label }}</button></div>
      </section>
    </div>
  </aside>
</template>
<style scoped>
.links-panel { position: absolute; z-index: 4; right: 20px; top: 14px; width: 240px; color: var(--mk-fg); font-size: 12px; }
button { font: inherit; color: inherit; cursor: pointer; }
.panel-toggle { margin-left: auto; display: flex; align-items: center; gap: 7px; padding: 7px 10px; border: 1px solid var(--mk-border); border-radius: 8px; background: var(--mk-bg); box-shadow: 0 4px 12px rgb(0 0 0 / .1); }
.panel-body { max-height: min(55vh, 460px); overflow: auto; margin-top: 6px; padding: 6px; border: 1px solid var(--mk-border); border-radius: 9px; background: var(--mk-bg); box-shadow: 0 8px 24px rgb(0 0 0 / .15); }
.group { display: flex; align-items: center; gap: 6px; width: 100%; border: 0; border-radius: 5px; padding: 8px 5px; background: transparent; text-align: left; font-weight: 600; }
.group span { margin-left: auto; color: var(--mk-fg-muted); font-weight: 400; }
.entries { display: grid; padding-left: 23px; }.entries button { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: left; background: transparent; border: 0; border-radius: 5px; padding: 6px; }.group:hover, .entries button:hover { background: var(--mk-hover); }.empty { padding: 6px; color: var(--mk-fg-muted); }
</style>
