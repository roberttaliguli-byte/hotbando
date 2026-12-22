<template>
  <div
    v-if="showModal"
    data-testid="mandatory-install-gate"
    class="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-[#0b0604]/85 backdrop-blur-xl overflow-y-auto"
  >
    <div class="w-full max-w-md rounded-3xl p-6 border border-white/25 bg-gradient-to-b from-[#2c150c]/95 via-[#180c07]/95 to-[#100703]/98 shadow-2xl text-white relative">
      <button
        type="button"
        data-testid="close-install-modal-btn"
        aria-label="Funga"
        class="absolute top-4 right-4 w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white/80 text-xs"
        @click="dismissModal"
      >
        <i class="fa-solid fa-xmark"></i>
      </button>
      <div class="flex items-center gap-3.5 mb-4">
        <img src="/logo.png" alt="HotBando" class="w-14 h-14 rounded-2xl border border-white/20 shrink-0" />
        <div class="min-w-0">
          <span class="inline-block text-[10px] font-bold uppercase tracking-widest px-2.5 py-0.5 rounded-full bg-[#FF7A30]/20 text-orange-300 border border-[#FF7A30]/35 mb-1">
            HotBando App
          </span>
          <h2 class="text-lg font-extrabold leading-tight">{{ t('Weka HotBando Kwenye Simu Yako', 'Install HotBando App') }}</h2>
        </div>
      </div>

      <p class="text-xs text-white/80 leading-relaxed mb-4">
        {{ t('Pata ufikiaji wa haraka wa salio lako, vifurushi nafuu, Soko na matangazo ya MB bure moja kwa moja kutoka kwenye skrini yako ya nyumbani.', 'Get instant access to your balance, bundles, Market and free MB ads right from your home screen.') }}
      </p>

      <!-- Native one-tap browser install button when prompt is ready -->
      <button
        v-if="canInstall && !isEmbeddedWebView"
        type="button"
        :disabled="installing"
        data-testid="mandatory-install-btn"
        class="w-full py-3.5 rounded-2xl font-extrabold text-sm text-white bg-gradient-to-r from-[#F08A4B] to-[#C9521B] border border-white/30 shadow-lg flex items-center justify-center gap-2 disabled:opacity-60"
        @click="installNow"
      >
        <i class="fa-solid" :class="installing ? 'fa-circle-notch fa-spin' : 'fa-download'"></i>
        <span>{{ installing ? t('Inaweka App...', 'Installing App...') : t('Weka App Sasa', 'Install App Now') }}</span>
      </button>

      <!-- Android Captive Portal automatic/one-tap seamless handoff without scary warnings -->
      <div v-else-if="isEmbeddedWebView && isAndroid" class="rounded-2xl bg-black/35 border border-white/15 p-4 space-y-3 text-xs">
        <p class="font-bold text-orange-200 flex items-center gap-1.5">
          <i class="fa-solid fa-bolt"></i>
          <span>{{ t('Inafungua ukurasa kamili wa HotBando...', 'Opening full HotBando page...') }}</span>
        </p>
        <p class="text-white/75 leading-relaxed">
          {{ t('Gusa hapa chini kufungua moja kwa moja kwenye simu yako bila kuingia tena:', 'Tap below to open directly on your phone without signing in again:') }}
        </p>
        <div class="flex gap-2">
          <a
            :href="chromeIntentUrl || dashboardUrl"
            class="flex-1 py-2.5 px-3 rounded-xl font-bold text-center text-white bg-[#FF7A30]"
          >
            {{ t('Endelea Kwenye Simu', 'Open on Phone') }}
          </a>
        </div>
      </div>

      <!-- iOS Safari seamless Add to Home Screen -->
      <div v-else-if="isIos" class="rounded-2xl bg-black/35 border border-white/15 p-4 space-y-2.5 text-xs text-white/80">
        <p class="font-bold text-orange-200">{{ t('Weka kwenye iPhone / iPad:', 'Add on iPhone / iPad:') }}</p>
        <p>{{ t('1. Fungua moja kwa moja bila kujaza taarifa upya:', '1. Open directly without signing in again:') }}</p>
        <div class="flex gap-2">
          <a
            :href="dashboardUrl"
            target="_blank"
            rel="noopener"
            class="flex-1 py-2.5 px-3 rounded-xl font-bold text-center text-white bg-[#FF7A30]"
          >
            {{ t('Fungua Ukurasa Kamili', 'Open Full Page') }}
          </a>
        </div>
        <p>2. {{ t('Gusa alama ya', 'Tap') }} <b>Share</b> (<i class="fa-solid fa-arrow-up-from-bracket"></i>) {{ t('kisha chagua', 'then choose') }} <b>Add to Home Screen</b>.</p>
      </div>

      <!-- Generic Chromium / Desktop guide -->
      <div v-else class="rounded-2xl bg-black/35 border border-white/15 p-4 space-y-2.5 text-xs text-white/80">
        <p class="font-bold text-orange-200">{{ t('Weka Njia ya Mkato ya HotBando:', 'Install HotBando Shortcut:') }}</p>
        <p>{{ t('1. Gusa alama ya menu (⋮) au ikoni ya kuweka App juu kwenye skrini.', '1. Tap the browser menu (⋮) or the Install icon in the address bar.') }}</p>
        <p>{{ t('2. Chagua Add to Home Screen au Install HotBando.', '2. Select Add to Home Screen or Install HotBando.') }}</p>
        <button
          type="button"
          class="w-full py-2.5 rounded-xl bg-white/10 border border-white/20 font-bold text-white"
          @click="recheckInstalledState"
        >
          <i class="fa-solid fa-rotate mr-1.5"></i> {{ t('Hakiki App Yangu', 'Verify Installation') }}
        </button>
      </div>

      <button
        type="button"
        data-testid="continue-portal-btn"
        class="mt-3 w-full py-2.5 rounded-xl bg-white/10 border border-white/15 text-xs font-bold text-white/90 hover:bg-white/15"
        @click="dismissModal"
      >
        {{ t('Endelea Kwenye Huduma', 'Continue to Service') }}
      </button>

      <p v-if="installFeedback" class="mt-3 text-xs px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-400/30 text-amber-200 text-center">
        {{ installFeedback }}
      </p>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { hotspotPost } from '../api/client'
import { useHotspotStore } from '../stores/hotspot'
import { useHotspotI18n } from '../utils/hotspotI18n'

const emit = defineEmits(['installed'])
const store = useHotspotStore()
const { t } = useHotspotI18n()

const isInstalled = ref(false)
const manualModalOpen = ref(false)
const dismissedThisSession = ref(false)
const canInstall = ref(false)
const installing = ref(false)
const isIos = ref(false)
const isAndroid = ref(false)
const isEmbeddedWebView = ref(false)
const installFeedback = ref('')
const dashboardUrl = ref('https://www.hotbandowifi.online/hotspot/dashboard')
const chromeIntentUrl = ref('')

let deferredPrompt = null

// Never trap or block captive-portal WebViews or devices without native install prompt readiness.
// In captive WebViews, we automatically hand off seamlessly via /session-handoff while keeping the
// dashboard immediately usable; Settings -> Install App always opens this modal cleanly on demand.
const showModal = computed(() => {
  if (manualModalOpen.value) return true
  if (isInstalled.value || dismissedThisSession.value || isEmbeddedWebView.value) return false
  return canInstall.value
})

function dismissModal() {
  manualModalOpen.value = false
  dismissedThisSession.value = true
  try { sessionStorage.setItem('hb_install_dismissed', '1') } catch {}
}

function resolveDashboardUrl(handoffToken = '') {
  const origin = (typeof window !== 'undefined' && window.location && window.location.protocol === 'https:')
    ? window.location.origin
    : 'https://www.hotbandowifi.online'
  const url = new URL(`${origin}/hotspot/dashboard`)
  if (handoffToken) url.searchParams.set('handoff', handoffToken)
  if (store.routerID) url.searchParams.set('router_id', store.routerID)
  return url.toString()
}

function buildChromeIntentUrl(targetUrl) {
  const withoutScheme = String(targetUrl || '').replace(/^https?:\/\//i, '')
  return `intent://${withoutScheme}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(targetUrl)};end`
}

async function refreshHandoffLinks({ autoLaunchBrowser = false } = {}) {
  let token = ''
  if (store.isLoggedIn) {
    try {
      const res = await hotspotPost('/session-handoff', {})
      if (res?.success && res.handoffToken) token = res.handoffToken
    } catch {}
  }
  dashboardUrl.value = resolveDashboardUrl(token)
  chromeIntentUrl.value = buildChromeIntentUrl(dashboardUrl.value)

  // Seamless one-time automatic handoff from Android Captive Portal WebView into default browser
  // without showing frightening "Dirisha hili haliruhusu..." / "Open Browser" error walls.
  if (autoLaunchBrowser && token && isAndroid.value && isEmbeddedWebView.value && typeof window !== 'undefined') {
    try {
      if (!window.sessionStorage.getItem('hb_auto_browser_handoff')) {
        window.sessionStorage.setItem('hb_auto_browser_handoff', '1')
        const link = document.createElement('a')
        link.href = chromeIntentUrl.value
        link.style.display = 'none'
        document.body.appendChild(link)
        link.click()
        document.body.removeChild(link)
      }
    } catch {}
  }
}

function checkStandaloneMode() {
  if (typeof window === 'undefined') return false
  const standaloneDisplay = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches
  const iosStandalone = window.navigator && window.navigator.standalone === true
  let installedFlag = false
  try {
    installedFlag = localStorage.getItem('hb_pwa_installed') === '1'
  } catch {}
  return Boolean(standaloneDisplay || iosStandalone || installedFlag)
}

async function recheckInstalledState() {
  let detected = checkStandaloneMode()
  if (!detected && typeof navigator !== 'undefined' && typeof navigator.getInstalledRelatedApps === 'function') {
    try {
      const related = await navigator.getInstalledRelatedApps()
      if (Array.isArray(related) && related.length > 0) {
        detected = true
        try { localStorage.setItem('hb_pwa_installed', '1') } catch {}
      }
    } catch {}
  }
  isInstalled.value = detected
  if (detected) {
    manualModalOpen.value = false
    emit('installed')
  } else {
    installFeedback.value = 'App bado haijawekwa kwenye skrini. Gusa menu ya simu kisha chagua Add to Home Screen.'
  }
}

function onPrompt(e) {
  if (e && typeof e.preventDefault === 'function') e.preventDefault()
  const prompt = e && typeof e.prompt === 'function' ? e : window.deferredPrompt
  if (prompt && typeof prompt.prompt === 'function') {
    deferredPrompt = prompt
    canInstall.value = true
  }
}

function onAppInstalled() {
  try { localStorage.setItem('hb_pwa_installed', '1') } catch {}
  isInstalled.value = true
  manualModalOpen.value = false
  canInstall.value = false
  deferredPrompt = null
  window.deferredPrompt = null
  emit('installed')
}

async function openInstallFromSettings() {
  installFeedback.value = ''
  dismissedThisSession.value = false
  const standaloneDisplay = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches
  const iosStandalone = window.navigator && window.navigator.standalone === true
  if (!standaloneDisplay && !iosStandalone) {
    try { localStorage.removeItem('hb_pwa_installed') } catch {}
  }
  await refreshHandoffLinks({ autoLaunchBrowser: false })
  const prompt = deferredPrompt || window.deferredPrompt
  if (prompt && typeof prompt.prompt === 'function' && !isEmbeddedWebView.value) {
    canInstall.value = true
    manualModalOpen.value = true
    await installNow()
    return
  }
  manualModalOpen.value = true
}

async function installNow() {
  const prompt = deferredPrompt || window.deferredPrompt
  if (!prompt || typeof prompt.prompt !== 'function') {
    canInstall.value = false
    installFeedback.value = 'Tumia menu (⋮ -> Install App) kuweka HotBando kwenye simu yako.'
    return
  }
  installing.value = true
  installFeedback.value = ''
  try {
    await prompt.prompt()
    const choice = await Promise.race([
      prompt.userChoice.catch(() => null),
      new Promise(resolve => setTimeout(() => resolve(null), 20000))
    ])
    if (choice && choice.outcome === 'accepted') {
      onAppInstalled()
    } else {
      dismissModal()
    }
  } catch {
    installFeedback.value = 'Imeshindikana kuweka App kwa sasa. Jaribu tena kwenye menu ya simu.'
  } finally {
    installing.value = false
    deferredPrompt = null
    window.deferredPrompt = null
  }
}

onMounted(async () => {
  const ua = typeof window !== 'undefined' ? (window.navigator.userAgent || '') : ''
  isIos.value = /iphone|ipad|ipod/i.test(ua)
  isAndroid.value = /android/i.test(ua)
  isEmbeddedWebView.value = /\bwv\b|CaptivePortal/i.test(ua) || !window.isSecureContext
  try {
    dismissedThisSession.value = window.sessionStorage.getItem('hb_install_dismissed') === '1'
  } catch {}
  dashboardUrl.value = resolveDashboardUrl()
  chromeIntentUrl.value = buildChromeIntentUrl(dashboardUrl.value)

  if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches || window.navigator?.standalone === true) {
    try { localStorage.setItem('hb_pwa_installed', '1') } catch {}
  }

  isInstalled.value = checkStandaloneMode()
  if (!isInstalled.value && typeof navigator !== 'undefined' && typeof navigator.getInstalledRelatedApps === 'function') {
    try {
      const related = await navigator.getInstalledRelatedApps()
      if (Array.isArray(related) && related.length > 0) {
        onAppInstalled()
      }
    } catch {}
  }

  if (isInstalled.value) {
    emit('installed')
  } else {
    void refreshHandoffLinks({ autoLaunchBrowser: isEmbeddedWebView.value && isAndroid.value })
  }

  if (window.isSecureContext && window.deferredPrompt) {
    onPrompt(window.deferredPrompt)
  }

  window.addEventListener('beforeinstallprompt', onPrompt)
  window.addEventListener('appinstallavailable', onPrompt)
  window.addEventListener('appinstalled', onAppInstalled)
  window.addEventListener('hb-open-install-prompt', openInstallFromSettings)
})

onUnmounted(() => {
  window.removeEventListener('beforeinstallprompt', onPrompt)
  window.removeEventListener('appinstallavailable', onPrompt)
  window.removeEventListener('appinstalled', onAppInstalled)
  window.removeEventListener('hb-open-install-prompt', openInstallFromSettings)
})
</script>
