<template>
  <div class="hb-install-card" :class="{ 'is-compact': compact }">
    <div class="hb-install-top">
      <div class="hb-install-icon"><i class="fa-solid fa-mobile-screen-button"></i></div>
      <div class="hb-install-copy">
        <p class="hb-install-title">{{ t('Weka App ya HotBando', 'Install the HotBando App') }}</p>
        <p class="hb-install-sub">
          {{ t('Tumia kila siku popote ulipo — ofa, vifurushi na zawadi. Ukiwa kwenye WiFi ya HotBando unapata intaneti kamili na matumizi.', 'Use it every day anywhere — offers, bundles and rewards. On HotBando WiFi you get full internet, balance and usage.') }}
        </p>
      </div>
    </div>

    <button
      v-if="canInstall"
      type="button"
      class="hb-install-btn"
      :disabled="installing"
      @click="install"
    >
      <i class="fa-solid" :class="installing ? 'fa-circle-notch fa-spin' : 'fa-download'"></i>
      {{ installing ? t('Inasakinisha...', 'Installing...') : t('Weka App Sasa', 'Install App Now') }}
    </button>

    <div v-else class="hb-install-guide">
      <template v-if="isEmbeddedWebView && isAndroid">
        <p class="font-semibold">{{ t('Fungua ukurasa kamili kwenye simu yako:', 'Open the full page on your phone:') }}</p>
        <div class="hb-install-actions">
          <a :href="chromeIntentUrl" class="hb-install-btn hb-install-btn--inline">
            <i class="fa-solid fa-arrow-up-right-from-square"></i> {{ t('Fungua kwenye Chrome', 'Open in Chrome') }}
          </a>
          <button type="button" class="hb-install-ghost" @click="copyAppUrl">
            <i class="fa-solid fa-copy"></i> {{ copied ? t('Imenakiliwa!', 'Copied!') : t('Nakili Link', 'Copy Link') }}
          </button>
        </div>
      </template>
      <template v-else-if="isAndroid">
        <p class="font-semibold">{{ t('Kuweka kwenye Android:', 'On Android:') }}</p>
        <p>1. {{ t('Gusa menu ya browser', 'Tap the browser menu') }} <b>⋮</b></p>
        <p>2. {{ t('Chagua', 'Choose') }} <b>Install app</b> {{ t('au', 'or') }} <b>Add to Home screen</b>.</p>
        <button type="button" class="hb-install-ghost" @click="copyAppUrl">
          <i class="fa-solid fa-copy"></i> {{ copied ? t('Imenakiliwa!', 'Copied!') : t('Nakili Link ya App', 'Copy App Link') }}
        </button>
      </template>
      <template v-else-if="isIos">
        <p class="font-semibold">{{ t('Kuweka kwenye iPhone / iPad:', 'On iPhone / iPad:') }}</p>
        <p>{{ t('Fungua', 'Open') }} <b class="break-all">{{ appUrl }}</b> {{ t('kwa Safari, gusa Share', 'in Safari, tap Share') }} (<i class="fa-solid fa-arrow-up-from-bracket"></i>) {{ t('kisha', 'then') }} <b>Add to Home Screen</b>.</p>
        <button type="button" class="hb-install-ghost" @click="copyAppUrl">
          <i class="fa-solid fa-copy"></i> {{ copied ? t('Imenakiliwa!', 'Copied!') : t('Nakili Link ya App', 'Copy App Link') }}
        </button>
      </template>
      <template v-else>
        <p>{{ t('Tumia menu ya browser (⋮) au ikoni ya Install kwenye address bar kuweka HotBando kwenye kifaa chako.', 'Use the browser menu (⋮) or the Install icon in the address bar to add HotBando to your device.') }}</p>
      </template>
    </div>

    <p v-if="installed" class="hb-install-done">
      <i class="fa-solid fa-circle-check"></i> {{ t('App imesakinishwa!', 'App installed!') }}
    </p>
  </div>
</template>

<script setup>
import { onMounted, onUnmounted, ref } from 'vue'
import { useHotspotI18n } from '../utils/hotspotI18n'

defineProps({
  compact: { type: Boolean, default: false }
})

const { t } = useHotspotI18n()
const canInstall = ref(false)
const installed = ref(false)
const installing = ref(false)
const copied = ref(false)
const isIos = ref(false)
const isAndroid = ref(false)
const isEmbeddedWebView = ref(false)
const appUrl = ref('https://www.hotbandowifi.online/app')
const chromeIntentUrl = ref('')
let deferredPrompt = null

function resolveAppUrl() {
  if (typeof window !== 'undefined' && window.location?.protocol === 'https:') {
    return `${window.location.origin}/app`
  }
  return 'https://www.hotbandowifi.online/app'
}

function buildChromeIntentUrl(target) {
  const withoutScheme = String(target || '').replace(/^https?:\/\//i, '')
  return `intent://${withoutScheme}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(target)};end`
}

function onPrompt(event) {
  const prompt = event?.prompt ? event : window.deferredPrompt
  if (!prompt || typeof prompt.prompt !== 'function') return
  if (event?.preventDefault) event.preventDefault()
  deferredPrompt = prompt
  canInstall.value = true
}

function onInstalled() {
  installed.value = true
  canInstall.value = false
  deferredPrompt = null
  window.deferredPrompt = null
}

async function install() {
  const prompt = deferredPrompt || window.deferredPrompt
  if (!prompt || typeof prompt.prompt !== 'function') {
    canInstall.value = false
    return
  }
  installing.value = true
  try {
    await prompt.prompt()
    const choice = await Promise.race([
      prompt.userChoice.catch(() => null),
      new Promise((resolve) => setTimeout(() => resolve(null), 20000))
    ])
    if (choice?.outcome === 'accepted') onInstalled()
  } catch (_) {
    canInstall.value = false
  } finally {
    installing.value = false
  }
}

async function copyAppUrl() {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(appUrl.value)
      copied.value = true
      setTimeout(() => { copied.value = false }, 2500)
    }
  } catch (_) {}
}

onMounted(() => {
  if (typeof window === 'undefined') return
  const ua = window.navigator.userAgent || ''
  isIos.value = /iphone|ipad|ipod/i.test(ua)
  isAndroid.value = /android/i.test(ua)
  isEmbeddedWebView.value = /\bwv\b|CaptivePortal/i.test(ua) || !window.isSecureContext
  installed.value = window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true
  appUrl.value = resolveAppUrl()
  chromeIntentUrl.value = buildChromeIntentUrl(appUrl.value)
  if (window.isSecureContext && window.deferredPrompt?.prompt) onPrompt(window.deferredPrompt)
  window.addEventListener('beforeinstallprompt', onPrompt)
  window.addEventListener('appinstallavailable', onPrompt)
  window.addEventListener('appinstalled', onInstalled)
})

onUnmounted(() => {
  if (typeof window === 'undefined') return
  window.removeEventListener('beforeinstallprompt', onPrompt)
  window.removeEventListener('appinstallavailable', onPrompt)
  window.removeEventListener('appinstalled', onInstalled)
})
</script>

<style scoped>
.hb-install-card {
  background: var(--hb-surface, #111118);
  border: 1px solid var(--hb-brand-border, rgba(255, 122, 48, 0.30));
  border-radius: 20px;
  padding: 18px;
  color: var(--hb-text, #fff);
  box-shadow: var(--hb-shadow-card, 0 8px 24px rgba(0, 0, 0, 0.28));
}
.hb-install-card.is-compact { padding: 14px; }
.hb-install-top { display: flex; align-items: flex-start; gap: 14px; }
.hb-install-icon {
  width: 46px; height: 46px; border-radius: 14px; flex-shrink: 0;
  display: flex; align-items: center; justify-content: center; font-size: 20px;
  background: var(--hb-brand-soft, rgba(255, 122, 48, 0.12));
  color: var(--hb-brand, #FF7A30);
}
.hb-install-title { margin: 0 0 4px; font-size: 15px; font-weight: 800; }
.hb-install-sub { margin: 0; font-size: 12px; line-height: 1.55; color: var(--hb-text-secondary, #A8ACB8); }
.hb-install-btn {
  margin-top: 14px; width: 100%; padding: 12px 16px; border: 0; border-radius: 12px;
  background: var(--hb-brand, #FF7A30); color: var(--hb-on-brand, #fff);
  font-size: 13px; font-weight: 800; cursor: pointer; display: inline-flex;
  align-items: center; justify-content: center; gap: 8px; text-decoration: none;
}
.hb-install-btn:disabled { opacity: 0.6; cursor: wait; }
.hb-install-btn--inline { margin-top: 0; width: auto; flex: 1; }
.hb-install-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 8px; }
.hb-install-guide {
  margin-top: 12px; font-size: 12px; line-height: 1.6;
  color: var(--hb-text-secondary, #A8ACB8);
}
.hb-install-guide p { margin: 0 0 4px; }
.hb-install-guide .font-semibold { color: var(--hb-text, #fff); }
.hb-install-ghost {
  margin-top: 6px; padding: 7px 12px; border-radius: 10px; cursor: pointer;
  background: var(--hb-surface-subtle, #1E1E2A); color: var(--hb-text, #fff);
  border: 1px solid var(--hb-border, #242436); font-size: 11px; font-weight: 700;
}
.hb-install-done { margin: 10px 0 0; font-size: 12px; color: var(--hb-success, #4ADE80); font-weight: 700; }
</style>
