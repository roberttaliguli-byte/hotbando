<template>
  <div class="pb-4">
    <!-- Loading state -->
    <div v-if="loading" class="mx-4 mt-8 text-center">
      <i class="fas fa-spinner fa-spin text-2xl text-[#FF7A30]"></i>
      <p class="text-sm text-white/50 mt-2">Inapakia taarifa...</p>
    </div>
    <!-- Error state -->
    <div v-else-if="loadError" class="mx-4 mt-4 rounded-2xl border border-red-500/30 bg-red-500/10 p-4">
      <p class="text-sm text-red-400">{{ loadError }}</p>
      <button class="ig-btn ig-btn-outline text-xs mt-2" @click="loadData()">Jaribu tena</button>
    </div>
    <template v-else>
    <!-- Greeting -->
    <div class="px-4 pt-4 pb-3 flex items-center justify-between gap-3">
      <div class="min-w-0">
        <p class="text-xs text-white/50">Karibu</p>
        <h1 class="text-xl font-bold text-white truncate">{{ user?.name || 'User' }}</h1>
        <p class="text-sm text-white/50 truncate">{{ user?.phone_number || 'HotBando Member' }}</p>
      </div>
      <div class="flex items-center gap-2 flex-shrink-0">
        <button class="relative h-10 w-10 rounded-full bg-[#111118] border border-[#1e1e2a] text-white/80 hover:bg-[#1a1a22] transition" aria-label="Notifications" @click="showNotifications = !showNotifications">
          <i class="fa-solid fa-bell"></i>
          <span v-if="unreadCount" class="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#ef4444] text-white text-[10px] font-bold leading-[18px]">{{ unreadCount > 99 ? '99+' : unreadCount }}</span>
        </button>
        <span class="flex items-center gap-1.5 text-xs font-medium text-white/60 bg-[#111118] border border-[#1e1e2a] rounded-full px-3 py-2">
          <i class="fas fa-wifi text-[#FF7A30]"></i>{{ store.ssidshow || 'WiFi' }}
        </span>
        <button class="h-10 w-10 rounded-full bg-red-500/20 border border-red-500/30 text-red-400 hover:bg-red-500/30 transition" title="Logout" @click="logout">
          <i class="fas fa-sign-out-alt"></i>
        </button>
      </div>
    </div>

    <!-- Durable payment confirmations and other account messages -->
    <div v-if="showNotifications" class="mx-4 mt-3 rounded-2xl border border-[#262633] bg-[#111118] p-4">
      <div class="flex items-center justify-between mb-3">
        <h2 class="text-sm font-semibold text-white">Notifications</h2>
        <button v-if="unreadCount" class="text-xs text-[#FF7A30]" @click="markNotificationsRead">Mark all read</button>
      </div>
      <div v-if="notifications.length" class="space-y-2 max-h-64 overflow-y-auto">
      <div v-for="item in notifications" :key="item.id" class="rounded-xl border border-[#262633] bg-[#0a0a0f] px-4 py-3">
        <p class="text-sm font-semibold text-white">{{ item.title }}</p>
        <p class="mt-1 text-xs text-white/60">{{ item.message }}</p>
        <router-link v-if="item.action_url" :to="item.action_url" class="mt-2 inline-block text-xs font-semibold text-[#FF7A30]">{{ item.action_text || 'Fungua' }}</router-link>
      </div>
      </div>
      <p v-else class="text-xs text-white/50">Hakuna notifications mpya.</p>
    </div>

    <!-- Balance card -->
    <div class="mx-4 balance-card rounded-2xl p-5 text-white">
      <div class="flex items-center justify-between">
        <p class="text-white/80 text-xs font-medium">Time Remaining</p>
        <i class="fas fa-wifi text-white/80"></i>
      </div>
      <p class="text-3xl font-bold mt-1">{{ remainingTime }}</p>
      <div class="flex items-center justify-between mt-4 pt-4 border-t border-white/20 text-sm">
        <div>
          <p class="text-white/70 text-xs">Free Data (Ads)</p>
          <p class="font-bold">{{ freeMB }} MB</p>
        </div>
        <div class="text-center">
          <p class="text-white/70 text-xs">Paid Data</p>
          <p class="font-bold">{{ paidMB }} MB</p>
        </div>
        <div class="text-right">
          <p class="text-white/70 text-xs">Ads Left</p>
          <p class="font-bold">{{ adsRemaining }}</p>
        </div>
      </div>
    </div>
    <p class="px-4 mt-2 text-[11px] text-white/50">{{ balanceNote }}</p>

    <!-- Quick actions -->
    <div class="grid grid-cols-3 gap-3 px-4 py-4">
      <router-link to="/hotspot/subscribe" class="tile">
        <div class="tile-icon" style="background:rgba(255,122,48,0.1);color:#FF7A30"><i class="fa-solid fa-store"></i></div>
        <span>Buy Package</span>
      </router-link>
      <router-link to="/hotspot/ads" class="tile">
        <div class="tile-icon" style="background:rgba(139,92,246,0.1);color:#8b5cf6"><i class="fa-solid fa-circle-play"></i></div>
        <span>Watch Ads</span>
      </router-link>
      <button class="tile" @click="toggleConnection">
        <div class="tile-icon" :style="connected ? 'background:rgba(34,197,94,0.1);color:#22c55e' : 'background:rgba(156,163,175,0.1);color:#9ca3af'"><i class="fa-solid fa-wifi"></i></div>
        <span>{{ connected ? 'Connected' : 'Connect' }}</span>
      </button>
    </div>

    <!-- Connection status -->
    <div class="mx-4 bg-[#111118] border border-[#1e1e2a] rounded-2xl p-4">
      <div class="flex items-center justify-between gap-3">
        <div class="flex items-center gap-3 min-w-0">
          <span class="w-3 h-3 rounded-full flex-shrink-0" :class="connected ? 'bg-green-500' : connectionStatusKnown ? 'bg-red-500' : 'bg-gray-500'"></span>
          <div class="min-w-0">
            <p class="text-sm font-semibold text-white">{{ connected ? 'Connected' : connectionStatusKnown ? 'Disconnected' : 'Status unavailable' }}</p>
            <p class="text-xs text-white/50 truncate">{{ store.ssidshow || 'HotBando WiFi' }}</p>
          </div>
        </div>
        <button class="ig-btn flex-shrink-0" :class="connected ? 'ig-btn-outline' : 'ig-btn-primary'" @click="toggleConnection">
          {{ connected ? 'Disconnect' : 'Connect' }}
        </button>
      </div>
      <p v-if="alertMsg" class="text-xs mt-2 rounded-lg px-2.5 py-1.5" :class="alertType === 'danger' ? 'bg-red-500/10 text-red-400' : alertType === 'warn' ? 'bg-yellow-500/10 text-yellow-300' : 'bg-white/5 text-white/75'">{{ alertMsg }}</p>
      <p v-if="connMsg" class="text-xs mt-2" :class="connError ? 'text-red-400' : 'text-green-400'">{{ connMsg }}</p>
      <p class="text-[11px] text-white/40 mt-2">Ukiwa umeunganishwa, fungua <a href="http://10.5.50.1/status" class="text-[#FF7A30] underline">http://10.5.50.1</a> muda wowote kuangalia salio na muda wako.</p>
    </div>

    <!-- Watched today -->
    <div class="mx-4 mt-3 bg-[#111118] border border-[#1e1e2a] rounded-2xl p-4 flex items-center justify-between">
      <div>
        <p class="text-sm font-semibold text-white">Ads Watched Today</p>
        <p class="text-xs text-white/50">Tazama matangazo kupata data bure</p>
      </div>
      <p class="text-2xl font-bold text-purple-500">{{ adsWatchedToday }}</p>
    </div>

    <InstallApp />
  </template>
  </div>
</template>

<script setup>
import { ref, onMounted, onUnmounted, computed } from 'vue'
import { useRouter } from 'vue-router'
import { hotspotGet, hotspotPost } from '../../api/client'
import { useHotspotStore } from '../../stores/hotspot'
import InstallApp from '../../components/InstallApp.vue'

const router = useRouter()
const store = useHotspotStore()
const user = ref(null)
const loading = ref(true)
const hasLoaded = ref(false)
const loadError = ref(null)
const remainingTime = ref('—')
const remainingSeconds = ref(0)
const freeMB = ref(0)
const paidMB = ref('0.00')
const adsRemaining = ref(0)
const adsWatchedToday = ref(0)
const balanceSource = ref('account_balance')
const balanceSyncedAt = ref(null)
const balanceFreshness = ref('unverified')
const connected = ref(false)
const connectionStatusKnown = ref(false)
const connMsg = ref('')
const connError = ref(false)
const alertMsg = ref('')
const alertType = ref('info')
const notifications = ref([])
const showNotifications = ref(false)
const unreadCount = computed(() => notifications.value.filter(item => !item.is_read).length)
const balanceNote = computed(() => {
  if (balanceFreshness.value === 'recent') {
    const synced = balanceSyncedAt.value ? new Date(balanceSyncedAt.value) : null
    const when = synced && !Number.isNaN(synced.getTime())
      ? synced.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : 'hivi karibuni'
    return `Salio limesasishwa na matumizi ya router saa ${when}.`
  }
  if (balanceFreshness.value === 'stale') {
    return 'Salio linaonyesha taarifa ya mwisho iliyopokelewa kutoka router; matumizi ya hivi karibuni yanaweza kuchelewa kuonekana.'
  }
  return 'Salio linaloonyeshwa linatokana na akaunti yako; halijathibitishwa bado na matumizi ya router.'
})
let lowBundleNotified = false
let connectedNotified = false
let outOfBundleNotified = false
let pollTimer = null
let countdownTimer = null
let loadPromise = null

function checkAlert() {
  const hasBundle = remainingSeconds.value > 0
  const hasFree = parseFloat(freeMB.value) > 0
  if (hasBundle && remainingSeconds.value <= 300) {
    alertMsg.value = 'Bundle yako inaisha hivi karibuni! Nunua vocha au tazama matangazo kupata free internet.'
    alertType.value = 'warn'
    if (!lowBundleNotified) {
      lowBundleNotified = true
    }
  } else if (!hasBundle && !hasFree) {
    const balanceUnconfirmed = balanceFreshness.value !== 'recent'
    alertMsg.value = balanceUnconfirmed
      ? 'Salio halijathibitishwa na matumizi ya hivi karibuni ya router. Subiri kusasishwa au angalia tena muunganisho.'
      : 'Huna data. Nunua kifurushi au tazama matangazo kupata internet bure.'
    alertType.value = balanceUnconfirmed ? 'warn' : 'danger'
    lowBundleNotified = false
    connectedNotified = false
    outOfBundleNotified = true
  } else {
    alertMsg.value = hasBundle
      ? connected.value
        ? `Umeunganishwa kwenye HotBando. Una ${remainingTime.value} iliyobaki kwenye kifurushi chako.`
        : `Vocha yako bado inatumika. Tunathibitisha muunganisho wa router…`
      : balanceFreshness.value === 'recent'
        ? `Kifurushi kimeisha. Bado una ${freeMB.value} MB za bure; tazama matangazo kupata data zaidi.`
        : 'Kifurushi kimeisha. Salio la bure halijathibitishwa na matumizi ya hivi karibuni ya router.'
    alertType.value = 'info'
    lowBundleNotified = false
    outOfBundleNotified = false
    if (connected.value && !connectedNotified) {
      connectedNotified = true
    }
  }
}

function sendNotification(title, body) {
  // Update in-app alert banner
  alertMsg.value = body
  alertType.value = title.includes('Bundle yako') ? 'warn' : title.includes('Umeunganishwa') ? 'info' : 'info'

  // Add to notification inbox
  notifications.value.unshift({ id: Date.now(), title, message: body, is_read: 0 })
  syncAppBadge()

  // Send browser notification if permission granted (avoid stacking over captive portal)
  if (Notification.permission === 'granted') {
    const notification = new Notification(title, {
      body: body,
      icon: '/logo.png',
      badge: '/logo.png',
      tag: 'hotbando-' + Date.now()
    })
    notification.onclick = () => {
      notification.close()
      window.focus()
      markNotificationsRead()
    }
  }
}

async function loadData({ background = false, retriesRemaining = 1 } = {}) {
  if (loadPromise) return loadPromise
  const isInitialBlockingLoad = !hasLoaded.value && !background
  if (isInitialBlockingLoad) {
    loading.value = true
    loadError.value = null
  }
  loadPromise = (async () => {
    try {
      const r = await hotspotGet('/dashboard', {
        params: { t: Date.now() },
        timeout: 5000
      })
      if (r.redirect) {
        loading.value = false
        router.push('/hotspot/login')
        return
      }
      user.value = r.user || null
      if (r.user) {
        store.user = { ...store.user, ...r.user, mac_address: r.mac_address || r.user.mac_address || store.user?.mac_address, last_router_id: r.last_router_id || r.user.last_router_id || store.user?.last_router_id }
      }
      remainingSeconds.value = Number(r.remainingSeconds) || 0
      remainingTime.value = r.remainingTime || '—'
      freeMB.value = r.freeMB ?? 0
      paidMB.value = r.paidMB ?? '0.00'
      adsRemaining.value = r.adsRemaining || 0
      adsWatchedToday.value = r.adsWatchedToday || 0
      balanceSource.value = r.balanceSource || 'account_balance'
      balanceSyncedAt.value = r.balanceSyncedAt || null
      balanceFreshness.value = r.balanceFreshness || 'unverified'
      hasLoaded.value = true
      loadError.value = null
      loading.value = false
      checkAlert()
      // Never block initial dashboard rendering on RouterOS WireGuard API or inbox calls.
      void Promise.allSettled([
        refreshConnectionStatus({ background: true }),
        loadNotifications()
      ]).then(() => checkAlert())
    } catch (e) {
      if (e.response?.status === 401) {
        loading.value = false
        loadError.value = 'Muda wa kuingia umemalizika. Tafadhali ingia tena.'
        setTimeout(() => router.push('/hotspot/login'), 1500)
        return
      }
      // Never wipe already-loaded dashboard data on transient background poll failures.
      if (hasLoaded.value || background) return

      const status = e.response?.status
      const isTransient = !e.response || e.code === 'ECONNABORTED' || status === 502 || status === 503 || status === 504
      if (isTransient && retriesRemaining > 0) {
        await new Promise((resolve) => setTimeout(resolve, 300))
        loadPromise = null
        return loadData({ background: false, retriesRemaining: retriesRemaining - 1 })
      }

      if (status === 403) {
        loadError.value = 'Tafadhali unganisha kwenye WiFi ya HotBando.'
      } else if (status === 503) {
        loadError.value = 'Router iko offline. Tafadhali jaribu baadaye.'
      } else if (status === 500) {
        loadError.value = 'Tatizo la seva. Tafadhali jaribu tena.'
      } else if (e.code === 'ECONNABORTED' || e.message?.includes('timeout')) {
        loadError.value = 'Ombi linachukua muda mrefu. Hakikisha umeunganishwa kwenye WiFi.'
      } else if (!e.response) {
        loadError.value = 'Tatizo la mtandao. Hakikisha WiFi imeunganishwa vizuri.'
      } else {
        loadError.value = `Imeshindikana kupakia taarifa (${status || 'unknown'}). Tafadhali jaribu tena.`
      }
      loading.value = false
    } finally {
      loadPromise = null
    }
  })()
  try {
    return await loadPromise
  } finally {
    if (isInitialBlockingLoad && !loadPromise) loading.value = false
  }
}

function syncAppBadge() {
  if (!('setAppBadge' in navigator)) return
  const count = unreadCount.value
  const action = count ? navigator.setAppBadge(count) : navigator.clearAppBadge()
  action.catch(() => {})
}

async function loadNotifications() {
  try {
    const r = await hotspotGet('/notifications')
    notifications.value = Array.isArray(r.notifications) ? r.notifications : []
    syncAppBadge()
  } catch (e) { /* account dashboard remains usable if messages are unavailable */ }
}

async function markNotificationsRead() {
  try {
    await hotspotPost('/notifications/read')
    notifications.value = notifications.value.map(item => ({ ...item, is_read: 1 }))
    syncAppBadge()
  } catch (e) { /* keep the inbox visible if marking read fails */ }
}

async function loadUsage() {
  try {
    const r = await hotspotGet('/usage')
    freeMB.value = r.freeMB ?? freeMB.value
    paidMB.value = r.paidMB ?? paidMB.value
    remainingTime.value = r.remainingTime || remainingTime.value
    remainingSeconds.value = r.remainingSeconds || 0
    balanceSource.value = r.balanceSource || balanceSource.value
    balanceSyncedAt.value = r.balanceSyncedAt || null
    balanceFreshness.value = r.balanceFreshness || 'unverified'
    checkAlert()
  } catch (e) { /* ignore polling errors */ }
}

function normalizeMac(value) {
  return String(value || '').replace(/[^a-f\d]/gi, '').toLowerCase()
}

async function refreshConnectionStatus({ background = false } = {}) {
  if (!background && !connectionStatusKnown.value) connectionStatusKnown.value = false
  try {
    const status = await hotspotGet('/device-status', { timeout: 8000 })
    if (status.success === true) {
      connectionStatusKnown.value = true
      connected.value = status.isConnectedToRouter === true
    } else if (!background) {
      connected.value = false
    }
  } catch (e) {
    if (!background && !connectionStatusKnown.value) connected.value = false
  }
  checkAlert()
}

function handleVisibilityChange() {
  if (document.visibilityState === 'visible' && hasLoaded.value) {
    loadData({ background: true })
  }
}

onMounted(async () => {
  await store.init()

  if (!store.user || !store.user.id) {
    loading.value = false
    router.replace('/hotspot/login')
    return
  }

  await loadData()
  // Do NOT auto-connect on dashboard load: every Wi-Fi join opens the
  // captive portal and displays usage here so the OS captive sheet does not
  // close immediately, and internet starts only when the customer connects
  // (after buying a bundle, redeeming a voucher, or watching an ad).
  countdownTimer = setInterval(() => {
    if (remainingSeconds.value > 0) remainingSeconds.value = Math.max(0, remainingSeconds.value - 1)
    const days = Math.floor(remainingSeconds.value / 86400)
    const hours = Math.floor((remainingSeconds.value % 86400) / 3600)
    const minutes = Math.floor((remainingSeconds.value % 3600) / 60)
    remainingTime.value = remainingSeconds.value <= 0 ? 'Hakuna muda uliobaki' : days ? `${days} siku ${hours} masaa` : hours ? `${hours} masaa ${minutes} dakika` : minutes ? `${minutes} dakika` : 'Chini ya dakika moja'
    if (hasLoaded.value) checkAlert()
  }, 1000)
  pollTimer = setInterval(() => {
    if (hasLoaded.value) loadData({ background: true })
  }, 45000)
})

onUnmounted(() => {
  if (pollTimer) clearInterval(pollTimer)
  if (countdownTimer) clearInterval(countdownTimer)
})

async function toggleConnection() {
  connMsg.value = ''
  try {
    const endpoint = connected.value ? '/disconnect' : '/connect'
    const r = await hotspotPost(endpoint)
    if (r.success) {
      store.mac = r.mac || store.mac
      store.routerID = r.routerID || store.routerID
      if (store.user) store.user = { ...store.user, mac_address: store.mac || store.user.mac_address, last_router_id: store.routerID }
    }
    connMsg.value = r.message || ''
    connError.value = !r.success
    if (r.success) {
      if (endpoint === '/disconnect') {
        connected.value = false
        connectionStatusKnown.value = true
      } else {
        await refreshConnectionStatus()
        if (!connected.value) {
          connMsg.value = 'Kifaa kimeidhinishwa na router; tunathibitisha kipindi cha HotSpot…'
          setTimeout(() => { refreshConnectionStatus({ background: true }) }, 1500)
        }
      }
      loadData({ background: true })
    }
  } catch (e) {
    connError.value = true
    connMsg.value = 'Imeshindikana. Tafadhali jaribu tena.'
  }
}

// LOGOUT FUNCTION - Clear session and redirect to login
async function logout() {
  try {
    console.log('🚀 Logging out user...')
    // Call backend logout endpoint
    await hotspotPost('/logout').catch(() => {}) // Ignore errors, logout anyway
    
    // Clear store state completely
    console.log('🧹 Clearing store...')
    await store.logout()
    
    // Clear any cached data
    localStorage.removeItem('hotbando_session')
    sessionStorage.removeItem('hotbando_user')
    
    // Redirect to login with fresh session
    console.log('🔐 Redirecting to login...')
    router.replace('/hotspot/login')
  } catch (e) {
    console.error('Logout error:', e)
    // Even if logout fails, clear state and redirect
    await store.logout()
    router.replace('/hotspot/login')
  }
}
</script>
