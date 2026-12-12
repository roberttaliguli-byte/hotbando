<template>
  <div>
    <!-- Inline Dashboard App shortcut card (always visible when not already installed/standalone) -->
    <div v-if="!isStandalone" class="mx-4 mt-3 bg-[#111118] border border-[#1e1e2a] rounded-2xl p-4">
      <div class="flex items-center gap-3">
        <div class="tile-icon" style="background:rgba(255,122,48,0.1);color:#FF7A30"><i class="fa-solid fa-mobile-screen"></i></div>
        <div class="flex-1 min-w-0">
          <p class="text-sm font-semibold text-white">Install HotBando Dashboard App</p>
          <p class="text-xs text-white/50">Weka shortcut kwenye simu yako uingie Dashboard moja kwa moja</p>
        </div>
      </div>

      <button v-if="canInstall" @click="install" :disabled="installing" class="ig-btn ig-btn-primary w-full mt-3 disabled:opacity-60">
        <i class="fa-solid fa-download mr-2"></i>{{ installing ? 'Inasakinisha...' : 'Install Dashboard Shortcut' }}
      </button>

      <div v-else class="text-xs text-white/60 mt-3 leading-relaxed space-y-2">
        <div v-if="isEmbeddedWebView && isAndroid" class="p-3 rounded-xl bg-black/30 border border-[#1e1e2a] text-white/75 space-y-2 text-left">
          <p class="font-semibold text-white">Fungua kwenye Chrome kusakinisha App:</p>
          <p>Dirisha hili la WiFi haliwezi kusakinisha shortcut moja kwa moja. Fungua Dashboard katika <b class="text-white">Chrome</b> ukiwa na data, kisha ubonyeze <b class="text-white">Install app</b> / <b class="text-white">Add to Home screen</b>:</p>
          <div class="flex flex-wrap gap-2 pt-1">
            <a :href="chromeIntentUrl" class="ig-btn ig-btn-primary text-xs px-3 py-2 inline-flex items-center gap-1.5">
              <i class="fa-solid fa-arrow-up-right-from-square"></i> Fungua kwa Chrome
            </a>
            <button type="button" @click="copyDashboardUrl" class="ig-btn ig-btn-outline text-xs px-3 py-2 inline-flex items-center gap-1.5">
              <i class="fa-solid fa-copy"></i> {{ copied ? 'Imenakiliwa!' : 'Nakili Link' }}
            </button>
          </div>
          <p class="text-[11px] text-white/50 break-all">{{ dashboardUrl }}</p>
        </div>

        <div v-else-if="isAndroid" class="p-3 rounded-xl bg-black/30 border border-[#1e1e2a] text-white/70 space-y-1 text-left">
          <p class="font-semibold text-white">Kuweka App kwenye Home Screen:</p>
          <p>1. Gusa menu ya browser <b class="text-white">⋮</b> (juu kulia).</p>
          <p>2. Chagua <b class="text-white">Install app</b> au <b class="text-white">Add to Home screen</b>.</p>
          <p>3. Ikishasakinishwa, ikoni ya <b class="text-white">HotBando</b> itafungua Dashboard moja kwa moja.</p>
          <button type="button" @click="copyDashboardUrl" class="ig-btn ig-btn-outline text-xs px-3 py-1.5 mt-1 inline-flex items-center gap-1.5">
            <i class="fa-solid fa-copy"></i> {{ copied ? 'Imenakiliwa!' : 'Nakili Link ya Dashboard' }}
          </button>
        </div>

        <p v-else-if="isIos" class="p-3 rounded-xl bg-black/30 border border-[#1e1e2a] text-white/70 text-left">
          iPhone/iPad: fungua <b class="text-white break-all">{{ dashboardUrl }}</b> kwa <b class="text-white">Safari</b>, gusa <b class="text-white">Share</b> (<i class="fa-solid fa-arrow-up-from-bracket"></i>) kisha <b class="text-white">Add to Home Screen</b>.
        </p>

        <p v-else class="p-3 rounded-xl bg-black/30 border border-[#1e1e2a] text-white/70 text-left">
          Bonyeza menu <b class="text-white">⋮</b> au ikoni ya Install kwenye browser yako kuweka shortcut ya <b class="text-white">HotBando Dashboard</b>.
        </p>
      </div>
    </div>

    <!-- Native browser install popup: shown only when Chromium beforeinstallprompt is actually ready outside WebView -->
    <div v-if="!isStandalone && showPopup && canInstall && !isEmbeddedWebView" class="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/80" @click.self="closePopup">
      <div class="bg-[#111118] border border-[#1e1e2a] rounded-2xl w-full max-w-sm p-5 relative">
        <button class="absolute top-3 right-3 text-white/50 hover:text-white" @click="closePopup"><i class="fa-solid fa-xmark"></i></button>
        <div class="flex items-center gap-3 mb-4">
          <img src="/logo.png" class="h-12 w-12 rounded-xl" alt="HotBando">
          <div>
            <p class="text-base font-bold text-white">Install HotBando App</p>
            <p class="text-xs text-white/50">Shortcut ya moja kwa moja ya Dashboard</p>
          </div>
        </div>
        <p class="text-sm text-white/70 mb-4">Weka app ya HotBando kwenye simu yako ili ufungue Dashboard, kununua vifurushi, na kuona salio kwa mguso mmoja.</p>
        <button @click="installFromPopup" :disabled="installing" class="ig-btn ig-btn-primary w-full mb-2 disabled:opacity-60">
          <i class="fa-solid fa-download mr-2"></i>{{ installing ? 'Inasakinisha...' : 'Install Now' }}
        </button>
        <button class="ig-btn ig-btn-ghost w-full text-white/60" @click="closePopup">Baadaye</button>
      </div>
    </div>
  </div>
</template>
<script setup>
import { ref, onMounted, onUnmounted } from 'vue'

const canInstall = ref(false)
const installing = ref(false)
const isStandalone = ref(false)
const isIos = ref(false)
const isAndroid = ref(false)
const isEmbeddedWebView = ref(false)
const showPopup = ref(false)
const copied = ref(false)
const dashboardUrl = ref('https://www.hotbandowifi.online/hotspot/dashboard')
const chromeIntentUrl = ref('')
let deferredPrompt = null

function resolveDashboardUrl() {
  if (typeof window !== 'undefined' && window.location && window.location.protocol === 'https:') {
    return `${window.location.origin}/hotspot/dashboard`
  }
  return 'https://www.hotbandowifi.online/hotspot/dashboard'
}

function buildChromeIntentUrl(targetUrl) {
  const withoutScheme = String(targetUrl || '').replace(/^https?:\/\//i, '')
  return `intent://${withoutScheme}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(targetUrl)};end`
}

function usePrompt(prompt) {
  if (!prompt || typeof prompt.prompt !== 'function') return false
  deferredPrompt = prompt
  canInstall.value = true
  let alreadyDismissed = false
  try { alreadyDismissed = sessionStorage.getItem('hb_install_dismissed') === '1' } catch {}
  if (!isStandalone.value && !isEmbeddedWebView.value && !alreadyDismissed) {
    showPopup.value = true
  }
  return true
}

function onPrompt(e) {
  if (e && typeof e.preventDefault === 'function') e.preventDefault()
  const prompt = e && typeof e.prompt === 'function' ? e : window.deferredPrompt
  usePrompt(prompt)
  // Never auto-install or auto-open Chrome here. On a captive portal the page
  // can sit inside a WebView where an intent:// navigation reloads the portal
  // over and over. The customer must tap the button explicitly.
}

async function copyDashboardUrl() {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(dashboardUrl.value)
      copied.value = true
      setTimeout(() => { copied.value = false }, 2500)
    }
  } catch {}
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
    if (choice && choice.outcome === 'accepted') {
      canInstall.value = false
      showPopup.value = false
    }
  } catch {
    canInstall.value = false
  } finally {
    installing.value = false
    deferredPrompt = null
    window.deferredPrompt = null
  }
}

async function installFromPopup() {
  await install()
}

function closePopup() {
  showPopup.value = false
  try { sessionStorage.setItem('hb_install_dismissed', '1') } catch {}
}

function onInstalled() {
  isStandalone.value = true
  canInstall.value = false
  showPopup.value = false
  deferredPrompt = null
  window.deferredPrompt = null
}

onMounted(() => {
  const ua = typeof window !== 'undefined' ? (window.navigator.userAgent || '') : ''
  isStandalone.value = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true
  isIos.value = /iphone|ipad|ipod/i.test(ua)
  isAndroid.value = /android/i.test(ua)
  isEmbeddedWebView.value = /\bwv\b|CaptivePortal/i.test(ua) || !window.isSecureContext
  dashboardUrl.value = resolveDashboardUrl()
  chromeIntentUrl.value = buildChromeIntentUrl(dashboardUrl.value)

  // Prompt may have been captured in index.html before Vue mounted.
  if (window.isSecureContext) {
    usePrompt(window.deferredPrompt)
  }

  window.addEventListener('beforeinstallprompt', onPrompt)
  window.addEventListener('appinstallavailable', onPrompt)
  window.addEventListener('appinstalled', onInstalled)
})

onUnmounted(() => {
  window.removeEventListener('beforeinstallprompt', onPrompt)
  window.removeEventListener('appinstallavailable', onPrompt)
  window.removeEventListener('appinstalled', onInstalled)
})
</script>
