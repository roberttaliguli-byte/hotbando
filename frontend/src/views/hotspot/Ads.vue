<template>
  <div class="pb-4">
    <!-- Header -->
    <div class="px-4 pt-4 pb-3 flex items-center justify-between">
      <button class="ig-back" @click="selectedAd ? backToList() : router.push('/hotspot/dashboard')" aria-label="Back"><i class="fa-solid fa-chevron-left"></i></button>
      <div class="text-center flex-1">
        <p class="text-xs text-white/50">{{ t('Matangazo', 'Reels') }}</p>
        <h1 class="text-xl font-bold text-white">{{ t('Tazama Matangazo', 'Watch Ads') }}</h1>
      </div>
      <span class="w-8"></span>
    </div>

    <!-- Video player view (tall mobile-first Reels layout with bottom overlay caption) -->
    <div v-if="selectedAd" class="px-2 sm:px-4">
      <div class="mx-auto max-w-md relative rounded-2xl overflow-hidden bg-black border border-[#1e1e2a] shadow-2xl h-[70vh] min-h-[420px] max-h-[760px] flex items-center justify-center">
        <video
          v-if="selectedAd.video_url"
          :src="selectedAd.video_url"
          autoplay
          :muted="isMuted"
          playsinline
          webkit-playsinline
          preload="auto"
          controls
          controlsList="nodownload"
          class="w-full h-full object-contain bg-black"
          @loadedmetadata="onLoadedMetadata"
          @canplay="tryAutoplay"
          @play="isPaused = false"
          @pause="isPaused = true"
          @timeupdate="onTimeUpdate"
          @ended="completeAd"
          ref="videoRef"
        ></video>
        <img v-else-if="selectedAd.image_url && !selectedAd._imageFailed" :src="selectedAd.image_url" class="w-full h-full object-cover" @error="selectedAd._imageFailed = true">
        <div v-else class="w-full h-full flex flex-col items-center justify-center text-white/50">
          <i class="fa-solid fa-play text-4xl mb-2"></i>
          <p class="text-sm">{{ selectedAd.title }}</p>
        </div>

        <!-- Centered Tap-to-Play button when mobile browser pauses autoplay -->
        <button
          v-if="selectedAd.video_url && isPaused"
          type="button"
          class="absolute z-10 flex items-center gap-2 bg-[#FF7A30] hover:bg-[#ea6a24] text-white font-semibold px-5 py-3 rounded-full shadow-2xl"
          @click="manualPlay"
        >
          <i class="fa-solid fa-play"></i> Cheza Tangazo
        </button>

        <!-- Top floating sponsor & watch progress pills -->
        <div class="pointer-events-none absolute inset-x-0 top-0 p-3 flex items-center justify-between gap-2 bg-gradient-to-b from-black/75 to-transparent">
          <div class="flex items-center gap-2 min-w-0">
            <span class="bg-[#FF7A30] text-white text-[10px] font-bold px-2 py-0.5 rounded-full tracking-wide">SPONSORED</span>
            <span class="text-xs font-semibold text-white/90 truncate drop-shadow">{{ selectedAd.sponsor_name || 'HotBando Ads' }}</span>
          </div>
          <div class="flex items-center gap-1.5 flex-shrink-0">
            <button
              v-if="selectedAd.video_url"
              type="button"
              class="pointer-events-auto bg-black/65 backdrop-blur-sm border border-white/15 text-white text-[11px] px-2.5 py-1 rounded-full"
              @click="toggleMute"
              :aria-label="isMuted ? 'Unmute' : 'Mute'"
            >
              <i class="fa-solid" :class="isMuted ? 'fa-volume-xmark' : 'fa-volume-high'"></i>
            </button>
            <span
              v-if="requiredWatchSeconds > 0"
              data-testid="ads-watch-ratio"
              class="backdrop-blur-sm border text-white text-[11px] font-semibold px-2.5 py-1 rounded-full tabular-nums"
              :class="readyToClaim ? 'bg-emerald-600/85 border-emerald-300/60' : 'bg-black/65 border-white/15'"
            >
              {{ watchedDisplaySeconds }}s / {{ requiredWatchSeconds }}s · {{ watchRatioPct }}%
            </span>
            <span class="bg-[#FF7A30]/90 text-white text-[11px] font-bold px-2.5 py-1 rounded-full">
              +{{ rewardMB }} MB
            </span>
          </div>
        </div>

        <!-- Bottom overlay caption (sits safely above native video controls on video ads) -->
        <div
          class="pointer-events-none absolute inset-x-0 bg-gradient-to-t from-black/95 via-black/75 to-transparent px-4 pt-12"
          :class="selectedAd.video_url ? 'bottom-12 pb-3' : 'bottom-0 pb-4'"
        >
          <p class="text-base font-bold text-white leading-snug drop-shadow">{{ selectedAd.title }}</p>
          <p v-if="selectedAd.description" class="text-xs text-white/80 mt-1 line-clamp-2 drop-shadow">{{ selectedAd.description }}</p>
          <div class="flex items-center justify-between gap-2 mt-2 text-[11px] text-white/70">
            <span>Reward: <b class="text-white">+{{ rewardMB }} MB</b> · {{ watchedDisplaySeconds }}s / {{ requiredWatchSeconds }}s ({{ watchRatioPct }}%)</span>
            <span>{{ selectedAd.views_count || 0 }} views · {{ adsRemaining }} left</span>
          </div>
        </div>
        <div class="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-white/15 z-10 overflow-hidden">
          <div
            data-testid="ads-watch-progress-bar"
            class="h-full transition-all duration-200 ease-out"
            :class="readyToClaim ? 'bg-emerald-400' : 'bg-[#FF7A30]'"
            :style="{ width: watchRatioPct + '%' }"
          ></div>
        </div>
      </div>

      <p v-if="message" class="text-sm mt-3 mx-auto max-w-md p-3 rounded-xl" :class="messageError ? 'bg-red-500/10 text-red-400 border border-red-500/30' : 'bg-green-500/10 text-green-400 border border-green-500/30'">
        {{ message }}
      </p>
      <div v-if="!messageError && message" class="mx-auto max-w-md mt-2 flex gap-2">
        <button v-if="pendingRouter" class="ig-btn ig-btn-primary flex-1 text-sm py-2.5" :disabled="connectingNow" @click="connectAfterAd">{{ connectingNow ? 'Inaunganisha…' : 'Unganisha Mtandao Sasa' }}</button>
        <button class="ig-btn flex-1 text-sm py-2.5" :class="pendingRouter ? 'ig-btn-outline' : 'ig-btn-primary'" @click="router.push('/hotspot/dashboard')">Rudi Dashboard</button>
      </div>
      <div v-else-if="readyToClaim" class="mx-auto max-w-md mt-2">
        <button class="ig-btn ig-btn-primary w-full text-sm py-2.5 flex items-center justify-center gap-2 disabled:opacity-75" :disabled="completing" @click="completeAd">
          <i class="fa-solid" :class="completing ? 'fa-circle-notch fa-spin' : 'fa-circle-check'"></i>
          <span>{{ completing ? 'Inapokea zawadi...' : `Pokea +${rewardMB} MB Sasa` }}</span>
        </button>
      </div>

      <!-- Recommended videos -->
      <p v-if="recommendedAds.length" class="pt-5 pb-2 text-sm font-semibold text-white max-w-md mx-auto">Recommended</p>
      <div v-if="recommendedAds.length" class="space-y-3 max-w-md mx-auto">
        <div v-for="ad in recommendedAds" :key="ad.id" class="bg-[#111118] border border-[#1e1e2a] rounded-2xl p-3 flex gap-3" @click="playAd(ad)">
          <div class="relative w-28 h-20 rounded-xl overflow-hidden flex-shrink-0 bg-[#0d0d14]">
            <img v-if="ad.image_url && !ad._imageFailed" :src="ad.image_url" class="w-full h-full object-cover" loading="lazy" @error="ad._imageFailed = true">
            <video v-else-if="ad.video_url" :src="ad.video_url" class="w-full h-full object-cover" preload="metadata" muted playsinline></video>
            <div v-else class="w-full h-full flex items-center justify-center"><i class="fa-solid fa-play text-white/40"></i></div>
            <span class="absolute bottom-1 right-1 bg-black/70 text-white text-[10px] px-1.5 py-0.5 rounded">{{ ad.duration }}s</span>
          </div>
          <div class="flex-1 min-w-0">
            <p class="text-sm font-semibold text-white">{{ ad.title }}</p>
            <span class="bg-[#FF7A30]/10 text-[#FF7A30] text-[10px] font-semibold px-1.5 py-0.5 rounded inline-block mt-1">SPONSORED</span>
            <p class="text-xs text-white/50 mt-1">Earn {{ adMB(ad) }} MB free</p>
          </div>
        </div>
      </div>
    </div>

    <!-- List view -->
    <div v-else>
      <div class="mx-4 bg-[#111118] border border-[#1e1e2a] rounded-2xl p-4 flex items-center justify-between">
        <div>
          <p class="text-sm font-semibold text-white">{{ t('Matangazo Uliyotazama Leo', 'Ads Watched Today') }}</p>
          <p class="text-xs text-white/50">{{ t('Tazama matangazo kupata data bure', 'Watch ads to earn free data') }}</p>
        </div>
        <p class="text-2xl font-bold text-purple-500">{{ adsWatchedToday }}</p>
      </div>

      <!-- Daily limit reached: waiting timer -->
      <div v-if="adsRemaining <= 0" class="mx-4 mt-3 bg-[#111118] border border-[#1e1e2a] rounded-2xl p-6 text-center">
        <i class="fa-solid fa-hourglass-half text-[#FF7A30] text-3xl"></i>
        <p class="text-base font-bold text-white mt-3">{{ t('Umemaliza matangazo ya leo', 'Daily ad limit reached') }}</p>
        <p class="text-xs text-white/50 mt-1">{{ t('Unaweza kuendelea kutazama baada ya', 'More ads available in') }}</p>
        <p class="text-3xl font-bold text-[#FF7A30] mt-3 tabular-nums">{{ timerText }}</p>
      </div>

      <div v-else-if="adsList.length === 0" class="mx-4 mt-3 bg-[#111118] border border-[#1e1e2a] rounded-2xl p-8 text-center">
        <i class="fas text-5xl mb-4" :class="messageError ? 'fa-circle-info text-white/40' : 'fa-circle-check text-green-500'"></i>
        <p class="text-sm font-semibold text-white">{{ message || t('Hakuna matangazo kwa sasa', 'No ads available right now') }}</p>
        <p class="text-xs text-white/40 mt-1">Come back later for more free data</p>
      </div>

      <p class="px-4 pt-5 pb-2 text-sm font-semibold text-white">Today's Ads</p>
      <div class="px-4 space-y-3">
        <div v-for="ad in adsList" :key="ad.id" class="bg-[#111118] border border-[#1e1e2a] rounded-2xl p-3 flex gap-3" :class="{ 'opacity-50 pointer-events-none': adsRemaining <= 0 }" @click="playAd(ad)">
          <div class="relative w-28 h-20 rounded-xl overflow-hidden flex-shrink-0 bg-[#0d0d14]">
            <img v-if="ad.image_url && !ad._imageFailed" :src="ad.image_url" class="w-full h-full object-cover" loading="lazy" @error="ad._imageFailed = true">
            <video v-else-if="ad.video_url" :src="ad.video_url" class="w-full h-full object-cover" preload="metadata" muted playsinline></video>
            <div v-else class="w-full h-full flex items-center justify-center"><i class="fa-solid fa-play text-white/40"></i></div>
            <span class="absolute bottom-1 right-1 bg-black/70 text-white text-[10px] px-1.5 py-0.5 rounded">{{ ad.duration }}s</span>
            <span v-if="adsRemaining <= 0" class="absolute inset-0 bg-black/60 flex items-center justify-center"><i class="fa-solid fa-lock text-white/40 text-lg"></i></span>
          </div>
          <div class="flex-1 min-w-0">
            <p class="text-sm font-semibold text-white truncate">{{ ad.title }}</p>
            <div class="flex items-center gap-1.5 mt-0.5">
              <span class="bg-[#FF7A30]/10 text-[#FF7A30] text-[10px] font-semibold px-1.5 py-0.5 rounded">SPONSORED</span>
              <span class="text-xs text-white/50">Earn {{ adMB(ad) }} MB free</span>
            </div>
            <p class="text-xs text-white/50 mt-1 truncate">{{ ad.description }}</p>
          </div>
        </div>
      </div>
    </div>

    <p v-if="message && !selectedAd" class="text-sm mt-3 mx-4 p-3 rounded-xl" :class="messageError ? 'bg-red-500/10 text-red-400 border border-red-500/30' : 'bg-green-500/10 text-green-400 border border-green-500/30'">{{ message }}</p>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, watch, onUnmounted } from 'vue'
import { useRouter } from 'vue-router'
import { hotspotGet, hotspotPost } from '../../api/client'
import { useHotspotStore } from '../../stores/hotspot'
import { useHotspotI18n } from '../../utils/hotspotI18n'

const { t } = useHotspotI18n()

const router = useRouter()
const store = useHotspotStore()
const adsList = ref([])
const selectedAd = ref(null)
const videoRef = ref(null)
const adsWatchedToday = ref(0)
const adsRemaining = ref(0)
const message = ref('')
const messageError = ref(false)
const resetIn = ref(0)
const timerText = ref('')
const maxWatchedSeconds = ref(0)
const metadataDuration = ref(0)
const completing = ref(false)
const pendingRouter = ref(false)
const connectingNow = ref(false)
const adStartToken = ref('')
const adStartedAtMs = ref(0)
const isMuted = ref(false)
const isPaused = ref(false)
let imageTimer = null
let tickTimer = null

const rewardMB = computed(() => selectedAd.value ? (selectedAd.value.reward_bytes / 1048576).toFixed(1) : 0)
const effectiveDisplayDuration = computed(() => {
  const declared = Number(selectedAd.value?.duration || 0)
  if (metadataDuration.value > 0 && declared > 0) return Math.min(declared, metadataDuration.value)
  return metadataDuration.value || declared || 0
})
const requiredWatchSeconds = computed(() => {
  if (effectiveDisplayDuration.value <= 0) return 0
  return Math.max(1, Math.ceil(effectiveDisplayDuration.value * 0.8))
})
const watchedDisplaySeconds = computed(() => {
  if (requiredWatchSeconds.value <= 0) return Math.floor(maxWatchedSeconds.value)
  return Math.min(requiredWatchSeconds.value, Math.floor(maxWatchedSeconds.value))
})
const watchRatioPct = computed(() => {
  if (requiredWatchSeconds.value <= 0) return 0
  return Math.min(100, Math.round((maxWatchedSeconds.value / requiredWatchSeconds.value) * 100))
})
const readyToClaim = computed(() => {
  if (!selectedAd.value || !selectedAd.value.video_url || requiredWatchSeconds.value <= 0) return false
  return maxWatchedSeconds.value >= requiredWatchSeconds.value && !message.value
})

const recommendedAds = computed(() =>
  adsList.value.filter(ad => !selectedAd.value || ad.id !== selectedAd.value.id)
)

function adMB(ad) {
  return (ad.reward_bytes / 1048576).toFixed(1)
}

onMounted(async () => { try { await fetchList() } catch {} })
onUnmounted(() => {
  if (imageTimer) clearTimeout(imageTimer)
  if (tickTimer) clearInterval(tickTimer)
})

function startCountdown(seconds) {
  if (tickTimer) clearInterval(tickTimer)
  resetIn.value = Math.max(0, Math.floor(seconds || 0))
  updateTimerText()
  tickTimer = setInterval(() => {
    resetIn.value = Math.max(0, resetIn.value - 1)
    updateTimerText()
    if (resetIn.value <= 0) {
      clearInterval(tickTimer)
      tickTimer = null
      fetchList()
    }
  }, 1000)
}

function updateTimerText() {
  const s = resetIn.value
  const h = String(Math.floor(s / 3600)).padStart(2, '0')
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0')
  const sec = String(s % 60).padStart(2, '0')
  timerText.value = `${h}:${m}:${sec}`
}

watch(selectedAd, (ad) => {
  if (imageTimer) clearTimeout(imageTimer)
  imageTimer = null
  if (ad && !ad.video_url && ad.image_url) {
    imageTimer = setTimeout(completeAd, (ad.duration || 5) * 1000)
  }
})

async function fetchList({ keepMessage = false } = {}) {
  try {
    const r = await hotspotGet('/ads-list', { timeout: 8000 })
    if (r.success) {
      adsList.value = r.ads || []
      adsWatchedToday.value = r.adsWatchedToday || 0
      adsRemaining.value = r.adsRemaining || 0
      if (adsRemaining.value <= 0) startCountdown(r.resetIn || 0)
      else if (tickTimer) { clearInterval(tickTimer); tickTimer = null }
      if (!keepMessage) {
        message.value = ''
        messageError.value = false
      }
    } else if (!keepMessage) {
      adsList.value = []
      message.value = r.message || 'No ads available right now'
      messageError.value = true
    }
  } catch {
    if (!keepMessage) {
      adsList.value = []
      message.value = 'Imeshindikana kupata matangazo.'
      messageError.value = true
    }
  }
}

async function playAd(ad) {
  if (adsRemaining.value <= 0) return
  message.value = ''
  messageError.value = false
  pendingRouter.value = false
  maxWatchedSeconds.value = 0
  metadataDuration.value = 0
  completing.value = false
  adStartToken.value = ''
  adStartedAtMs.value = Date.now()
  isMuted.value = false
  isPaused.value = false
  try {
    // Tell the server which ad is starting. complete-ad requires this
    // server-side start marker, otherwise the reward is rejected.
    const r = await hotspotGet('/get-ad', { params: { ad_id: ad.id }, timeout: 8000 })
    if (!r.success || !r.ad) {
      message.value = r.message || 'Imeshindikana kuanzisha tangazo.'
      messageError.value = true
      return
    }
    adStartToken.value = r.start_token || r.ad.start_token || ''
    adStartedAtMs.value = Date.now()
    selectedAd.value = r.ad
  } catch (e) {
    message.value = e.response?.data?.error || 'Imeshindikana kuanzisha tangazo.'
    messageError.value = true
  }
}

function onLoadedMetadata() {
  const dur = Number(videoRef.value?.duration)
  if (Number.isFinite(dur) && dur > 0) {
    metadataDuration.value = Math.round(dur)
  }
  tryAutoplay()
}

async function tryAutoplay() {
  const el = videoRef.value
  if (!el || !el.paused) {
    isPaused.value = false
    return
  }
  try {
    await el.play()
    isPaused.value = false
  } catch {
    // iOS Safari / Android Chrome block unmuted autoplay: fall back cleanly to muted autoplay.
    try {
      el.muted = true
      isMuted.value = true
      await el.play()
      isPaused.value = false
    } catch {
      isPaused.value = true
    }
  }
}

async function manualPlay() {
  const el = videoRef.value
  if (!el) return
  try {
    await el.play()
    isPaused.value = false
  } catch {
    el.muted = true
    isMuted.value = true
    el.play().catch(() => {})
    isPaused.value = false
  }
}

function toggleMute() {
  const el = videoRef.value
  isMuted.value = !isMuted.value
  if (el) el.muted = isMuted.value
}

function onTimeUpdate() {
  const cur = Number(videoRef.value?.currentTime)
  const wallElapsed = Math.max(0, (Date.now() - adStartedAtMs.value) / 1000) + 0.35
  const verified = Math.min(cur, wallElapsed)
  if (Number.isFinite(verified) && verified > maxWatchedSeconds.value) {
    maxWatchedSeconds.value = verified
  }
}

async function connectAfterAd() {
  if (connectingNow.value) return
  connectingNow.value = true
  try {
    const r = await hotspotPost('/connect', {}, { timeout: 10000 })
    if (r.success) {
      pendingRouter.value = false
      messageError.value = false
      message.value = r.message || 'Umeunganishwa kwenye mtandao!'
      await store.refreshUser().catch(() => null)
    } else {
      messageError.value = true
      message.value = r.message || 'Imeshindikana kuunganisha router. Jaribu tena.'
    }
  } catch (e) {
    messageError.value = true
    message.value = e.response?.data?.error || 'Imeshindikana kuunganisha router.'
  } finally {
    connectingNow.value = false
  }
}

function backToList(clearMessage = false) {
  if (imageTimer) clearTimeout(imageTimer)
  imageTimer = null
  selectedAd.value = null
  maxWatchedSeconds.value = 0
  metadataDuration.value = 0
  pendingRouter.value = false
  if (clearMessage) {
    message.value = ''
    messageError.value = false
  }
}

async function completeAd() {
  if (!selectedAd.value || completing.value) return
  completing.value = true
  // Image ads complete via the timer, so there is no video currentTime.
  const current = Number(videoRef.value?.currentTime || 0)
  const watched = selectedAd.value.video_url
    ? Math.max(current, maxWatchedSeconds.value, metadataDuration.value || 0)
    : (selectedAd.value.duration || 0)
  const adId = selectedAd.value.id
  const token = adStartToken.value || undefined
  try {
    const r = await hotspotPost('/complete-ad', {
      ad_id: adId,
      watched_duration: Math.round(watched),
      completion_token: token
    }, { timeout: 8000 })
    if (r.success) {
      adsWatchedToday.value = r.adsWatchedToday || 0
      adsRemaining.value = r.adsRemaining || 0
      const routerPending = !!r.pendingRouter
      pendingRouter.value = routerPending
      message.value = r.message || `Umepata ${r.addedMB || 0} MB!`
      messageError.value = false
      completing.value = false
      if (imageTimer) clearTimeout(imageTimer)
      void Promise.allSettled([fetchList({ keepMessage: true }), store.refreshUser()])
      if (!routerPending) {
        setTimeout(() => backToList(false), 1800)
      }
    } else {
      pendingRouter.value = false
      message.value = r.message || 'Imeshindikana kukamilisha tangazo.'
      messageError.value = true
    }
  } catch (e) {
    pendingRouter.value = false
    message.value = e.response?.data?.error || 'Imeshindikana kukamilisha tangazo.'
    messageError.value = true
  } finally {
    completing.value = false
  }
}
</script>
