<template>
  <div v-if="!store.initialized && !isFullscreenAuth" class="min-h-screen flex items-center justify-center" style="background: var(--hb-canvas, #0a0a0f)">
    <div class="text-center">
      <img src="/logo.png" class="h-14 mx-auto mb-4" alt="HotBando">
      <div class="w-8 h-8 border-2 border-brand-500/30 border-t-brand-500 rounded-full animate-spin mx-auto"></div>
    </div>
  </div>

  <div v-else-if="isPublic || isFullscreenAuth" class="min-h-screen relative" style="background: var(--hb-canvas, #0a0a0f)">
    <div v-if="isPublic" class="absolute top-4 right-4 z-20"><ThemeToggle compact /></div>
    <router-view />
  </div>

  <div v-else class="min-h-screen relative" style="background: var(--hb-canvas, #0a0a0f)">
    <div class="ig-app">
      <div class="absolute top-3 right-3 z-20"><ThemeToggle compact /></div>
      <main class="ig-main">
        <router-view />
      </main>

      <nav class="ig-nav">
        <router-link to="/hotspot/dashboard" class="ig-nav-item" :class="{ active: route.name === 'hotspot-dashboard' }">
          <i class="fa-solid fa-house"></i><span>{{ t('Nyumbani', 'Home') }}</span>
        </router-link>
        <router-link to="/hotspot/subscribe" class="ig-nav-item" :class="{ active: route.name === 'hotspot-subscribe' }">
          <i class="fa-solid fa-store"></i><span>{{ t('Vifurushi', 'Packages') }}</span>
        </router-link>
        <router-link to="/hotspot/ads" class="ig-nav-item" :class="{ active: route.name === 'hotspot-ads' }">
          <i class="fa-solid fa-circle-play"></i><span>{{ t('Matangazo', 'Ads') }}</span>
        </router-link>
        <button class="ig-nav-item" :disabled="logoutBusy" @click="logout">
          <i class="fa-solid" :class="logoutBusy ? 'fa-circle-notch fa-spin' : 'fa-power-off'"></i><span>{{ logoutBusy ? t('Subiri...', 'Wait...') : t('Toka', 'Logout') }}</span>
        </button>
      </nav>
      <div
        v-if="logoutBusy"
        class="fixed inset-0 z-[220] bg-[#0a0a0f]/85 backdrop-blur-md flex flex-col items-center justify-center p-6 text-center"
      >
        <div class="w-11 h-11 border-4 border-[#FF7A30]/25 border-t-[#FF7A30] rounded-full animate-spin mb-3"></div>
        <p class="text-sm font-bold text-white">Inatoka kwenye akaunti yako...</p>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useHotspotStore } from '../stores/hotspot'
import { hotspotPost } from '../api/client'
import { useHotspotI18n } from '../utils/hotspotI18n'
import ThemeToggle from '../components/ThemeToggle.vue'

const { t } = useHotspotI18n()

const route = useRoute()
const router = useRouter()
const store = useHotspotStore()

const publicRoutes = ['hotspot-index', 'hotspot-login', 'hotspot-signup']
const authRedirectRoutes = ['hotspot-login', 'hotspot-signup']
const authRoutes = ['hotspot-dashboard', 'hotspot-subscribe', 'hotspot-ads']
const isPublic = computed(() => publicRoutes.includes(route.name))
const isFullscreenAuth = computed(() => route.name === 'hotspot-dashboard')

let retryTimer = null
let retryAttempts = 0
const MAX_UNAVAILABLE_RETRIES = 6
let unmounted = false

function scheduleUnavailableRetry() {
  if (unmounted || store.onWifi || store.identityStatus !== 'unavailable') return
  if (retryAttempts >= MAX_UNAVAILABLE_RETRIES) return
  retryAttempts += 1
  retryTimer = setTimeout(async () => {
    if (unmounted || store.onWifi) return
    await store.retrySession(route.query)
    if (unmounted) return
    if (store.isLoggedIn && store.onWifi && authRedirectRoutes.includes(route.name)) {
      router.replace('/hotspot/dashboard')
      return
    }
    if (!store.onWifi && store.identityStatus === 'unavailable') {
      scheduleUnavailableRetry()
    }
  }, 2000)
}

// A captive portal reports navigator.onLine === false until the device is
// authorised, and pagehide fires on every normal navigation/reload. Keep the
// session stable without triggering disruptive background reload bursts.
onMounted(async () => {
  await store.init(route.query)
  if (unmounted) return
  if (!store.onWifi && store.portalRedirectHint) {
    if (store.tryGatewayRebound()) return
  }
  if (!store.onWifi && store.identityStatus === 'unavailable') {
    retryAttempts = 0
    scheduleUnavailableRetry()
  }
  if (store.isLoggedIn && store.onWifi && authRedirectRoutes.includes(route.name)) {
    router.replace('/hotspot/dashboard')
  } else if (!store.isLoggedIn && route.name && route.name !== 'hotspot-dashboard' && authRoutes.includes(route.name)) {
    router.replace({ path: '/hotspot/login', query: route.query })
  }
})

onUnmounted(() => {
  unmounted = true
  if (retryTimer) clearTimeout(retryTimer)
})

const logoutBusy = ref(false)

async function logout() {
  if (logoutBusy.value) return
  logoutBusy.value = true
  try {
    await hotspotPost('/logout').catch(() => {})
  } finally {
    await store.logout()
    logoutBusy.value = false
    router.replace('/hotspot/login')
  }
}
</script>
