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
