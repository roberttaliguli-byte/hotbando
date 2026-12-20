<template>
  <div v-if="!store.initialized" class="min-h-screen bg-[#0a0a0f] flex items-center justify-center">
    <div class="text-center">
      <img src="/logo.png" class="h-14 mx-auto mb-4" alt="HotBando">
      <div class="w-8 h-8 border-2 border-brand-500/30 border-t-brand-500 rounded-full animate-spin mx-auto"></div>
    </div>
  </div>

  <div v-else-if="isPublic || isFullscreenAuth" class="min-h-screen bg-[#0a0a0f]">
    <router-view />
  </div>

  <div v-else class="min-h-screen bg-[#0a0a0f]">
    <div class="ig-app">
      <main class="ig-main">
        <router-view />
      </main>

      <nav class="ig-nav">
        <router-link to="/hotspot/dashboard" class="ig-nav-item" :class="{ active: route.name === 'hotspot-dashboard' }">
          <i class="fa-solid fa-house"></i><span>Home</span>
        </router-link>
        <router-link to="/hotspot/subscribe" class="ig-nav-item" :class="{ active: route.name === 'hotspot-subscribe' }">
          <i class="fa-solid fa-store"></i><span>Package</span>
        </router-link>
        <router-link to="/hotspot/ads" class="ig-nav-item" :class="{ active: route.name === 'hotspot-ads' }">
          <i class="fa-solid fa-circle-play"></i><span>Ads</span>
        </router-link>
        <button class="ig-nav-item" @click="logout">
          <i class="fa-solid fa-power-off"></i><span>Logout</span>
        </button>
      </nav>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useHotspotStore } from '../stores/hotspot'
import { hotspotPost } from '../api/client'

const route = useRoute()
const router = useRouter()
const store = useHotspotStore()

const publicRoutes = ['hotspot-index', 'hotspot-login', 'hotspot-signup']
const authRedirectRoutes = ['hotspot-login', 'hotspot-signup']
const authRoutes = ['hotspot-dashboard', 'hotspot-subscribe', 'hotspot-ads']
const isPublic = computed(() => publicRoutes.includes(route.name))
const isFullscreenAuth = computed(() => route.name === 'hotspot-dashboard')

let retryTimer = null
let unmounted = false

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
    retryTimer = setTimeout(async () => {
      if (unmounted || store.onWifi) return
      await store.retrySession(route.query)
      if (!unmounted && store.isLoggedIn && store.onWifi && authRedirectRoutes.includes(route.name)) {
        router.replace('/hotspot/dashboard')
      }
    }, 1200)
  }
  if (store.isLoggedIn && store.onWifi && authRedirectRoutes.includes(route.name)) {
    router.replace('/hotspot/dashboard')
  } else if (!store.isLoggedIn && route.name && authRoutes.includes(route.name)) {
    router.replace({ path: '/hotspot/login', query: route.query })
  }
})

onUnmounted(() => {
  unmounted = true
  if (retryTimer) clearTimeout(retryTimer)
})

async function logout() {
  try {
    await hotspotPost('/logout').catch(() => {})
  } finally {
    await store.logout()
    router.replace('/hotspot/login')
  }
}
</script>
