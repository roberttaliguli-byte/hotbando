<template>
  <!-- Non-WiFi / portal identity unavailable gate -->
  <div v-if="!store.onWifi" class="min-h-screen bg-[#0a0a0f] flex items-center justify-center p-5">
    <div class="w-full max-w-[430px] bg-[#111118] border border-[#1e1e2a] rounded-3xl p-7 text-center shadow-2xl">
      <img src="/logo.png" alt="HotBando" class="h-14 w-14 rounded-2xl mx-auto mb-5" />
      <div
        class="w-16 h-16 rounded-2xl flex items-center justify-center mx-auto mb-5"
        :style="store.identityStatus === 'unavailable' ? 'background:rgba(245,158,11,0.12)' : 'background:rgba(255,122,48,0.12)'"
      >
        <i
          :class="store.identityStatus === 'unavailable' ? 'fa-solid fa-rotate text-2xl text-amber-400' : 'fa-solid fa-wifi text-2xl text-[#FF7A30]'"
        ></i>
      </div>
      <h1 class="text-xl font-extrabold text-white mb-2">
        {{ store.identityStatus === 'unavailable' ? 'Inathibitisha muunganisho wa Wi-Fi' : 'Unganisha kwenye HotBando WiFi' }}
      </h1>
      <p class="text-sm text-[#9ca3af] mb-6 leading-relaxed">
        <template v-if="store.identityStatus === 'unavailable'">
          Router bado haijathibitisha kifaa chako. Hakikisha umeunganishwa moja kwa moja kwenye WiFi ya HotBando bila VPN kisha jaribu tena.
        </template>
        <template v-else>
          Ukurasa huu unafanya kazi ukiwa umeunganishwa kwenye HotBando WiFi pekee. Chagua mtandao wa <b>HotBando-Free-WiFi</b> kwenye simu au kompyuta yako.
        </template>
      </p>

      <div class="space-y-3">
        <button
          type="button"
          class="w-full py-3.5 rounded-2xl font-bold text-sm text-white bg-[#FF7A30] hover:bg-[#ea6a24] transition"
          :disabled="retryingWifi"
          @click="retryWifiCheck"
        >
          <i class="fa-solid fa-arrows-rotate mr-2" :class="{ 'fa-spin': retryingWifi }"></i>
          {{ retryingWifi ? 'Inakagua...' : 'Jaribu tena sasa' }}
        </button>

        <a
          v-if="store.portalRedirectHint?.url"
          :href="store.portalRedirectHint.url"
          class="block w-full py-3 rounded-2xl font-semibold text-sm text-[#f0f0f5] bg-[#1a1a24] border border-[#2a2a36]"
        >
          Fungua ukurasa wa router
        </a>

        <div class="pt-3 flex items-center justify-center gap-4 text-xs text-[#9ca3af]">
          <router-link :to="{ path: '/hotspot/login', query: route.query }" class="underline text-white font-semibold">Ingia</router-link>
          <span>•</span>
          <router-link :to="{ path: '/hotspot/signup', query: route.query }" class="underline text-[#FF7A30] font-semibold">Jisajili</router-link>
        </div>
      </div>
    </div>
  </div>

  <!-- Captive portal landing (matches UI_UX-DESIGN/index.html + Voutcher quick flow) -->
  <div v-else class="hb-landing-wrap">
    <div class="hb-app">
      <main class="hb-main">
        <div class="hb-top">
          <div class="hb-logo">
            <img src="/logo.png" alt="HotBando" />
            <span>HotBando</span>
          </div>
          <div class="hb-online">
            <i class="fa-solid fa-circle"></i>
            <span>{{ store.ssidshow || 'WiFi iko hewani' }}</span>
          </div>
        </div>

        <section class="hb-hero">
          <h1>Gusa kifurushi.<br><span class="accent">Ungwe sasa.</span></h1>
          <p>Chagua bei yako, weka namba ya malipo, au tumia vocha kuungwa mtandaoni haraka.</p>
        </section>

        <div class="hb-label">
          <span>Chagua kifurushi</span>
          <span class="sub">bonyeza moja tu</span>
        </div>

        <div v-if="packagesLoading" class="hb-packages">
          <div v-for="n in 3" :key="n" class="hb-pkg hb-pkg-skeleton">
            <div class="h-6 w-14 bg-white/10 rounded mb-2"></div>
            <div class="h-3 w-10 bg-white/10 rounded"></div>
          </div>
        </div>

        <div v-else-if="featuredPackages.length" class="hb-packages">
          <button
            v-for="(pkg, idx) in featuredPackages"
            :key="pkg.id"
            type="button"
            class="hb-pkg"
            :class="{ popular: isPopularPackage(pkg, idx) }"
            @click="choosePackage(pkg)"
          >
            <span v-if="isPopularPackage(pkg, idx)" class="tag">Inapendwa</span>
            <div class="amount">{{ formatPrice(pkg.price) }}</div>
            <div class="tzs">TZS</div>
            <div class="dur">{{ pkg.name }}</div>
            <div class="tap">CHAGUA</div>
          </button>
        </div>

        <div v-else class="hb-empty-pkg">
          Vifurushi vitapakia muda mfupi. Tumia Voutcher au Ingia kuendelea.
        </div>

        <button type="button" class="hb-ads-row" @click="chooseAds">
          <div class="hb-ads-icon"><i class="fa-solid fa-circle-play"></i></div>
          <div class="text-left min-w-0 flex-1">
            <h3>Pata MB bure</h3>
            <p>Tazama ads fupi, pata internet bila kulipa.</p>
          </div>
          <div class="hb-ads-badge">BURE</div>
        </button>

        <!-- Small quick Voutcher button requested by client -->
        <div class="hb-quick-tools">
          <button type="button" class="hb-voutcher-btn" data-testid="quick-voutcher-btn" @click="openVoucherFlow">
            <i class="fa-solid fa-ticket"></i>
            <span>Voutcher</span>
          </button>
          <p class="hb-hint">
            <i class="fa-solid fa-hand-pointer"></i>
            <span>Gusa kifurushi, Voutcher, au MB bure</span>
          </p>
        </div>
      </main>

      <div class="hb-bottom">
        <div class="hb-bottom-row">
          <span>Tayari una akaunti?</span>
          <button type="button" class="hb-link-btn" @click="openAuthModal('login')">Ingia</button>
          <button type="button" class="hb-link-btn brand" @click="openAuthModal('signup')">Jisajili</button>
        </div>
      </div>
    </div>

    <!-- Quick Package Checkout Phone Popup -->
    <div v-if="showPackageModal" class="hb-overlay" @click.self="closePackageModal">
      <div class="hb-modal">
        <div class="hb-modal-head">
          <div>
            <h2>Namba ya malipo</h2>
            <p>Tutakutumia ombi la malipo la ClickPesa kwenye simu yako.</p>
          </div>
          <button type="button" class="hb-close" aria-label="Funga" @click="closePackageModal">
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>

        <div class="hb-selected-pill">
          <i class="fa-solid fa-wifi"></i>
          <span>{{ selectedPackage?.name }} • TZS {{ formatPrice(selectedPackage?.price) }}</span>
        </div>

        <div class="hb-field">
          <label for="pkgPayPhone">Namba ya simu</label>
          <input
            id="pkgPayPhone"
            v-model="pkgPhone"
            class="hb-input"
            type="tel"
            inputmode="numeric"
            placeholder="07XXXXXXXX"
            maxlength="13"
            @input="resetPackageQuote"
            @keyup.enter="submitPackagePay"
          />
          <p class="hb-phone-hint">
            <i class="fa-solid fa-circle-check"></i>
            <span>Weka namba yako ya M-Pesa, Mixx/Tigo Pesa, Airtel Money, au HaloPesa.</span>
          </p>
        </div>

        <div v-if="pkgQuote" class="hb-summary">
          <div class="hb-sum-row"><span class="k">Kifurushi</span><span class="v">TZS {{ formatPrice(pkgQuote.amount) }}</span></div>
          <div class="hb-sum-row"><span class="k">Ada ya mtandao</span><span class="v">TZS {{ formatPrice(pkgQuote.fee) }}</span></div>
          <div class="hb-sum-row"><span class="k">Jumla</span><span class="v text-[#FF7A30]">TZS {{ formatPrice(pkgQuote.total) }}</span></div>
        </div>

        <button type="button" class="hb-submit" :disabled="pkgBusy" @click="submitPackagePay">
          <i v-if="pkgBusy" class="fa-solid fa-circle-notch fa-spin"></i>
          <span>{{ pkgBusy ? 'Inaendelea...' : (pkgQuote ? 'Tuma Push USSD sasa' : 'Endelea') }}</span>
          <i v-if="!pkgBusy" class="fa-solid fa-arrow-right"></i>
        </button>
        <div v-if="pkgMsg" class="hb-msg" :class="pkgErr ? 'err' : 'ok'">{{ pkgMsg }}</div>
      </div>
    </div>

    <!-- Quick Voutcher Flow Modal: Phone -> Voucher -> Spinner -> Real Router Result -->
    <div v-if="showVoucherModal" class="hb-overlay" @click.self="closeVoucherFlow">
      <div class="hb-modal">
        <div class="hb-modal-head">
          <div>
            <h2>
              {{
                voucherStep === 'phone' ? 'Namba yako ya simu' :
                voucherStep === 'code' ? 'Weka namba ya vocha' :
                voucherStep === 'connecting' ? 'Inaunganisha...' :
                (voucherResult?.routerConnected ? 'Umeunganishwa!' : 'Hali ya Vocha')
              }}
            </h2>
            <p v-if="voucherStep === 'phone'">Hatua 1 ya 2: Weka namba yako ya simu kuendelea.</p>
            <p v-else-if="voucherStep === 'code'">Hatua 2 ya 2: Weka msimbo wa vocha yako kupata mtandao.</p>
          </div>
          <button v-if="voucherStep !== 'connecting'" type="button" class="hb-close" aria-label="Funga" @click="closeVoucherFlow">
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>

        <!-- Step 1: Phone Number -->
        <div v-if="voucherStep === 'phone'">
          <div class="hb-field">
            <label for="voutcherPhoneInput">Namba ya simu</label>
            <input
              id="voutcherPhoneInput"
              v-model="voucherPhone"
              class="hb-input"
              type="tel"
              inputmode="numeric"
              placeholder="07XXXXXXXX"
              maxlength="13"
              @keyup.enter="submitVoucherPhone"
            />
            <p class="hb-phone-hint">
              <i class="fa-solid fa-circle-check"></i>
              <span>Rahisi na haraka. Muda wako utahifadhiwa kwenye namba hii.</span>
            </p>
          </div>
          <button type="button" class="hb-submit" @click="submitVoucherPhone">
            <span>Endelea</span>
            <i class="fa-solid fa-arrow-right"></i>
          </button>
          <div v-if="voucherErr" class="hb-msg err">{{ voucherErr }}</div>
        </div>

        <!-- Step 2: Voucher Code -->
        <div v-else-if="voucherStep === 'code'">
          <div class="hb-selected-pill">
            <i class="fa-solid fa-phone"></i>
            <span>{{ voucherPhone }}</span>
            <button type="button" class="ml-2 underline text-[11px] text-white/80" @click="voucherStep = 'phone'; voucherErr = ''">Badili</button>
          </div>

          <div class="hb-field">
            <label for="voutcherCodeInput">Namba ya Voutcher</label>
            <input
              id="voutcherCodeInput"
              v-model="voucherCode"
              class="hb-input uppercase tracking-wider font-mono"
              type="text"
              placeholder="HB-XXXX-XXXX-XXXX"
              @keyup.enter="submitVoucherCode"
            />
          </div>

          <button type="button" class="hb-submit" @click="submitVoucherCode">
            <span>Wasilisha Voutcher</span>
            <i class="fa-solid fa-wifi"></i>
          </button>
          <div v-if="voucherErr" class="hb-msg err">{{ voucherErr }}</div>
        </div>

        <!-- Step 3: Exact Spinner Requested by Client -->
        <div v-else-if="voucherStep === 'connecting'" class="py-8 text-center">
          <div class="w-14 h-14 border-4 border-[#FF7A30]/25 border-t-[#FF7A30] rounded-full animate-spin mx-auto mb-5"></div>
          <p class="text-base font-bold text-white leading-relaxed">tafadhari subili tukiwa tunakuunganisha</p>
          <p class="text-xs text-[#9ca3af] mt-2">Usifunge dirisha hili wakati router inathibitisha mtandao...</p>
        </div>

        <!-- Step 4: Verified Result -->
        <div v-else class="text-center">
          <div
            class="w-14 h-14 rounded-2xl flex items-center justify-center mx-auto mb-4 text-2xl"
            :style="voucherResult?.routerConnected ? 'background:rgba(34,197,94,0.14);color:#4ade80' : 'background:rgba(245,158,11,0.14);color:#facc15'"
          >
            <i :class="voucherResult?.routerConnected ? 'fa-solid fa-circle-check' : 'fa-solid fa-triangle-exclamation'"></i>
          </div>
          <p class="text-lg font-extrabold text-white mb-1">
            {{ voucherResult?.routerConnected ? 'WiFi + Internet tayari!' : 'Vocha imethibitishwa' }}
          </p>
          <p class="text-xs text-[#9ca3af] mb-4 leading-relaxed">{{ voucherResult?.message }}</p>

          <div class="hb-summary">
            <div class="hb-sum-row"><span class="k">Kifurushi</span><span class="v">{{ voucherResult?.package || '—' }}</span></div>
            <div class="hb-sum-row"><span class="k">Muda</span><span class="v">{{ voucherResult?.duration || '—' }}</span></div>
            <div class="hb-sum-row"><span class="k">Namba</span><span class="v">{{ voucherPhone }}</span></div>
          </div>

          <div class="grid grid-cols-2 gap-2.5 mt-4">
            <button type="button" class="hb-btn-outline" @click="closeVoucherFlow">Funga</button>
            <button type="button" class="hb-btn-fill" @click="openAuthAfterQuick">Fungua Platform</button>
          </div>
        </div>
      </div>
    </div>

    <!-- Ads Access Modal (Guides quick user to Login / Signup since Ads reward requires account) -->
    <div v-if="showAdsPromptModal" class="hb-overlay" @click.self="showAdsPromptModal = false">
      <div class="hb-modal">
        <div class="hb-modal-head">
          <div>
            <h2>Pata MB bure</h2>
            <p>Fungua akaunti yako au ingia kuona video za matangazo na kudai MB bure.</p>
          </div>
          <button type="button" class="hb-close" aria-label="Funga" @click="showAdsPromptModal = false">
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>
        <div class="hb-advice">
          <h3><i class="fa-solid fa-circle-play"></i> HotBando Platform</h3>
          <p>Ukiingia utapata uwezo wa kutazama ads, kuona salio halisi la MB na muda uliobaki, na kudhibiti WiFi yako.</p>
          <div class="hb-advice-actions">
            <button type="button" class="hb-btn-outline" @click="showAdsPromptModal = false; openAuthModal('login')">Ingia</button>
            <button type="button" class="hb-btn-fill" @click="showAdsPromptModal = false; openAuthModal('signup')">Jisajili bure</button>
          </div>
        </div>
      </div>
    </div>

    <!-- Real Login / Signup Modal -->
    <div v-if="showAuthModal" class="hb-overlay" @click.self="closeAuthModal">
      <div class="hb-modal">
        <div class="hb-modal-head">
          <div>
            <h2>{{ authMode === 'login' ? 'Ingia HotBando' : 'Jisajili HotBando' }}</h2>
            <p>{{ authMode === 'login' ? 'Ingia kwenye jukwaa la HotBando.' : 'Tengeneza akaunti mpya kuingia kwenye dashboard.' }}</p>
          </div>
          <button type="button" class="hb-close" aria-label="Funga" @click="closeAuthModal">
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>

        <form v-if="authMode === 'login'" @submit.prevent="submitLogin">
          <div class="hb-field">
            <label for="hbLoginPhone">Namba ya simu</label>
            <input id="hbLoginPhone" v-model="loginPhone" class="hb-input" type="tel" placeholder="07XXXXXXXX" required />
          </div>
          <div class="hb-field">
            <label for="hbLoginPass">Password</label>
            <input id="hbLoginPass" v-model="loginPassword" class="hb-input" type="password" placeholder="Weka password" required />
          </div>
          <button type="submit" class="hb-submit" :disabled="authBusy">
            <i v-if="authBusy" class="fa-solid fa-circle-notch fa-spin"></i>
            <span>{{ authBusy ? 'Inaingia...' : 'Ingia sasa' }}</span>
          </button>
          <div v-if="authMsg" class="hb-msg" :class="authErr ? 'err' : 'ok'">{{ authMsg }}</div>
          <p class="mt-3.5 text-center text-xs text-[#9ca3af]">
            Huna akaunti?
            <button type="button" class="hb-link-btn brand p-0 ml-1" @click="switchAuthMode('signup')">Jisajili</button>
          </p>
        </form>

        <form v-else @submit.prevent="submitSignup">
          <div class="hb-field">
            <label for="hbSignupName">Jina kamili</label>
            <input id="hbSignupName" v-model="signupName" class="hb-input" type="text" placeholder="Jina lako" minlength="3" required />
          </div>
          <div class="hb-field">
            <label for="hbSignupPhone">Namba ya simu</label>
            <input id="hbSignupPhone" v-model="signupPhone" class="hb-input" type="tel" placeholder="07XXXXXXXX" required />
          </div>
          <div class="hb-field">
            <label for="hbSignupPass">Password (herufi 6+)</label>
            <input id="hbSignupPass" v-model="signupPassword" class="hb-input" type="password" placeholder="Tengeneza password" minlength="6" required />
          </div>
          <div class="hb-field">
            <label for="hbSignupConfirm">Thibitisha Password</label>
            <input id="hbSignupConfirm" v-model="signupConfirm" class="hb-input" type="password" placeholder="Rudia password" minlength="6" required />
          </div>
          <button type="submit" class="hb-submit" :disabled="authBusy">
            <i v-if="authBusy" class="fa-solid fa-circle-notch fa-spin"></i>
            <span>{{ authBusy ? 'Inasajili...' : 'Jisajili sasa' }}</span>
          </button>
          <div v-if="authMsg" class="hb-msg" :class="authErr ? 'err' : 'ok'">{{ authMsg }}</div>
          <p class="mt-3.5 text-center text-xs text-[#9ca3af]">
            Una akaunti?
            <button type="button" class="hb-link-btn brand p-0 ml-1" @click="switchAuthMode('login')">Ingia</button>
          </p>
        </form>
      </div>
    </div>

    <!-- Real ClickPesa Payment Polling Modal -->
    <PesapalCheckoutModal
      :show="showCheckout"
      :checkoutUrl="checkoutUrl"
      :orderTrackingId="checkoutTracking"
      :amount="checkoutAmount"
      :providerFee="checkoutFee"
      :totalAmount="checkoutTotal"
      statusEndpointBase="/api/clickpesa/status"
      title="Kamilisha Malipo — HotBando WiFi"
      @completed="onCheckoutCompleted"
      @failed="onCheckoutFailed"
      @close="closeCheckout"
    />
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useHotspotStore } from '../../stores/hotspot'
import { apiPost, hotspotGet, hotspotPost } from '../../api/client'
import PesapalCheckoutModal from '../../components/PesapalCheckoutModal.vue'

const route = useRoute()
const router = useRouter()
const store = useHotspotStore()

const retryingWifi = ref(false)
const packages = ref([])
const packagesLoading = ref(true)

// Package checkout state
const showPackageModal = ref(false)
const selectedPackage = ref(null)
const pkgPhone = ref('')
const pkgQuote = ref(null)
const pkgBusy = ref(false)
const pkgMsg = ref('')
const pkgErr = ref(false)

// ClickPesa modal state
const showCheckout = ref(false)
const checkoutUrl = ref('')
const checkoutTracking = ref('')
const checkoutAmount = ref(0)
const checkoutFee = ref(0)
const checkoutTotal = ref(0)

// Voutcher quick flow state
const showVoucherModal = ref(false)
const voucherStep = ref('phone')
const voucherPhone = ref('')
const voucherCode = ref('')
const voucherErr = ref('')
const voucherResult = ref(null)

// Ads prompt + Auth modal state
const showAdsPromptModal = ref(false)
const showAuthModal = ref(false)
const authMode = ref('login')
const authBusy = ref(false)
const authMsg = ref('')
const authErr = ref(false)
const loginPhone = ref('')
const loginPassword = ref('')
const signupName = ref('')
const signupPhone = ref('')
const signupPassword = ref('')
const signupConfirm = ref('')

const featuredPackages = computed(() => packages.value.slice(0, 3))

function normalizePhone(raw) {
  let digits = String(raw || '').trim().replace(/\D/g, '')
  if (digits.startsWith('255') && digits.length === 12) digits = '0' + digits.slice(3)
  else if (/^[67]\d{8}$/.test(digits)) digits = '0' + digits
  return digits
}

function isValidTzPhone(raw) {
  return /^0[67]\d{8}$/.test(normalizePhone(raw))
}

function formatPrice(val) {
  return Number(val || 0).toLocaleString()
}

function isPopularPackage(pkg, idx) {
  if (featuredPackages.value.length === 3) return idx === 1
  return Number(pkg?.duration_hours) === 24
}

async function retryWifiCheck() {
  retryingWifi.value = true
  try {
    await store.retrySession(route.query)
    if (store.isLoggedIn && store.onWifi) {
      router.replace('/hotspot/dashboard')
    }
  } finally {
    retryingWifi.value = false
  }
}

async function loadPackages() {
  packagesLoading.value = true
  try {
    const res = await hotspotGet('/packages')
    packages.value = Array.isArray(res?.packages) ? res.packages : []
  } catch {
    packages.value = []
  } finally {
    packagesLoading.value = false
  }
}

onMounted(async () => {
  await store.init(route.query)
  if (store.isLoggedIn && store.onWifi) {
    router.replace('/hotspot/dashboard')
    return
  }
  await loadPackages()
})

// Quick package purchase handlers
function choosePackage(pkg) {
  selectedPackage.value = pkg
  pkgQuote.value = null
  pkgMsg.value = ''
  pkgErr.value = false
  showPackageModal.value = true
}

function closePackageModal() {
  if (pkgBusy.value) return
  showPackageModal.value = false
}

function resetPackageQuote() {
  pkgQuote.value = null
  pkgMsg.value = ''
}

async function submitPackagePay() {
  if (pkgBusy.value || !selectedPackage.value) return
  const cleanPhone = normalizePhone(pkgPhone.value)
  if (!isValidTzPhone(cleanPhone)) {
    pkgMsg.value = 'Weka namba sahihi ya simu (mfano: 0712345678).'
    pkgErr.value = true
    return
  }
  pkgPhone.value = cleanPhone
  pkgBusy.value = true
  pkgMsg.value = ''
  pkgErr.value = false

  try {
    if (!pkgQuote.value) {
      const q = await apiPost('/clickpesa/preview', {
        purpose: 'package_purchase',
        package_id: selectedPackage.value.id,
        phoneNumber: cleanPhone
      })
      pkgQuote.value = {
        amount: Number(q.amount || selectedPackage.value.price),
        fee: Number(q.fee || 0),
        total: Number(q.total || q.amount || selectedPackage.value.price)
      }
      pkgMsg.value = 'Hakikisha kiasi kisha bonyeza "Tuma Push USSD sasa".'
      pkgErr.value = false
      pkgBusy.value = false
      return
    }

    const r = await apiPost('/clickpesa/pay', {
      purpose: 'package_purchase',
      package_id: selectedPackage.value.id,
      phoneNumber: cleanPhone,
      expectedTotal: pkgQuote.value.total
    })

    if (r?.success && r.orderReference) {
      checkoutTracking.value = r.orderReference
      checkoutAmount.value = Number(r.amount || pkgQuote.value.amount)
      checkoutFee.value = Number(r.providerFee ?? pkgQuote.value.fee)
      checkoutTotal.value = Number(r.customerTotal || pkgQuote.value.total)
      checkoutUrl.value = ''
      showPackageModal.value = false
      showCheckout.value = true
    } else {
      pkgMsg.value = r?.error || 'Imeshindikana kuanzisha malipo.'
      pkgErr.value = true
    }
  } catch (e) {
    pkgMsg.value = e.response?.data?.error || 'Tatizo la malipo. Jaribu tena.'
    pkgErr.value = true
  } finally {
    pkgBusy.value = false
  }
}

function onCheckoutCompleted() {
  showCheckout.value = false
}

function onCheckoutFailed() {
  showCheckout.value = false
}

function closeCheckout() {
  showCheckout.value = false
  checkoutTracking.value = ''
}

// Ads flow
function chooseAds() {
  if (store.isLoggedIn) {
    router.push('/hotspot/dashboard')
    return
  }
  showAdsPromptModal.value = true
}

// Voutcher quick flow
function openVoucherFlow() {
  voucherStep.value = 'phone'
  voucherCode.value = ''
  voucherErr.value = ''
  voucherResult.value = null
  showVoucherModal.value = true
}

function closeVoucherFlow() {
  if (voucherStep.value === 'connecting') return
  showVoucherModal.value = false
}

function submitVoucherPhone() {
  const cleanPhone = normalizePhone(voucherPhone.value)
  if (!isValidTzPhone(cleanPhone)) {
    voucherErr.value = 'Weka namba sahihi ya simu (mfano: 0712345678).'
    return
  }
  voucherPhone.value = cleanPhone
  voucherErr.value = ''
  voucherStep.value = 'code'
}

async function submitVoucherCode() {
  const cleanCode = String(voucherCode.value || '').trim().toUpperCase()
  if (!cleanCode) {
    voucherErr.value = 'Tafadhali weka namba ya vocha.'
    return
  }
  voucherErr.value = ''
  voucherStep.value = 'connecting'

  try {
    const r = await hotspotPost('/voucher/quick', {
      phone_number: voucherPhone.value,
      voucher_code: cleanCode
    }, { timeout: 20000 })

    const ok = r?.success === 'success' || r?.success === true
    if (!ok) {
      voucherErr.value = r?.message || 'Voucher sio sahihi au imekwisha muda wake.'
      voucherStep.value = 'code'
      return
    }
    voucherResult.value = r
    voucherStep.value = 'result'
  } catch (e) {
    voucherErr.value = e.response?.data?.message || e.response?.data?.error || 'Imeshindikana kuthibitisha vocha.'
    voucherStep.value = 'code'
  }
}

function openAuthAfterQuick() {
  showVoucherModal.value = false
  signupPhone.value = voucherPhone.value
  loginPhone.value = voucherPhone.value
  openAuthModal('signup')
}

// Real Auth Modals (Login / Signup -> /hotspot/dashboard)
function openAuthModal(mode) {
  authMode.value = mode
  authMsg.value = ''
  authErr.value = false
  if (mode === 'signup' && isValidTzPhone(pkgPhone.value) && !signupPhone.value) {
    signupPhone.value = normalizePhone(pkgPhone.value)
  }
  showAuthModal.value = true
}

function closeAuthModal() {
  if (authBusy.value) return
  showAuthModal.value = false
}

function switchAuthMode(mode) {
  authMode.value = mode
  authMsg.value = ''
  authErr.value = false
}

async function submitLogin() {
  if (authBusy.value) return
  authBusy.value = true
  authMsg.value = ''
  authErr.value = false
  try {
    const res = await hotspotPost('/login', {
      phone_number: normalizePhone(loginPhone.value) || loginPhone.value,
      password: loginPassword.value
    })
    if (res?.success) {
      await store.refreshUser()
      showAuthModal.value = false
      router.replace('/hotspot/dashboard')
      return
    }
    authMsg.value = res?.error || 'Namba ya simu au password si sahihi.'
    authErr.value = true
  } catch (e) {
    authMsg.value = e.response?.data?.error || 'Imeshindikana kuingia.'
    authErr.value = true
  } finally {
    authBusy.value = false
  }
}

async function submitSignup() {
  if (authBusy.value) return
  if (signupPassword.value !== signupConfirm.value) {
    authMsg.value = 'Password hazifanani.'
    authErr.value = true
    return
  }
  authBusy.value = true
  authMsg.value = ''
  authErr.value = false
  try {
    const res = await hotspotPost('/register', {
      name: signupName.value.trim(),
      phone_number: normalizePhone(signupPhone.value) || signupPhone.value,
      password: signupPassword.value,
      password_confirm: signupConfirm.value
    })
    if (res?.success) {
      await store.refreshUser()
      showAuthModal.value = false
      router.replace('/hotspot/dashboard')
      return
    }
    authMsg.value = res?.error || 'Imeshindikana kutengeneza akaunti.'
    authErr.value = true
  } catch (e) {
    authMsg.value = e.response?.data?.error || 'Imeshindikana kujisajili.'
    authErr.value = true
  } finally {
    authBusy.value = false
  }
}
</script>

<style scoped>
.hb-landing-wrap {
  min-height: 100dvh;
  background: #0a0a0f;
  color: #f0f0f5;
  font-family: 'Poppins', sans-serif;
}
.hb-app {
  max-width: 470px;
  margin: 0 auto;
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  background: #0a0a0f;
  border-left: 1px solid #1a1a24;
  border-right: 1px solid #1a1a24;
}
.hb-main {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 18px 16px 12px;
}
.hb-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 18px;
}
.hb-logo {
  display: flex;
  align-items: center;
  gap: 8px;
}
.hb-logo img {
  height: 36px;
  width: 36px;
  border-radius: 10px;
}
.hb-logo span {
  font-weight: 700;
  font-size: 18px;
  color: #fff;
}
.hb-online {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 10px;
  color: #86efac;
  background: rgba(34, 197, 94, 0.1);
  border: 1px solid rgba(34, 197, 94, 0.22);
  padding: 6px 10px;
  border-radius: 999px;
  font-weight: 600;
}
.hb-online i { font-size: 6px; }
.hb-hero { margin-bottom: 18px; }
.hb-hero h1 {
  font-size: 30px;
  line-height: 1.1;
  font-weight: 800;
  color: #fff;
}
.hb-hero h1 .accent { color: #FF7A30; }
.hb-hero p {
  font-size: 13px;
  color: #9ca3af;
  margin-top: 8px;
  line-height: 1.5;
}
.hb-label {
  font-size: 12px;
  color: #d1d5db;
  font-weight: 600;
  margin-bottom: 10px;
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.hb-label .sub { color: #6b7280; font-weight: 500; }
.hb-packages {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
  margin-bottom: 12px;
}
.hb-pkg {
  background: #111118;
  border: 1.5px solid #1e1e2a;
  border-radius: 18px;
  padding: 18px 6px 14px;
  text-align: center;
  cursor: pointer;
  transition: all 0.18s;
  position: relative;
  min-height: 112px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}
.hb-pkg:hover { transform: translateY(-2px); border-color: #3a3a48; }
.hb-pkg.popular {
  border-color: rgba(255, 122, 48, 0.45);
  background: linear-gradient(180deg, rgba(255, 122, 48, 0.14), rgba(255, 122, 48, 0.03));
  box-shadow: 0 10px 24px rgba(255, 122, 48, 0.14);
}
.hb-pkg .tag {
  position: absolute;
  top: -9px;
  left: 50%;
  transform: translateX(-50%);
  background: #FF7A30;
  color: #fff;
  font-size: 8px;
  font-weight: 700;
  padding: 4px 9px;
  border-radius: 999px;
  white-space: nowrap;
}
.hb-pkg .amount { font-size: 24px; font-weight: 800; color: #fff; line-height: 1; }
.hb-pkg .tzs { font-size: 10px; color: #9ca3af; margin-top: 5px; font-weight: 600; }
.hb-pkg .dur { font-size: 10px; color: #d1d5db; margin-top: 8px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
.hb-pkg .tap { margin-top: 10px; font-size: 9px; color: #FF7A30; font-weight: 700; letter-spacing: 0.2px; }
.hb-empty-pkg {
  background: #111118;
  border: 1px solid #1e1e2a;
  border-radius: 16px;
  padding: 16px;
  text-align: center;
  font-size: 12px;
  color: #9ca3af;
  margin-bottom: 12px;
}
.hb-ads-row {
  width: 100%;
  background: linear-gradient(135deg, rgba(139, 92, 246, 0.16), rgba(255, 122, 48, 0.08));
  border: 1.5px solid rgba(139, 92, 246, 0.26);
  border-radius: 18px;
  padding: 14px;
  display: flex;
  align-items: center;
  gap: 12px;
  cursor: pointer;
  margin-bottom: 12px;
  transition: all 0.18s;
}
.hb-ads-row:hover { border-color: rgba(139, 92, 246, 0.5); }
.hb-ads-icon {
  width: 46px;
  height: 46px;
  border-radius: 14px;
  background: rgba(139, 92, 246, 0.22);
  color: #c4b5fd;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 18px;
  flex-shrink: 0;
}
.hb-ads-row h3 { font-size: 15px; font-weight: 700; color: #fff; line-height: 1.2; }
.hb-ads-row p { font-size: 11px; color: rgba(255, 255, 255, 0.68); margin-top: 3px; }
.hb-ads-badge {
  margin-left: auto;
  background: rgba(167, 139, 250, 0.18);
  color: #ddd6fe;
  font-size: 10px;
  font-weight: 700;
  padding: 7px 10px;
  border-radius: 999px;
  white-space: nowrap;
}
.hb-quick-tools {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.hb-voutcher-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: rgba(255, 122, 48, 0.14);
  border: 1px solid rgba(255, 122, 48, 0.36);
  color: #ffb088;
  font-size: 12px;
  font-weight: 700;
  padding: 7px 13px;
  border-radius: 999px;
  cursor: pointer;
  transition: all 0.16s;
}
.hb-voutcher-btn:hover { background: rgba(255, 122, 48, 0.24); color: #fff; }
.hb-hint {
  font-size: 11px;
  color: #6b7280;
  display: flex;
  align-items: center;
  gap: 6px;
}
.hb-hint i { color: #FF7A30; }
.hb-bottom {
  padding: 12px 16px calc(14px + env(safe-area-inset-bottom));
  border-top: 1px solid #1e1e2a;
  background: #0a0a0f;
}
.hb-bottom-row {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  font-size: 12px;
  color: #9ca3af;
}
.hb-link-btn {
  background: none;
  border: none;
  color: #fff;
  font-weight: 700;
  font-size: 12px;
  cursor: pointer;
  padding: 6px 4px;
  text-decoration: underline;
  text-underline-offset: 3px;
}
.hb-link-btn.brand { color: #FF7A30; }
.hb-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.74);
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}
.hb-modal {
  width: 100%;
  max-width: 430px;
  background: #111118;
  border: 1px solid #2a2a36;
  border-radius: 24px;
  padding: 20px;
  max-height: calc(100dvh - 32px);
  overflow-y: auto;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.5);
}
.hb-modal-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}
.hb-modal-head h2 { font-size: 19px; font-weight: 700; color: #fff; line-height: 1.2; }
.hb-modal-head p { font-size: 12px; color: #9ca3af; margin-top: 4px; }
.hb-close {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.06);
  border: none;
  color: #9ca3af;
  font-size: 15px;
  cursor: pointer;
  flex-shrink: 0;
}
.hb-selected-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  background: rgba(255, 122, 48, 0.1);
  border: 1px solid rgba(255, 122, 48, 0.24);
  color: #ffb088;
  padding: 9px 12px;
  border-radius: 14px;
  font-size: 13px;
  font-weight: 600;
  margin-bottom: 14px;
}
.hb-selected-pill i { color: #FF7A30; }
.hb-field { margin-bottom: 12px; }
.hb-field label { display: block; font-size: 12px; color: #d1d5db; margin-bottom: 6px; font-weight: 500; }
.hb-input {
  width: 100%;
  height: 48px;
  background: #0d0d14;
  border: 1px solid #2f2f3d;
  border-radius: 14px;
  padding: 0 14px;
  color: #fff;
  font-size: 15px;
  outline: none;
}
.hb-input:focus { border-color: #FF7A30; }
.hb-phone-hint {
  font-size: 11px;
  color: #6b7280;
  margin-top: 6px;
  display: flex;
  align-items: center;
  gap: 6px;
}
.hb-phone-hint i { color: #86efac; }
.hb-submit {
  width: 100%;
  height: 48px;
  margin-top: 8px;
  background: #FF7A30;
  color: #fff;
  border: none;
  border-radius: 14px;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}
.hb-submit:hover { background: #ea6a24; }
.hb-submit:disabled { opacity: 0.65; cursor: not-allowed; }
.hb-msg {
  margin-top: 10px;
  font-size: 12px;
  padding: 10px 12px;
  border-radius: 12px;
  line-height: 1.5;
}
.hb-msg.err { background: rgba(239, 68, 68, 0.12); color: #fca5a5; border: 1px solid rgba(239, 68, 68, 0.24); }
.hb-msg.ok { background: rgba(34, 197, 94, 0.12); color: #86efac; border: 1px solid rgba(34, 197, 94, 0.24); }
.hb-summary {
  background: #0d0d14;
  border: 1px solid #232331;
  border-radius: 14px;
  padding: 12px 14px;
  margin-bottom: 12px;
  text-align: left;
}
.hb-sum-row { display: flex; justify-content: space-between; gap: 12px; font-size: 12px; padding: 4px 0; }
.hb-sum-row .k { color: #8b909a; }
.hb-sum-row .v { color: #fff; font-weight: 600; text-align: right; }
.hb-advice {
  background: linear-gradient(135deg, rgba(255, 122, 48, 0.12), rgba(139, 92, 246, 0.08));
  border: 1px solid rgba(255, 122, 48, 0.22);
  border-radius: 16px;
  padding: 14px;
  text-align: left;
}
.hb-advice h3 { font-size: 14px; font-weight: 700; color: #fff; margin-bottom: 6px; display: flex; align-items: center; gap: 8px; }
.hb-advice h3 i { color: #FF7A30; }
.hb-advice p { font-size: 12px; color: #cfd3da; line-height: 1.6; margin-bottom: 12px; }
.hb-advice-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.hb-btn-outline { height: 42px; border-radius: 12px; border: 1px solid #3a3a48; background: transparent; color: #fff; font-size: 13px; font-weight: 700; cursor: pointer; }
.hb-btn-fill { height: 42px; border-radius: 12px; border: none; background: #FF7A30; color: #fff; font-size: 13px; font-weight: 700; cursor: pointer; }
</style>
