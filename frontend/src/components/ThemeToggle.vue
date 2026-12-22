<template>
  <div
    class="hb-theme-toggle"
    :class="{ 'hb-theme-toggle--light': isLight, 'hb-theme-toggle--compact': compact }"
    role="group"
    aria-label="Appearance"
  >
    <span class="hb-theme-toggle__thumb" :class="{ 'is-light': isLight }"></span>
    <button
      type="button"
      class="hb-theme-toggle__btn"
      :class="{ 'is-active': !isLight }"
      :aria-pressed="!isLight"
      :title="t('Mwonekano wa Giza', 'Dark mode')"
      @click="setMode('dark')"
    >
      <i class="fas fa-moon"></i>
      <span v-if="!compact" class="hb-theme-toggle__label">{{ t('Giza', 'Dark') }}</span>
    </button>
    <button
      type="button"
      class="hb-theme-toggle__btn"
      :class="{ 'is-active': isLight }"
      :aria-pressed="isLight"
      :title="t('Mwonekano wa Mwanga', 'Light mode')"
      @click="setMode('light')"
    >
      <i class="fas fa-sun"></i>
      <span v-if="!compact" class="hb-theme-toggle__label">{{ t('Mwanga', 'Light') }}</span>
    </button>
  </div>
</template>

<script setup>
import { useThemeStore } from '../stores/theme'
import { translateHotspot } from '../utils/hotspotI18n'

defineProps({
  compact: { type: Boolean, default: false }
})

const theme = useThemeStore()
const { isLight, setMode } = theme
const t = translateHotspot
</script>

<style scoped>
.hb-theme-toggle {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: 9999px;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.12);
  flex-shrink: 0;
}
.hb-theme-toggle--light {
  background: #F1EBE4;
  border-color: #E4DBD0;
}
.hb-theme-toggle__thumb {
  position: absolute;
  top: 3px;
  left: 3px;
  width: calc(50% - 3px);
  height: calc(100% - 6px);
  border-radius: 9999px;
  background: linear-gradient(135deg, #FF7A30, #EA6A24);
  box-shadow: 0 2px 8px rgba(234, 106, 36, 0.35), inset 0 1px 0 rgba(255, 255, 255, 0.4);
  transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1);
  pointer-events: none;
}
.hb-theme-toggle__thumb.is-light { transform: translateX(100%); }
.hb-theme-toggle__btn {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 34px;
  height: 28px;
  padding: 0 10px;
  border: none;
  border-radius: 9999px;
  background: transparent;
  color: rgba(255, 255, 255, 0.6);
  font-family: inherit;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  transition: color 0.2s ease;
}
.hb-theme-toggle--light .hb-theme-toggle__btn { color: #8A7E74; }
.hb-theme-toggle__btn.is-active { color: #fff; }
.hb-theme-toggle__btn i { font-size: 11px; }
.hb-theme-toggle__label { line-height: 1; }
.hb-theme-toggle--compact .hb-theme-toggle__btn { min-width: 30px; padding: 0 7px; }
</style>
