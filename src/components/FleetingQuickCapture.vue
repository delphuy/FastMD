<script setup lang="ts">
/**
 * 闪念快速录入区（功能清单#22）：多行文本框，Enter 保存、Shift+Enter 换行。
 * 只管输入与上抛，落库持久化在 FleetingDrawer / fleetingStore 层。
 * 中文输入法选词的 Enter 带 isComposing 标记，不当作保存（同 Workbench 口径）。
 */
import { ref } from 'vue';
import { useI18n } from '../i18n';

const emit = defineEmits<{
  /** 提交一段非空文本（已 trim；组件随即清空并重新聚焦） */
  (e: 'save', text: string): void;
}>();

const { t } = useI18n();
const text = ref('');
const boxRef = ref<HTMLTextAreaElement | null>(null);

function onKeydown(e: KeyboardEvent) {
  // Enter 保存 / Shift+Enter 换行（textarea 默认行为）；组合态 Enter 归输入法
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    commit();
  }
}

function commit() {
  const v = text.value.trim();
  if (!v) return;
  emit('save', v);
  text.value = '';
  boxRef.value?.focus();
}

/** 抽屉打开时把焦点放进输入框（Workbench 挂载后调用） */
defineExpose({
  focus: () => boxRef.value?.focus(),
});
</script>

<template>
  <textarea
    ref="boxRef"
    v-model="text"
    class="mk-fleeting-input"
    rows="2"
    :placeholder="t('fleeting.placeholder')"
    @keydown="onKeydown"
  />
</template>

<style scoped>
.mk-fleeting-input {
  width: 100%;
  resize: none;
  box-sizing: border-box;
  padding: 8px 10px;
  font: inherit;
  font-size: 13px;
  line-height: 1.6;
  color: var(--mk-fg);
  background: var(--mk-bg);
  border: 1px solid var(--mk-border);
  border-radius: 8px;
  max-height: 160px;
  overflow-y: auto;
}
.mk-fleeting-input:focus {
  outline: none;
  border-color: var(--mk-accent);
}
.mk-fleeting-input::placeholder {
  color: var(--mk-fg-muted);
}
</style>
