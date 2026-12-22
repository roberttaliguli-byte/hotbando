import { defineStore } from 'pinia'
import { ref, computed } from 'vue'

const STORAGE_KEY = 'hotbando_theme'
const VALID_MODES = ['dark', 'light']

function readStoredMode() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (VALID_MODES.includes(saved)) return saved
  } catch { /* storage unavailable */ }
  return null
}

function systemPrefersLight() {
  try {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches
  } catch { return false }
}

function queryMode() {
  try {
    const value = new URLSearchParams(window.location.search).get('theme')
    if (VALID_MODES.includes(value)) return value
  } catch { /* ignore */ }
  return null
}

function initialMode() {
  return queryMode() || readStoredMode() || (systemPrefersLight() ? 'light' : 'dark')
}

export const useThemeStore = defineStore('theme', () => {
  // Default dark keeps the signature HotBando look; stored choice wins.
  const mode = ref(initialMode())
  const isLight = computed(() => mode.value === 'light')
  const isDark = computed(() => mode.value === 'dark')

  function apply() {
    if (typeof document === 'undefined') return
    const root = document.documentElement
    root.setAttribute('data-theme', mode.value)
    root.style.colorScheme = mode.value
    const meta = document.querySelector('meta[name="theme-color"]')
    if (meta) meta.setAttribute('content', mode.value === 'light' ? '#F7F5F2' : '#0A0A0F')
    try { localStorage.setItem(STORAGE_KEY, mode.value) } catch { /* ignore */ }
  }

  function setMode(next) {
    if (!VALID_MODES.includes(next)) return
    mode.value = next
    apply()
  }

  function toggle() {
    setMode(mode.value === 'dark' ? 'light' : 'dark')
  }

  function init() {
    apply()
    try {
      const mq = window.matchMedia('(prefers-color-scheme: light)')
      if (mq && typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', (e) => {
          // Only follow OS changes when the user has not chosen explicitly.
          if (!readStoredMode()) setMode(e.matches ? 'light' : 'dark')
        })
      }
    } catch { /* ignore */ }
  }

  return { mode, isLight, isDark, apply, setMode, toggle, init }
})
