<script setup lang="ts">
import { computed } from 'vue';
import { useSettingsStore } from '../stores/settingsStore';
import { useI18n } from '../i18n';
import type { AppSettings, DarkPalette, LightPalette } from '../api/types';

const settings = useSettingsStore();
const { t } = useI18n();

/** 明色六套（顺序 = LightPalette 联合类型顺序，新增色板排尾部） */
const LIGHT_PALETTES: Array<{ id: LightPalette; label: string }> = [
  { id: 'paper', label: 'settings.palPaper' },
  { id: 'fog', label: 'settings.palFog' },
  { id: 'sepia', label: 'settings.palSepia' },
  { id: 'azure', label: 'settings.palAzure' },
  { id: 'sage', label: 'settings.palSage' },
  { id: 'rose', label: 'settings.palRose' },
];

/** 暗色六套（顺序 = DarkPalette 联合类型顺序，新增色板排尾部） */
const DARK_PALETTES: Array<{ id: DarkPalette; label: string }> = [
  { id: 'graphite', label: 'settings.palGraphite' },
  { id: 'midnight', label: 'settings.palMidnight' },
  { id: 'ember', label: 'settings.palEmber' },
  { id: 'nebula', label: 'settings.palNebula' },
  { id: 'forest', label: 'settings.palForest' },
  { id: 'plum', label: 'settings.palPlum' },
];

/**
 * 只列当前解析模式（明/暗）下的六套卡片——沿用原下拉选择器的既有语义：
 * 明暗各存一个字段（themePaletteLight / themePaletteDark），「跟随系统」时
 * 白天与夜里各自保留上一次选中的配色，不会来回被覆盖。
 */
const palettes = computed(() => (settings.isDark ? DARK_PALETTES : LIGHT_PALETTES));

/** 当前解析模式选中的配色 id（store getter：dark 取 themePaletteDark，light 取 themePaletteLight） */
const current = computed(() => settings.palette);

/** 点卡片：按当前模式只写入对应那一路字段，另一路不动（「跟随系统」互不覆盖语义保持不变） */
function pick(id: LightPalette | DarkPalette) {
  void settings.update(
    settings.isDark
      ? { themePaletteDark: id as AppSettings['themePaletteDark'] }
      : { themePaletteLight: id as AppSettings['themePaletteLight'] },
  );
}
</script>

<template>
  <div class="tg-gallery" role="radiogroup" :aria-label="t('settings.themePalette')">
    <button
      v-for="p in palettes"
      :key="p.id"
      type="button"
      class="tg-card"
      :class="{ on: current === p.id }"
      :data-pal="p.id"
      role="radio"
      :aria-checked="current === p.id"
      @click="pick(p.id)"
    >
      <!-- 迷你主题窗：卡片经 .tg-card[data-pal] 挂上该板 --mk-* 定义（见 global.css 色板区），预览观感与定义同源 -->
      <span class="tg-preview" aria-hidden="true">
        <span class="tg-word">Aa</span>
        <span class="tg-chip">Aa</span>
      </span>
      <span class="tg-name">{{ t(p.label) }}</span>
      <span class="tg-check" aria-hidden="true">✓</span>
    </button>
  </div>
</template>
