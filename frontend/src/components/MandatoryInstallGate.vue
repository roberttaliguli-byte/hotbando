<template>
  <div
    v-if="!isInstalled || manualModalOpen"
    data-testid="mandatory-install-gate"
    class="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-[#0b0604]/95 backdrop-blur-2xl overflow-y-auto"
  >
    <div class="w-full max-w-md rounded-3xl p-6 border border-white/25 bg-gradient-to-b from-[#2c150c]/95 via-[#180c07]/95 to-[#100703]/98 shadow-2xl text-white relative">
      <button
        v-if="manualModalOpen"
        type="button"
        data-testid="close-install-modal-btn"
        aria-label="Close"
        class="absolute top-4 right-4 w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white/80 text-xs"
        @click="manualModalOpen = false"
      >
        <i class="fa-solid fa-xmark"></i>
      </button>
      <div class="flex items-center gap-3.5 mb-4">
        <img src="/logo.png" alt="HotBando" class="w-14 h-14 rounded-2xl border border-white/20 shrink-0" />
        <div class="min-w-0">
          <span class="inline-block text-[10px] font-bold uppercase tracking-widest px-2.5 py-0.5 rounded-full bg-[#FF7A30]/20 text-orange-300 border border-[#FF7A30]/35 mb-1">
            Hatua ya Lazima
          </span>
          <h2 class="text-lg font-extrabold leading-tight">Install HotBando App Kuendelea</h2>
        </div>
      </div>

      <p class="text-xs text-white/80 leading-relaxed mb-4">
        Ili uweze kufungua jukwaa la kijamii la HotBando, kutazama matangazo upate <b>MB bure</b> (hadi 500MB), kununua bidhaa za <b>Soko</b> upate muda wa intaneti, na kufuatilia salio lako moja kwa moja, lazima kwanza usakinishe App ya HotBando kwenye kifaa chako.
      </p>

      <div class="rounded-2xl bg-white/[0.06] border border-white/15 p-3.5 mb-4 space-y-2 text-xs">
        <div class="flex items-center gap-2.5">
          <i class="fa-solid fa-circle-play text-orange-300 w-4 text-center"></i>
          <span>Tazama matangazo ya kijamii upate MB na muda wa intaneti</span>
        </div>
        <div class="flex items-center gap-2.5">
          <i class="fa-solid fa-bag-shopping text-emerald-300 w-4 text-center"></i>
          <span>Nunua vifurushi na bidhaa za Soko na upate zawadi papo hapo</span>
        </div>
        <div class="flex items-center gap-2.5">
          <i class="fa-solid fa-gauge-high text-amber-300 w-4 text-center"></i>
          <span>Fuatilia salio na muunganisho wa WiFi kwa mguso mmoja</span>
        </div>
      </div>

      <!-- Native one-tap browser install button when Chromium prompt is ready -->
      <button
        v-if="canInstall && !isEmbeddedWebView"
        type="button"
        :disabled="installing"
        data-testid="mandatory-install-btn"
        class="w-full py-3.5 rounded-2xl font-extrabold text-sm text-white bg-gradient-to-r from-[#F08A4B] to-[#C9521B] border border-white/30 shadow-lg flex items-center justify-center gap-2 disabled:opacity-60"
        @click="installNow"
      >
        <i class="fa-solid" :class="installing ? 'fa-circle-notch fa-spin' : 'fa-download'"></i>
        <span>{{ installing ? 'Inasakinisha App...' : 'Install HotBando App Sasa' }}</span>
      </button>

      <!-- Android Captive Portal WebView cannot fire PWA prompt natively: guide to Chrome -->
      <div v-else-if="isEmbeddedWebView && isAndroid" class="rounded-2xl bg-black/40 border border-white/15 p-4 space-y-3 text-xs">
        <p class="font-bold text-orange-200">
          <i class="fa-solid fa-arrow-up-right-from-square mr-1.5"></i>
          Fungua kwenye Chrome kusakinisha App:
        </p>
        <p class="text-white/75 leading-relaxed">
          Dirisha hili la WiFi haliruhusu kusakinisha App moja kwa moja. Fungua kiungo hiki katika <b>Chrome</b> kisha ubonyeze <b>Install App</b>:
        </p>
        <div class="flex gap-2">
          <a
            :href="chromeIntentUrl"
            class="flex-1 py-2.5 px-3 rounded-xl font-bold text-center text-white bg-[#FF7A30]"
          >
            Fungua Chrome
          </a>
          <button
            type="button"
            class="py-2.5 px-3 rounded-xl font-bold bg-white/10 border border-white/20"
            @click="copyDashboardUrl"
          >
            {{ copied ? 'Imenakiliwa!' : 'Nakili Link' }}
          </button>
        </div>
        <p class="text-[10px] text-white/50 break-all">{{ dashboardUrl }}</p>
      </div>

      <!-- iOS Safari Add to Home Screen instructions (includes seamless session handoff link) -->
      <div v-else-if="isIos" class="rounded-2xl bg-black/40 border border-white/15 p-4 space-y-2.5 text-xs text-white/80">
        <p class="font-bold text-orange-200">Sakinisha kwenye iPhone / iPad:</p>
        <p>1. Fungua ndani ya <b>Safari</b> bila kujaza taarifa upya:</p>
        <div class="flex gap-2">
          <a
            :href="dashboardUrl"
            target="_blank"
            rel="noopener"
            class="flex-1 py-2 px-3 rounded-xl font-bold text-center text-white bg-[#FF7A30]"
          >
            Fungua Safari
          </a>
          <button
            type="button"
            class="py-2 px-3 rounded-xl font-bold bg-white/10 border border-white/20"
            @click="copyDashboardUrl"
          >
            {{ copied ? 'Imenakiliwa!' : 'Nakili Link' }}
          </button>
        </div>
        <p>2. Gusa kitufe cha <b>Share</b> (<i class="fa-solid fa-arrow-up-from-bracket"></i>) chini kisha chagua <b>Add to Home Screen</b>.</p>
      </div>

      <!-- Generic Chromium / Desktop fallback when prompt hasn't fired yet -->
      <div v-else class="rounded-2xl bg-black/40 border border-white/15 p-4 space-y-2.5 text-xs text-white/80">
        <p class="font-bold text-orange-200">Sakinisha HotBando App kutoka Browser:</p>
        <p>1. Gusa menu ya browser (<b>⋮</b> au ikoni ya Install juu kulia kwenye bar ya anwani).</p>
        <p>2. Chagua <b>Install HotBando</b> au <b>Add to Home Screen</b>.</p>
        <p>3. Baada ya kusakinisha, fungua App ya <b>HotBando</b> au subiri uthibitisho wa usakinishaji.</p>
        <button
          type="button"
          class="w-full py-2.5 rounded-xl bg-white/10 border border-white/20 font-bold text-white"
          @click="recheckInstalledState"
        >
          <i class="fa-solid fa-rotate mr-1.5"></i> Kagua kama App Imesakinishwa
        </button>
      </div>

      <p v-if="installFeedback" class="mt-3 text-xs px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-400/30 text-amber-200 text-center">
        {{ installFeedback }}
      </p>
    </div>
  </div>
</template>

<script setup>
import { onMounted, onUnmounted, ref } from 'vue'
import { hotspotPost } from '../api/client'
import { useHotspotStore } from '../stores/hotspot'

const emit = defineEmits(['installed'])
const store = useHotspotStore()

const isInstalled = ref(false)
const manualModalOpen = ref(false)
const canInstall = ref(false)
const installing = ref(false)
const isIos = ref(false)
const isAndroid = ref(false)
const isEmbeddedWebView = ref(false)
const copied = ref(false)
const installFeedback = ref('')
const dashboardUrl = ref('https://www.hotbandowifi.online/hotspot/dashboard')
const chromeIntentUrl = ref('')

let deferredPrompt = null

function resolveDashboardUrl(handoffToken = '') {
  const origin = (typeof window !== 'undefined' && window.location && window.location.protocol === 'https:')
    ? window.location.origin
    : 'https://www.hotbandowifi.online'
  const url = new URL(`${origin}/hotspot/dashboard`)
  if (handoffToken) url.searchParams.set('handoff', handoffToken)
  if (store.routerID) url.searchParams.set('router_id', store.routerID)
  return url.toString()
}

async function refreshHandoffLinks() {
  let token = ''
  if (store.isLoggedIn) {
    try {
      const res = await hotspotPost('/session-handoff', {})
      if (res?.success && res.handoffToken) token = res.handoffToken
    } catch {}
  }
  dashboardUrl.value = resolveDashboardUrl(token)
  chromeIntentUrl.value = buildChromeIntentUrl(dashboardUrl.value)
}

function buildChromeIntentUrl(targetUrl) {
  const withoutScheme = String(targetUrl || '').replace(/^https?:\/\//i, '')
  return `intent://${withoutScheme}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(targetUrl)};end`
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
    emit('installed')
  } else {
    installFeedback.value = 'App bado haijasakinishwa. Fuata maelekezo hapo juu kusakinisha kisha ufungue App.'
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
  const standaloneDisplay = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches
  const iosStandalone = window.navigator && window.navigator.standalone === true
  if (!standaloneDisplay && !iosStandalone) {
    try { localStorage.removeItem('hb_pwa_installed') } catch {}
  }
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
    installFeedback.value = 'Tumia menu ya browser yako (⋮ -> Install App) kukamilisha usakinishaji.'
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
      installFeedback.value = 'Lazima ukubali kusakinisha App ili uendelee.'
    }
  } catch {
    installFeedback.value = 'Imeshindikana kuanzisha usakinishaji. Jaribu tena kutoka menu ya browser.'
  } finally {
    installing.value = false
    deferredPrompt = null
    window.deferredPrompt = null
  }
}

async function copyDashboardUrl() {
  if (!dashboardUrl.value.includes('handoff=') && store.isLoggedIn) {
    await refreshHandoffLinks()
  }
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(dashboardUrl.value)
      copied.value = true
      setTimeout(() => { copied.value = false }, 2500)
    }
  } catch {}
}

onMounted(async () => {
  const ua = typeof window !== 'undefined' ? (window.navigator.userAgent || '') : ''
  isIos.value = /iphone|ipad|ipod/i.test(ua)
  isAndroid.value = /android/i.test(ua)
  isEmbeddedWebView.value = /\bwv\b|CaptivePortal/i.test(ua) || !window.isSecureContext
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
    void refreshHandoffLinks()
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
