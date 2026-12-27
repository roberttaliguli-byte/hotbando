<template>
  <div class="hb-app-page" :data-theme="themeStore.mode">
    <div class="hb-app-shell">
      <!-- Header -->
      <header class="hb-app-header">
        <div class="hb-app-brand">
          <img src="/logo.png" alt="HotBando" class="hb-app-logo" />
          <div>
            <span class="hb-app-name">HotBando</span>
            <span class="hb-app-mode" :class="{ 'is-full': store.onWifi }">
              <i class="fa-solid" :class="store.onWifi ? 'fa-wifi' : 'fa-mobile-screen'"></i>
              {{ store.onWifi ? t('WiFi Kamili', 'Full WiFi Mode') : t('Normal Mode · Popote', 'Normal Mode · Anywhere') }}
            </span>
          </div>
        </div>
        <div class="hb-app-header-actions">
          <ThemeToggle compact />
          <button v-if="!isStandalone" type="button" class="hb-app-icon-btn" :title="t('Weka App', 'Install App')" @click="tab = 'account'">
            <i class="fa-solid fa-download"></i>
          </button>
        </div>
      </header>

      <!-- Connectivity / offline banners -->
      <div v-if="offline" class="hb-app-banner is-warning">
        <i class="fa-solid fa-wifi-slash"></i>
        <span>{{ t('Hakuna mtandao — unaona ofa na vifurushi vilivyohifadhiwa.', 'Offline — showing saved offers and bundles.') }}</span>
        <button type="button" @click="loadAll">{{ t('Jaribu tena', 'Retry') }}</button>
      </div>
      <div v-else-if="!store.onWifi" class="hb-app-banner">
        <i class="fa-solid fa-circle-info"></i>
        <span>{{ t('Ukiungana na HotBando WiFi unapata intaneti, salio na matumizi ya data/muda.', 'Connect to HotBando WiFi for internet, balance and data/time usage.') }}</span>
        <button type="button" :disabled="checkingWifi" @click="checkWifi">
          <i class="fa-solid" :class="checkingWifi ? 'fa-circle-notch fa-spin' : 'fa-arrows-rotate'"></i>
          {{ t('Kagua', 'Check') }}
        </button>
      </div>

      <!-- Pending reward credits bar -->
      <div v-if="rewards.pending_mb > 0" class="hb-credits-bar">
        <div class="flex items-center gap-2">
          <i class="fa-solid fa-gift"></i>
          <span>{{ t(`Zawadi zako: ${rewards.pending_mb} MB zinasubiri`, `Your rewards: ${rewards.pending_mb} MB pending`) }}</span>
        </div>
        <button v-if="store.onWifi" type="button" :disabled="redeemBusy" @click="redeemCredits">
          {{ redeemBusy ? t('Inahamisha...', 'Converting...') : t('Badilisha kuwa MB', 'Convert to MB') }}
        </button>
        <button v-else type="button" @click="tab = 'rewards'">{{ t('Angalia', 'View') }}</button>
      </div>

      <main class="hb-app-main">
        <!-- ================= HOME: SOCIAL FEED ================= -->
        <section v-show="tab === 'home'" class="hb-app-tab">
          <div class="hb-feed-intro">
            <h1>{{ t('Ofa na Matangazo', 'Offers & Feed') }}</h1>
            <p>{{ t('Bonyeza ofa upate zawadi za MB zinazokusubiri ukiungana na HotBando WiFi.', 'Tap offers to collect MB reward credits, redeemable on HotBando WiFi.') }}</p>
          </div>

          <div v-if="loadingFeed && !feed.length" class="hb-skeleton-list">
            <div v-for="n in 3" :key="n" class="hb-skeleton"></div>
          </div>

          <div v-else-if="feed.length" class="hb-feed-list">
            <article v-for="ad in feed" :key="ad.id" class="hb-feed-card">
              <div class="hb-feed-media">
                <video v-if="ad.is_video && ad.video_url" :src="mediaUrl(ad.video_url)" autoplay muted loop playsinline preload="metadata"></video>
                <img v-else-if="ad.image_url" :src="mediaUrl(ad.image_url)" :alt="ad.title" loading="lazy" />
                <div v-else class="hb-feed-media-empty"><i class="fa-solid fa-fire"></i></div>
                <span class="hb-feed-reward">+{{ ad.reward_mb || 15 }} MB</span>
                <span v-if="ad.cta_tier === 'golden_orange'" class="hb-feed-golden">
                  Golden +{{ ad.golden_reward_mb }}MB + {{ ad.golden_reward_minutes }}m
                </span>
              </div>

              <div class="hb-feed-body">
                <div class="hb-feed-sponsor">
                  <span class="hb-feed-avatar"><i class="fa-solid fa-bolt"></i></span>
                  <div class="min-w-0 flex-1">
                    <p class="font-bold truncate">{{ ad.sponsor_name }}</p>
                    <p class="text-[11px] opacity-60">{{ t('Ofa ya HotBando', 'HotBando Offer') }}</p>
                  </div>
                  <span class="hb-feed-cat">{{ ad.cta_label || t('Bonyeza', 'Tap') }}</span>
                </div>

                <h2 class="hb-feed-title">{{ ad.title }}</h2>
                <p v-if="ad.description" class="hb-feed-desc">{{ ad.description }}</p>

                <div class="hb-feed-actions">
                  <button type="button" :class="{ 'is-active': ad.liked_by_me }" @click="toggleLike(ad)">
                    <i class="fa-solid fa-heart"></i> {{ ad.likes_count || 0 }}
                  </button>
                  <button type="button" @click="openComments(ad)">
                    <i class="fa-solid fa-comment"></i> {{ ad.comments_count || 0 }}
                  </button>
                  <button type="button" @click="shareAd(ad)">
                    <i class="fa-solid fa-share-nodes"></i> {{ t('Shiriki', 'Share') }}
                  </button>
                  <button v-if="ad.cta_target" type="button" class="hb-feed-visit" @click="openTarget(ad.cta_target)">
                    <i class="fa-solid fa-arrow-up-right-from-square"></i> {{ t('Tembelea', 'Visit') }}
                  </button>
                </div>

                <button
                  type="button"
                  class="hb-feed-claim"
                  :disabled="claimingId === ad.id || claimedIds.has(ad.id)"
                  @click="claimReward(ad)"
                >
                  <i class="fa-solid" :class="claimedIds.has(ad.id) ? 'fa-circle-check' : 'fa-hand-pointer'"></i>
                  {{ claimedIds.has(ad.id)
                    ? t('Zawadi imehifadhiwa ✓', 'Reward saved ✓')
                    : (claimingId === ad.id ? t('Inahifadhi...', 'Saving...') : t(`Bonyeza Upate +${ad.reward_mb || 15} MB za Zawadi`, `Tap to Collect +${ad.reward_mb || 15} MB Credits`)) }}
                </button>
              </div>
            </article>
          </div>

          <div v-else class="hb-empty-state">
            <i class="fa-solid fa-fire"></i>
            <p>{{ t('Hakuna ofa kwa sasa. Jaribu tena baadaye.', 'No offers right now. Check back soon.') }}</p>
          </div>
        </section>

        <!-- ================= BUNDLES & NETWORK OFFERS ================= -->
        <section v-show="tab === 'bundles'" class="hb-app-tab">
          <div class="hb-feed-intro">
            <h1>{{ t('Vifurushi na Ofa', 'Bundles & Offers') }}</h1>
            <p>{{ t('Angalia bei na ofa za mtandao kila siku. Kununua na kuwasha intaneti hufanyika ukiwa kwenye HotBando WiFi.', 'Browse plans and network offers anytime. Buying and activating internet happens on HotBando WiFi.') }}</p>
          </div>

          <h3 class="hb-section-title">{{ t('Vifurushi vya Intaneti', 'Internet Bundles') }}</h3>
          <div class="hb-bundle-grid">
            <div v-for="pkg in packages" :key="pkg.id" class="hb-bundle-card">
              <span class="hb-bundle-price">TSh {{ Number(pkg.price || 0).toLocaleString() }}</span>
              <span class="hb-bundle-name">{{ pkg.name }}</span>
              <span v-if="pkg.description" class="hb-bundle-desc">{{ pkg.description }}</span>
              <div class="hb-bundle-meta">
                <span v-if="pkg.data_limit_mb"><i class="fa-solid fa-database"></i> {{ pkg.data_limit_mb }} MB</span>
                <span v-else><i class="fa-solid fa-infinity"></i> {{ t('Bila kikomo', 'Unlimited') }}</span>
                <span v-if="pkg.speed_limit_mbps"><i class="fa-solid fa-gauge-high"></i> {{ pkg.speed_limit_mbps }} Mbps</span>
              </div>
            </div>
          </div>
          <p v-if="!packages.length && !loadingBundles" class="hb-empty-state">{{ t('Vifurushi vitapakia muda mfupi.', 'Bundles will load shortly.') }}</p>

          <h3 class="hb-section-title">{{ t('Ofa za Mtandao na Zawadi', 'Network Offers & Rewards') }}</h3>
          <div v-if="offers.length" class="hb-offer-list">
            <div v-for="offer in offers" :key="offer.id" class="hb-offer-card">
              <div class="hb-offer-text">
                <p class="font-bold">{{ offer.title }}</p>
                <p class="hb-offer-sub">{{ offer.sponsor_name }} · {{ offer.cta_label }}</p>
                <p v-if="offer.description" class="hb-offer-desc">{{ offer.description }}</p>
              </div>
              <button type="button" :disabled="claimingId === offer.id || claimedIds.has(offer.id)" @click="claimReward(offer)">
                +{{ offer.reward_mb || 15 }} MB
              </button>
            </div>
          </div>
          <p v-else class="hb-empty-state">{{ t('Hakuna ofa za ziada kwa sasa.', 'No extra offers right now.') }}</p>

          <div class="hb-connect-cta">
            <p>{{ t('Unganisha kwenye HotBando WiFi kununua kifurushi na kutumia intaneti yako.', 'Connect to HotBando WiFi to buy a bundle and use your internet.') }}</p>
            <button type="button" @click="tab = 'account'">{{ t('Jinsi ya Kuungana', 'How to Connect') }}</button>
          </div>
        </section>

        <!-- ================= REWARDS ================= -->
        <section v-show="tab === 'rewards'" class="hb-app-tab">
          <div class="hb-feed-intro">
            <h1>{{ t('Zawadi Zangu', 'My Rewards') }}</h1>
            <p>{{ t('Zawadi unazopata hapa zinahifadhiwa na kubadilika kuwa MB halisi ukiungana na HotBando WiFi.', 'Rewards earned here are saved and turn into real MB when you connect to HotBando WiFi.') }}</p>
          </div>

          <div class="hb-reward-hero">
            <span class="hb-reward-label">{{ t('Zinasubiri Kubadilishwa', 'Pending Credits') }}</span>
            <div class="hb-reward-amount">{{ rewards.pending_mb }} <small>MB</small></div>
            <button
              v-if="store.onWifi"
              type="button"
              class="hb-reward-redeem"
              :disabled="redeemBusy || !rewards.pending_mb"
              @click="redeemCredits"
            >
              <i class="fa-solid fa-bolt"></i> {{ redeemBusy ? t('Inahamisha...', 'Converting...') : t('Badilisha kuwa Intaneti Sasa', 'Convert to Internet Now') }}
            </button>
            <p v-else class="hb-reward-hint">{{ t('Unganisha kwenye HotBando WiFi kubadilisha zawadi hizi kuwa intaneti.', 'Connect to HotBando WiFi to convert these credits into internet.') }}</p>
            <div class="hb-reward-stats">
              <div><b>{{ rewards.total_mb }} MB</b><span>{{ t('Jumla iliyopatikana', 'Total earned') }}</span></div>
              <div><b>{{ rewards.redeemed_mb }} MB</b><span>{{ t('Imetumika / Kubadilishwa', 'Redeemed') }}</span></div>
            </div>
          </div>

          <h3 class="hb-section-title">{{ t('Histori ya Zawadi', 'Reward History') }}</h3>
          <div v-if="rewards.credits?.length" class="hb-credit-list">
            <div v-for="credit in rewards.credits" :key="credit.id" class="hb-credit-row">
              <div>
                <b>+{{ credit.reward_mb }} MB</b>
                <span>{{ credit.status === 'redeemed' ? t('Imebadilishwa', 'Redeemed') : t('Inasubiri', 'Pending') }}</span>
              </div>
              <small>{{ formatDate(credit.created_at) }}</small>
            </div>
          </div>
          <p v-else class="hb-empty-state">{{ t('Bado hujapata zawadi. Bonyeza ofa kwenye Home kuanza!', 'No rewards yet. Tap an offer on Home to start!') }}</p>
        </section>

        <!-- ================= ACCOUNT ================= -->
        <section v-show="tab === 'account'" class="hb-app-tab">
          <div class="hb-feed-intro">
            <h1>{{ t('Akaunti Yangu', 'My Account') }}</h1>
          </div>

          <div v-if="store.isLoggedIn" class="hb-account-card">
            <div class="hb-account-avatar"><i class="fa-solid fa-user"></i></div>
            <div class="flex-1 min-w-0">
              <p class="font-extrabold">{{ store.user?.name || t('Mteja wa HotBando', 'HotBando Customer') }}</p>
              <p class="text-xs opacity-70">{{ store.user?.phone_number || '' }}</p>
            </div>
            <button type="button" class="hb-account-logout" @click="logout">{{ t('Toka', 'Logout') }}</button>
          </div>

          <div v-else class="hb-auth-card">
            <div class="hb-auth-tabs">
              <button type="button" :class="{ active: authMode === 'login' }" @click="authMode = 'login'">{{ t('Ingia', 'Sign In') }}</button>
              <button type="button" :class="{ active: authMode === 'signup' }" @click="authMode = 'signup'">{{ t('Jisajili', 'Sign Up') }}</button>
            </div>
            <form class="hb-auth-form" @submit.prevent="submitAuth">
              <input v-if="authMode === 'signup'" v-model="authName" type="text" :placeholder="t('Jina lako', 'Your name')" required />
              <input v-model="authPhone" type="tel" :placeholder="t('Namba ya simu (07...)', 'Phone number (07...)')" required />
              <input v-model="authPassword" type="password" :placeholder="t('Neno la siri', 'Password')" required />
              <button type="submit" :disabled="authBusy">
                {{ authBusy ? t('Subiri...', 'Please wait...') : (authMode === 'login' ? t('Ingia', 'Sign In') : t('Jisajili', 'Create Account')) }}
              </button>
              <p v-if="authMsg" class="hb-auth-msg" :class="{ 'is-error': authError }">{{ authMsg }}</p>
            </form>
            <p class="hb-auth-note">
              {{ t('Akaunti hii inatumika popote, hata ukiwa hauko kwenye WiFi ya HotBando.', 'This account works anywhere, even when you are not on HotBando WiFi.') }}
            </p>
          </div>

          <h3 class="hb-section-title">{{ t('Kuungana na HotBando WiFi', 'Connect to HotBando WiFi') }}</h3>
          <div class="hb-wifi-guide">
            <p>{{ t('Chagua mtandao wowote wa HotBando kwenye simu yako — hakuna password inahitajika:', 'Select any HotBando network on your phone — no password required:') }}</p>
            <div class="hb-ssid">༺ HOTBANDO 🔥🔥🔥 2G༻⫷⫸</div>
            <div class="hb-ssid">༺ HOTBANDO 🔥🔥🔥 5G༻⫷⫸</div>
            <p class="text-xs opacity-70">{{ t('Ukiungana, app itafungua kiotomatiki salio, vifurushi, matumizi ya data na muda, na zawadi zako zitabadilika kuwa MB.', 'Once connected, the app unlocks your balance, bundles, data/time usage, and pending rewards convert to MB.') }}</p>
            <button type="button" :disabled="checkingWifi" @click="checkWifi">
              <i class="fa-solid" :class="checkingWifi ? 'fa-circle-notch fa-spin' : 'fa-wifi'"></i>
              {{ checkingWifi ? t('Inakagua...', 'Checking...') : t('Niko kwenye HotBando WiFi — Kagua', 'I am on HotBando WiFi — Check') }}
            </button>
          </div>

          <h3 class="hb-section-title">{{ t('Weka App Kwenye Simu', 'Install the App') }}</h3>
          <AppInstallCard compact />
        </section>
      </main>

      <!-- Bottom navigation -->
      <nav class="hb-app-nav">
        <button v-for="item in navItems" :key="item.key" type="button" class="hb-app-nav-item" :class="{ active: tab === item.key }" @click="tab = item.key">
          <i class="fa-solid" :class="item.icon"></i>
          <span>{{ item.label }}</span>
          <i v-if="item.key === 'rewards' && rewards.pending_mb > 0" class="hb-nav-dot"></i>
        </button>
      </nav>

      <!-- Comments drawer -->
      <div v-if="commentAd" class="hb-drawer-overlay" @click.self="commentAd = null">
        <div class="hb-drawer">
          <div class="hb-drawer-head">
            <b>{{ commentAd.title }}</b>
            <button type="button" @click="commentAd = null"><i class="fa-solid fa-xmark"></i></button>
          </div>
          <div class="hb-drawer-body">
            <p v-if="!comments.length" class="hb-empty-state">{{ t('Bado hakuna maoni.', 'No comments yet.') }}</p>
            <div v-for="c in comments" :key="c.id" class="hb-comment">
              <b>{{ c.author_name || c.author || 'Mteja' }}</b>
              <p>{{ c.comment_text || c.text }}</p>
            </div>
          </div>
          <form class="hb-drawer-form" @submit.prevent="submitComment">
            <input v-model="commentText" :placeholder="t('Andika maoni...', 'Write a comment...')" maxlength="500" />
            <button type="submit" :disabled="!commentText.trim() || commentBusy"><i class="fa-solid fa-paper-plane"></i></button>
          </form>
        </div>
      </div>

      <!-- Toast -->
      <div v-if="toast" class="hb-app-toast">{{ toast }}</div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { apiGet, apiPost, hotspotPost } from '../../api/client'
import { useHotspotStore } from '../../stores/hotspot'
import { useThemeStore } from '../../stores/theme'
import { useHotspotI18n } from '../../utils/hotspotI18n'
import ThemeToggle from '../../components/ThemeToggle.vue'
import AppInstallCard from '../../components/AppInstallCard.vue'

const { t } = useHotspotI18n()
const route = useRoute()
const router = useRouter()
const store = useHotspotStore()
const themeStore = useThemeStore()

const CACHE_KEYS = {
  feed: 'hb_app_cache_feed',
  bundles: 'hb_app_cache_bundles',
  rewards: 'hb_app_cache_rewards',
  device: 'hb_app_device_token'
}

const tab = ref(['home', 'bundles', 'rewards', 'account'].includes(route.query?.tab) ? route.query.tab : 'home')
const navItems = computed(() => [
  { key: 'home', icon: 'fa-house', label: t('Nyumbani', 'Home') },
  { key: 'bundles', icon: 'fa-store', label: t('Vifurushi', 'Bundles') },
  { key: 'rewards', icon: 'fa-gift', label: t('Zawadi', 'Rewards') },
  { key: 'account', icon: 'fa-user', label: t('Akaunti', 'Account') }
])

const feed = ref([])
const packages = ref([])
const offers = ref([])
const rewards = ref({ pending_mb: 0, total_mb: 0, redeemed_mb: 0, credits: [] })
const loadingFeed = ref(false)
const loadingBundles = ref(false)
const offline = ref(false)
const checkingWifi = ref(false)
const claimingId = ref(null)
const claimedIds = ref(new Set())
const redeemBusy = ref(false)
const toast = ref('')
const isStandalone = ref(false)
let toastTimer = null

// Account form
const authMode = ref('login')
const authName = ref('')
const authPhone = ref('')
const authPassword = ref('')
const authBusy = ref(false)
const authMsg = ref('')
const authError = ref(false)

// Comments drawer
const commentAd = ref(null)
const comments = ref([])
const commentText = ref('')
const commentBusy = ref(false)

function showToast(message) {
  toast.value = message
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.value = '' }, 4000)
}

function mediaUrl(url) {
  const clean = String(url || '').trim()
  if (!clean) return ''
  if (/^https?:\/\//i.test(clean) || clean.startsWith('/')) return clean
  return `/uploads/${clean.replace(/^\/+/, '')}`
}

function formatDate(value) {
  try { return new Date(value).toLocaleDateString() } catch (_) { return '' }
}

function readCache(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : fallback
  } catch (_) { return fallback }
}

function writeCache(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch (_) {}
}

function ensureDeviceToken() {
  try {
    let token = localStorage.getItem(CACHE_KEYS.device)
    if (!token || !/^[a-zA-Z0-9_-]{8,64}$/.test(token)) {
      token = (crypto.randomUUID ? crypto.randomUUID() : `dev-${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/-/g, '').slice(0, 40)
      localStorage.setItem(CACHE_KEYS.device, token)
    }
    return token
  } catch (_) {
    return `dev-${Date.now()}-${Math.random().toString(36).slice(2)}`
  }
}

async function loadFeed() {
  loadingFeed.value = true
  try {
    const data = await apiGet('/app/feed')
    feed.value = data.ads || []
    writeCache(CACHE_KEYS.feed, feed.value)
    offline.value = false
  } catch (_) {
    const cached = readCache(CACHE_KEYS.feed, [])
    if (cached.length) {
      feed.value = cached
      offline.value = true
    }
  } finally {
    loadingFeed.value = false
  }
}

async function loadBundles() {
  loadingBundles.value = true
  try {
    const data = await apiGet('/app/packages')
    packages.value = data.packages || []
    offers.value = data.offers || []
    writeCache(CACHE_KEYS.bundles, { packages: packages.value, offers: offers.value })
    offline.value = false
  } catch (_) {
    const cached = readCache(CACHE_KEYS.bundles, { packages: [], offers: [] })
    packages.value = cached.packages || []
    offers.value = cached.offers || []
    if (packages.value.length || offers.value.length) offline.value = true
  } finally {
    loadingBundles.value = false
  }
}

async function loadRewards() {
  try {
    const data = await apiGet(`/app/rewards?device_token=${encodeURIComponent(ensureDeviceToken())}`)
    rewards.value = {
      pending_mb: data.pending_mb || 0,
      total_mb: data.total_mb || 0,
      redeemed_mb: data.redeemed_mb || 0,
      credits: data.credits || []
    }
    writeCache(CACHE_KEYS.rewards, rewards.value)
    offline.value = false
  } catch (_) {
    const cached = readCache(CACHE_KEYS.rewards, null)
    if (cached) rewards.value = cached
  }
}

async function loadAll() {
  await Promise.all([loadFeed(), loadBundles(), loadRewards()])
}

async function checkWifi() {
  checkingWifi.value = true
  try {
    await store.retrySession(route.query)
    await loadAll()
    if (store.onWifi) showToast(t('Umeungana na HotBando WiFi!', 'Connected to HotBando WiFi!'))
    else showToast(t('Bado hauko kwenye HotBando WiFi.', 'Not on HotBando WiFi yet.'))
  } finally {
    checkingWifi.value = false
  }
}

async function claimReward(ad) {
  if (!ad?.id || claimingId.value === ad.id) return
  claimingId.value = ad.id
  try {
    const data = await apiPost(`/app/feed/${ad.id}/click`, { device_token: ensureDeviceToken() })
    claimedIds.value = new Set([...claimedIds.value, ad.id])
    await loadRewards()
    showToast(data.message || `+${data.credited_mb} MB`)
  } catch (err) {
    showToast(err.response?.data?.message || t('Imeshindikana kuhifadhi zawadi.', 'Could not save reward.'))
  } finally {
    claimingId.value = null
  }
}

async function redeemCredits() {
  redeemBusy.value = true
  try {
    const data = await apiPost('/app/rewards/redeem', {})
    showToast(data.message || t('Zawadi zimebadilishwa!', 'Rewards converted!'))
    await Promise.all([loadRewards(), store.retrySession(route.query)])
  } catch (err) {
    showToast(err.response?.data?.message || t('Imeshindikana kubadilisha zawadi.', 'Could not convert rewards.'))
  } finally {
    redeemBusy.value = false
  }
}

async function toggleLike(ad) {
  if (!store.isLoggedIn) {
    tab.value = 'account'
    authMode.value = 'login'
    showToast(t('Ingia kwanza kupenda ofa.', 'Sign in to like offers.'))
    return
  }
  try {
    const data = await apiPost(`/app/feed/${ad.id}/like`, {})
    ad.liked_by_me = data.liked
    ad.likes_count = data.likes_count
  } catch (err) {
    showToast(err.response?.data?.message || t('Imeshindikana.', 'Failed.'))
  }
}

async function openComments(ad) {
  commentAd.value = ad
  comments.value = ad.recent_comments || []
  try {
    const data = await apiGet(`/app/feed/${ad.id}/comments`)
    comments.value = data.comments || []
  } catch (_) {}
}

async function submitComment() {
  if (!store.isLoggedIn) {
    tab.value = 'account'
    authMode.value = 'login'
    showToast(t('Ingia kwanza kuandika maoni.', 'Sign in to comment.'))
    return
  }
  const text = commentText.value.trim()
  if (!text || !commentAd.value) return
  commentBusy.value = true
  try {
    const data = await apiPost(`/app/feed/${commentAd.value.id}/comments`, { comment_text: text })
    comments.value.unshift(data.comment)
    commentAd.value.comments_count = Number(commentAd.value.comments_count || 0) + 1
    commentText.value = ''
  } catch (err) {
    showToast(err.response?.data?.message || t('Imeshindikana kutuma maoni.', 'Could not post comment.'))
  } finally {
    commentBusy.value = false
  }
}

async function shareAd(ad) {
  const url = window.location.origin + '/app'
  try {
    if (navigator.share) await navigator.share({ title: ad.title, text: `${ad.title} — HotBando`, url })
    else if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url)
      showToast(t('Link imenakiliwa!', 'Link copied!'))
    }
  } catch (_) {}
}

function openTarget(target) {
  const clean = String(target || '').trim()
  if (/^https?:\/\//i.test(clean)) window.open(clean, '_blank', 'noopener,noreferrer')
}

async function submitAuth() {
  authBusy.value = true
  authMsg.value = ''
  authError.value = false
  try {
    const payload = {
      phone_number: authPhone.value.trim(),
      password: authPassword.value
    }
    if (authMode.value === 'signup') {
      payload.name = authName.value.trim()
      payload.password_confirm = authPassword.value
    }
    const data = await hotspotPost(authMode.value === 'signup' ? '/register' : '/login', payload)
    await store.retrySession(route.query)
    authPassword.value = ''
    showToast(data?.message || t('Umefanikiwa!', 'Success!'))
    await loadAll()
  } catch (err) {
    authError.value = true
    authMsg.value = err.response?.data?.error || err.response?.data?.message || t('Imeshindikana. Jaribu tena.', 'Failed. Please try again.')
  } finally {
    authBusy.value = false
  }
}

async function logout() {
  try { await hotspotPost('/logout').catch(() => {}) } catch (_) {}
  await store.logout()
  tab.value = 'home'
  await loadAll()
}

// Full app on verified HotBando WiFi: seamless handoff into the full Dashboard
// (social feed + bundles + balance + data/time usage + purchasing).
watch(() => store.onWifi && store.isLoggedIn, (fullMode) => {
  if (fullMode && !offline.value && route.name === 'app-normal') {
    const { tab: _tab, ...query } = route.query
    router.replace({ path: '/hotspot/dashboard', query })
  }
})

watch(() => route.query?.tab, (val) => {
  if (['home', 'bundles', 'rewards', 'account'].includes(val)) tab.value = val
})

onMounted(async () => {
  themeStore.init()
  isStandalone.value = window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true
  ensureDeviceToken()
  await store.init(route.query)
  await loadAll()
  if (store.onWifi && store.isLoggedIn && !offline.value) {
    const { tab: _tab, ...query } = route.query
    router.replace({ path: '/hotspot/dashboard', query })
  }
})

onUnmounted(() => {
  if (toastTimer) clearTimeout(toastTimer)
})
</script>

<style scoped>
.hb-app-page { min-height: 100vh; background: var(--hb-canvas, #0a0a0f); color: var(--hb-text, #fff); }
.hb-app-shell { max-width: 520px; min-height: 100vh; margin: 0 auto; display: flex; flex-direction: column; background: var(--hb-canvas, #0a0a0f); }
.hb-app-header {
  position: sticky; top: 0; z-index: 30; display: flex; align-items: center; justify-content: space-between;
  padding: 12px 16px; background: var(--hb-header, #111118); border-bottom: 1px solid var(--hb-border, #242436);
}
.hb-app-brand { display: flex; align-items: center; gap: 10px; }
.hb-app-logo { width: 36px; height: 36px; border-radius: 10px; }
.hb-app-name { display: block; font-size: 16px; font-weight: 900; letter-spacing: -0.02em; }
.hb-app-mode { display: inline-flex; align-items: center; gap: 5px; margin-top: 2px; font-size: 10px; font-weight: 700; color: var(--hb-brand, #FF7A30); }
.hb-app-mode.is-full { color: var(--hb-success, #4ADE80); }
.hb-app-header-actions { display: flex; align-items: center; gap: 8px; }
.hb-app-icon-btn {
  width: 34px; height: 34px; border-radius: 10px; border: 1px solid var(--hb-border, #242436);
  background: var(--hb-surface-subtle, #1E1E2A); color: var(--hb-brand, #FF7A30); cursor: pointer;
}
.hb-app-banner {
  display: flex; align-items: center; gap: 8px; padding: 9px 14px; font-size: 11px; line-height: 1.4;
  background: var(--hb-brand-soft, rgba(255, 122, 48, 0.12)); color: var(--hb-text, #fff);
  border-bottom: 1px solid var(--hb-brand-border, rgba(255, 122, 48, 0.3));
}
.hb-app-banner.is-warning { background: var(--hb-warning-bg, rgba(250, 204, 21, 0.14)); }
.hb-app-banner span { flex: 1; }
.hb-app-banner button { border: 0; background: transparent; color: var(--hb-brand, #FF7A30); font-size: 11px; font-weight: 800; cursor: pointer; white-space: nowrap; }
.hb-credits-bar {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
  padding: 10px 14px; font-size: 11px; font-weight: 700;
  background: var(--hb-success-bg, rgba(74, 222, 128, 0.12)); color: var(--hb-success, #4ADE80);
  border-bottom: 1px solid var(--hb-border, #242436);
}
.hb-credits-bar button { padding: 6px 10px; border-radius: 8px; border: 0; background: var(--hb-success, #4ADE80); color: #062810; font-size: 11px; font-weight: 800; cursor: pointer; }
.hb-app-main { flex: 1; padding: 14px 14px 86px; }
.hb-feed-intro { margin-bottom: 14px; }
.hb-feed-intro h1 { margin: 0 0 4px; font-size: 20px; font-weight: 900; }
.hb-feed-intro p { margin: 0; font-size: 12px; line-height: 1.5; color: var(--hb-text-secondary, #A8ACB8); }
.hb-feed-list { display: flex; flex-direction: column; gap: 14px; }
.hb-feed-card { border-radius: 18px; overflow: hidden; background: var(--hb-surface, #111118); border: 1px solid var(--hb-border, #242436); box-shadow: var(--hb-shadow-sm); }
.hb-feed-media { position: relative; height: 300px; background: #000; overflow: hidden; }
.hb-feed-media video, .hb-feed-media img { width: 100%; height: 100%; object-fit: cover; display: block; }
.hb-feed-media-empty { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; font-size: 52px; color: var(--hb-brand, #FF7A30); background: linear-gradient(145deg, #2a1208, #0a0a0f); }
.hb-feed-reward { position: absolute; top: 12px; left: 12px; padding: 5px 10px; border-radius: 999px; background: var(--hb-brand, #FF7A30); color: #fff; font-size: 11px; font-weight: 900; }
.hb-feed-golden { position: absolute; top: 12px; right: 12px; padding: 5px 10px; border-radius: 999px; background: #f59e0b; color: #1c1002; font-size: 10px; font-weight: 900; }
.hb-feed-body { padding: 14px; }
.hb-feed-sponsor { display: flex; align-items: center; gap: 9px; margin-bottom: 10px; }
.hb-feed-sponsor p { margin: 0; }
.hb-feed-avatar { width: 34px; height: 34px; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: var(--hb-brand-soft, rgba(255, 122, 48, 0.12)); color: var(--hb-brand, #FF7A30); }
.hb-feed-cat { font-size: 10px; font-weight: 800; padding: 4px 8px; border-radius: 999px; background: var(--hb-surface-subtle, #1E1E2A); color: var(--hb-text-secondary, #A8ACB8); }
.hb-feed-title { margin: 0 0 5px; font-size: 15px; font-weight: 800; }
.hb-feed-desc { margin: 0 0 10px; font-size: 12px; line-height: 1.55; color: var(--hb-text-secondary, #A8ACB8); }
.hb-feed-actions { display: flex; align-items: center; gap: 14px; margin-bottom: 12px; }
.hb-feed-actions button { border: 0; background: transparent; color: var(--hb-text-secondary, #A8ACB8); font-size: 12px; font-weight: 700; cursor: pointer; padding: 4px 0; display: inline-flex; align-items: center; gap: 6px; }
.hb-feed-actions button.is-active { color: #f43f5e; }
.hb-feed-actions .hb-feed-visit { margin-left: auto; color: var(--hb-brand, #FF7A30); }
.hb-feed-claim {
  width: 100%; padding: 12px; border: 0; border-radius: 12px; cursor: pointer;
  background: linear-gradient(135deg, var(--hb-brand, #FF7A30), var(--hb-brand-deep, #C9521B));
  color: var(--hb-on-brand, #fff); font-size: 13px; font-weight: 900; display: flex; align-items: center; justify-content: center; gap: 8px;
}
.hb-feed-claim:disabled { opacity: 0.65; cursor: default; }
.hb-section-title { margin: 20px 0 10px; font-size: 14px; font-weight: 900; }
.hb-bundle-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.hb-bundle-card { display: flex; flex-direction: column; gap: 5px; padding: 14px; border-radius: 14px; background: var(--hb-surface, #111118); border: 1px solid var(--hb-border, #242436); }
.hb-bundle-price { font-size: 18px; font-weight: 900; color: var(--hb-brand, #FF7A30); }
.hb-bundle-name { font-size: 13px; font-weight: 800; }
.hb-bundle-desc { font-size: 11px; color: var(--hb-text-secondary, #A8ACB8); }
.hb-bundle-meta { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 4px; font-size: 10px; color: var(--hb-text-muted, #7C8190); }
.hb-offer-list { display: flex; flex-direction: column; gap: 9px; }
.hb-offer-card { display: flex; align-items: center; gap: 10px; padding: 12px; border-radius: 14px; background: var(--hb-surface, #111118); border: 1px solid var(--hb-border, #242436); }
.hb-offer-text { flex: 1; min-width: 0; }
.hb-offer-text p { margin: 0 0 3px; font-size: 12px; }
.hb-offer-sub { color: var(--hb-brand, #FF7A30); font-size: 10px; font-weight: 700; }
.hb-offer-desc { color: var(--hb-text-secondary, #A8ACB8); font-size: 11px; }
.hb-offer-card button { border: 0; border-radius: 10px; padding: 9px 11px; background: var(--hb-brand, #FF7A30); color: #fff; font-size: 11px; font-weight: 900; cursor: pointer; white-space: nowrap; }
.hb-offer-card button:disabled { opacity: 0.6; }
.hb-connect-cta { margin-top: 18px; padding: 14px; border-radius: 14px; border: 1px dashed var(--hb-brand-border, rgba(255, 122, 48, 0.4)); text-align: center; font-size: 12px; color: var(--hb-text-secondary, #A8ACB8); }
.hb-connect-cta button { margin-top: 8px; border: 0; background: var(--hb-brand, #FF7A30); color: #fff; padding: 8px 16px; border-radius: 10px; font-weight: 800; font-size: 11px; cursor: pointer; }
.hb-reward-hero { padding: 20px; border-radius: 18px; text-align: center; background: var(--hb-surface, #111118); border: 1px solid var(--hb-brand-border, rgba(255, 122, 48, 0.3)); }
.hb-reward-label { font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.08em; color: var(--hb-text-secondary, #A8ACB8); }
.hb-reward-amount { font-size: 44px; font-weight: 900; color: var(--hb-brand, #FF7A30); margin: 4px 0 10px; }
.hb-reward-amount small { font-size: 16px; }
.hb-reward-redeem { width: 100%; padding: 12px; border: 0; border-radius: 12px; background: var(--hb-brand, #FF7A30); color: #fff; font-size: 13px; font-weight: 900; cursor: pointer; }
.hb-reward-hint { margin: 0; font-size: 11px; color: var(--hb-text-secondary, #A8ACB8); }
.hb-reward-stats { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--hb-border, #242436); }
.hb-reward-stats b { display: block; font-size: 15px; }
.hb-reward-stats span { font-size: 10px; color: var(--hb-text-muted, #7C8190); }
.hb-credit-list { display: flex; flex-direction: column; gap: 6px; }
.hb-credit-row { display: flex; align-items: center; justify-content: space-between; padding: 10px 12px; border-radius: 12px; background: var(--hb-surface, #111118); border: 1px solid var(--hb-border, #242436); font-size: 12px; }
.hb-credit-row b { color: var(--hb-success, #4ADE80); margin-right: 8px; }
.hb-credit-row span { font-size: 10px; color: var(--hb-text-muted, #7C8190); }
.hb-account-card, .hb-auth-card, .hb-wifi-guide { padding: 16px; border-radius: 16px; background: var(--hb-surface, #111118); border: 1px solid var(--hb-border, #242436); }
.hb-account-card { display: flex; align-items: center; gap: 12px; }
.hb-account-avatar { width: 42px; height: 42px; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: var(--hb-brand-soft, rgba(255, 122, 48, 0.12)); color: var(--hb-brand, #FF7A30); }
.hb-account-logout { border: 1px solid var(--hb-border, #242436); background: var(--hb-surface-subtle, #1E1E2A); color: var(--hb-danger, #F87171); border-radius: 10px; padding: 7px 12px; font-size: 11px; font-weight: 800; cursor: pointer; }
.hb-auth-tabs { display: flex; gap: 6px; margin-bottom: 14px; }
.hb-auth-tabs button { flex: 1; padding: 9px; border-radius: 10px; border: 1px solid var(--hb-border, #242436); background: var(--hb-surface-subtle, #1E1E2A); color: var(--hb-text-secondary, #A8ACB8); font-weight: 800; font-size: 12px; cursor: pointer; }
.hb-auth-tabs button.active { background: var(--hb-brand, #FF7A30); border-color: var(--hb-brand, #FF7A30); color: #fff; }
.hb-auth-form { display: flex; flex-direction: column; gap: 9px; }
.hb-auth-form input, .hb-drawer-form input { width: 100%; padding: 11px 12px; border-radius: 10px; border: 1px solid var(--hb-border, #242436); background: var(--hb-input, #1A1A24); color: var(--hb-text, #fff); font-size: 13px; outline: none; }
.hb-auth-form button { padding: 12px; border: 0; border-radius: 10px; background: var(--hb-brand, #FF7A30); color: #fff; font-size: 13px; font-weight: 900; cursor: pointer; }
.hb-auth-msg { margin: 2px 0 0; font-size: 11px; color: var(--hb-success, #4ADE80); }
.hb-auth-msg.is-error { color: var(--hb-danger, #F87171); }
.hb-auth-note { margin: 12px 0 0; font-size: 11px; color: var(--hb-text-muted, #7C8190); }
.hb-wifi-guide p { margin: 0 0 8px; font-size: 12px; }
.hb-ssid { padding: 10px 12px; margin-bottom: 7px; border-radius: 10px; font-weight: 800; font-size: 13px; text-align: center; background: var(--hb-brand-soft, rgba(255, 122, 48, 0.12)); border: 1px solid var(--hb-brand-border, rgba(255, 122, 48, 0.3)); color: var(--hb-brand, #FF7A30); }
.hb-wifi-guide button { width: 100%; margin-top: 8px; padding: 11px; border: 0; border-radius: 10px; background: var(--hb-brand, #FF7A30); color: #fff; font-size: 12px; font-weight: 900; cursor: pointer; }
.hb-app-nav {
  position: fixed; bottom: 0; left: 50%; transform: translateX(-50%); width: 100%; max-width: 520px; z-index: 30;
  display: grid; grid-template-columns: repeat(4, 1fr); padding: 6px 4px calc(6px + env(safe-area-inset-bottom));
  background: var(--hb-header, #111118); border-top: 1px solid var(--hb-border, #242436);
}
.hb-app-nav-item { position: relative; display: flex; flex-direction: column; align-items: center; gap: 3px; padding: 7px 2px; border: 0; background: transparent; color: var(--hb-text-muted, #7C8190); font-size: 10px; font-weight: 700; cursor: pointer; }
.hb-app-nav-item.active { color: var(--hb-brand, #FF7A30); }
.hb-nav-dot { position: absolute; top: 5px; right: 24%; width: 7px; height: 7px; border-radius: 50%; background: var(--hb-success, #4ADE80); }
.hb-empty-state { padding: 24px 12px; text-align: center; font-size: 12px; color: var(--hb-text-muted, #7C8190); }
.hb-empty-state i { display: block; font-size: 24px; margin-bottom: 8px; color: var(--hb-brand, #FF7A30); }
.hb-skeleton-list { display: flex; flex-direction: column; gap: 12px; }
.hb-skeleton { height: 160px; border-radius: 16px; background: var(--hb-surface, #111118); animation: pulse 1.2s infinite alternate; }
@keyframes pulse { from { opacity: 0.5; } to { opacity: 1; } }
.hb-drawer-overlay { position: fixed; inset: 0; z-index: 60; background: rgba(0, 0, 0, 0.65); display: flex; align-items: flex-end; justify-content: center; }
.hb-drawer { width: 100%; max-width: 520px; max-height: 75vh; display: flex; flex-direction: column; border-radius: 20px 20px 0 0; background: var(--hb-surface, #111118); border-top: 1px solid var(--hb-border, #242436); }
.hb-drawer-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 14px 16px; border-bottom: 1px solid var(--hb-border, #242436); font-size: 13px; }
.hb-drawer-head button { border: 0; background: transparent; color: var(--hb-text-secondary, #A8ACB8); font-size: 16px; cursor: pointer; }
.hb-drawer-body { flex: 1; overflow-y: auto; padding: 12px 16px; }
.hb-comment { margin-bottom: 10px; font-size: 12px; }
.hb-comment b { color: var(--hb-brand, #FF7A30); }
.hb-comment p { margin: 2px 0 0; color: var(--hb-text-secondary, #A8ACB8); }
.hb-drawer-form { display: flex; gap: 8px; padding: 12px 16px calc(12px + env(safe-area-inset-bottom)); border-top: 1px solid var(--hb-border, #242436); }
.hb-drawer-form button { width: 42px; border: 0; border-radius: 10px; background: var(--hb-brand, #FF7A30); color: #fff; cursor: pointer; }
.hb-app-toast { position: fixed; top: 72px; left: 50%; transform: translateX(-50%); z-index: 80; max-width: 90vw; padding: 10px 16px; border-radius: 999px; background: var(--hb-surface-raised, #16161F); border: 1px solid var(--hb-brand-border, rgba(255, 122, 48, 0.35)); color: var(--hb-text, #fff); font-size: 12px; font-weight: 700; text-align: center; box-shadow: var(--hb-shadow-pop); }
</style>
