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
          v-if="store.portalRedirectHint"
          :href="store.portalRedirectHint?.url || store.portalRedirectHint"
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

  <!-- Captive portal landing (no install app popup; phone-number quick identity for packages, ads, and voucher) -->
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
          <h1>{{ t('Gusa kifurushi.', 'Tap a bundle.') }}<br><span class="accent">{{ t('Ungwe sasa.', 'Connect now.') }}</span></h1>
          <p>{{ t('Chagua bei yako, tazama tangazo, au weka vocha na namba yako ya simu kupata intaneti papo hapo.', 'Pick a plan, watch an ad, or enter a voucher with your phone number to get online instantly.') }}</p>
        </section>

        <div class="hb-label">
          <span>{{ t('Chagua kifurushi', 'Choose a bundle') }}</span>
          <span class="sub">{{ t('bonyeza moja tu', 'one tap') }}</span>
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
          Vifurushi vitapakia muda mfupi. Tumia Voutcher au Pata MB bure kuendelea.
        </div>

        <button type="button" class="hb-ads-row" data-testid="quick-ads-btn" @click="chooseAds">
          <div class="hb-ads-icon"><i class="fa-solid fa-circle-play"></i></div>
          <div class="text-left min-w-0 flex-1">
            <h3>{{ t('Pata MB bure', 'Earn Free MB') }}</h3>
            <p>{{ t('Weka namba yako, tazama tangazo fupi, pata internet bila kulipa.', 'Enter your phone, watch a short ad, and get free internet.') }}</p>
          </div>
          <div class="hb-ads-badge">{{ t('BURE', 'FREE') }}</div>
        </button>

        <div class="hb-quick-tools">
          <button type="button" class="hb-voutcher-btn" data-testid="quick-voutcher-btn" @click="openVoucherFlow">
            <i class="fa-solid fa-ticket"></i>
            <span>{{ t('Voutcher', 'Voucher') }}</span>
          </button>
          <p class="hb-hint">
            <i class="fa-solid fa-hand-pointer"></i>
            <span>{{ t('Gusa kifurushi, Voutcher, au MB bure', 'Tap a bundle, Voucher, or Free MB') }}</span>
          </p>
        </div>
      </main>

      <div class="hb-bottom">
        <div class="hb-bottom-row">
          <span>{{ t('Tayari una akaunti?', 'Already have an account?') }}</span>
          <button type="button" class="hb-link-btn" @click="openAuthModal('login')">{{ t('Ingia', 'Sign In') }}</button>
          <button type="button" class="hb-link-btn brand" @click="openAuthModal('signup')">{{ t('Jisajili', 'Sign Up') }}</button>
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
            <span>Namba hii ndiyo kitambulisho chako — hakuna password wala programu ya kusakinisha.</span>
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

    <!-- Quick Watch Ads Flow Modal (Phone Number -> Watch Ad -> Shaking Green Button -> MB + Internet) -->
    <div v-if="showQuickAdModal" class="hb-overlay" @click.self="closeQuickAdFlow">
      <div class="hb-modal">
        <div class="hb-modal-head">
          <div>
            <h2>
              {{
                quickAdStep === 'phone' ? 'Pata MB bure' :
                quickAdStep === 'watch' ? (currentQuickAd?.title || 'Tazama Tangazo') :
                'MB Zako Ziko Tayari!'
              }}
            </h2>
            <p v-if="quickAdStep === 'phone'">Weka namba yako ya simu tutambue akaunti yako na tukuunganishe ukimaliza tangazo.</p>
            <p v-else-if="quickAdStep === 'watch'">Tazama mpaka mwisho kisha gusa kitufe cha kijani kinachotikisika kupata +{{ currentQuickAd?.reward_mb || 15 }} MB.</p>
          </div>
          <button type="button" class="hb-close" aria-label="Funga" @click="closeQuickAdFlow">
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>

        <!-- Step 1: Phone -->
        <div v-if="quickAdStep === 'phone'">
          <div class="hb-field">
            <label for="quickAdPhone">Namba ya simu</label>
            <input
              id="quickAdPhone"
              v-model="quickAdPhone"
              class="hb-input"
              type="tel"
              inputmode="numeric"
              placeholder="07XXXXXXXX"
              maxlength="13"
              @keyup.enter="submitQuickAdPhone"
            />
            <p class="hb-phone-hint">
              <i class="fa-solid fa-circle-check"></i>
              <span>Hakuna kusakinisha app wala kujisajili. Mfumo unakutambua kwa namba hii.</span>
            </p>
          </div>
          <button type="button" class="hb-submit" :disabled="quickAdBusy" @click="submitQuickAdPhone">
            <i v-if="quickAdBusy" class="fa-solid fa-circle-notch fa-spin"></i>
            <span>{{ quickAdBusy ? 'Inapakia tangazo...' : 'Endelea Kutazama Tangazo' }}</span>
          </button>
          <div v-if="quickAdErr" class="hb-msg err">{{ quickAdErr }}</div>
        </div>

        <!-- Step 2: Watch Ad + Shaking Green Button -->
        <div v-else-if="quickAdStep === 'watch'" class="space-y-3">
          <div class="w-full rounded-2xl overflow-hidden bg-black border border-[#232331] flex items-center justify-center relative" style="max-height: 50dvh; min-height: 220px;">
            <video
              v-if="currentQuickAd?.is_video && currentQuickAd?.video_url"
              ref="quickAdVideoEl"
              :src="resolveMediaUrl(currentQuickAd.video_url)"
              class="w-full h-full max-h-[50dvh] object-contain"
              autoplay
              playsinline
              controls
              @timeupdate="onQuickAdVideoProgress"
              @ended="onQuickAdVideoEnded"
            ></video>
            <img
              v-else-if="currentQuickAd?.image_url"
              :src="resolveMediaUrl(currentQuickAd.image_url)"
              :alt="currentQuickAd?.title"
              class="w-full max-h-[50dvh] object-contain"
            />
            <div v-else class="p-8 text-center text-white/75 text-xs">
              <i class="fa-solid fa-bullhorn text-3xl text-[#FF7A30] mb-2 block"></i>
              <p class="font-bold text-white">{{ currentQuickAd?.title }}</p>
              <p class="mt-1">{{ currentQuickAd?.description }}</p>
            </div>
          </div>

          <div class="flex items-center justify-between text-xs text-[#9ca3af]">
            <span>Muda: {{ Math.floor(quickAdWatchedSeconds) }}s / {{ quickAdRequiredSeconds }}s</span>
            <button v-if="quickAdsList.length > 1" type="button" class="underline text-[#FF7A30] font-semibold" @click="nextQuickAd">
              Badili tangazo
            </button>
          </div>

          <div class="w-full h-2 rounded-full bg-white/10 overflow-hidden">
            <div class="h-full bg-emerald-500 transition-all duration-300" :style="{ width: quickAdProgressPct + '%' }"></div>
          </div>

          <button
            type="button"
            data-testid="quick-ad-green-claim-btn"
            :disabled="quickAdBusy || !quickAdReadyToClaim"
            class="hb-green-cta"
            :class="{ 'hb-btn-shake': quickAdReadyToClaim && !quickAdBusy }"
            @click="claimQuickAdReward"
          >
            <i class="fa-solid" :class="quickAdBusy ? 'fa-circle-notch fa-spin' : 'fa-wifi'"></i>
            <span>
              {{
                quickAdBusy
                  ? 'tafadhari subili tukiwa tunakuunganisha...'
                  : (quickAdReadyToClaim
                      ? `Bonyeza Hapa Kupata +${currentQuickAd?.reward_mb || 15} MB`
                      : `Tazama (${Math.max(0, Math.ceil(quickAdRequiredSeconds - quickAdWatchedSeconds))}s zimebaki)...`)
              }}
            </span>
          </button>

          <div v-if="quickAdErr" class="hb-msg err">{{ quickAdErr }}</div>
        </div>

        <!-- Step 3: Result -->
        <div v-else class="text-center space-y-3">
          <div class="w-14 h-14 rounded-2xl flex items-center justify-center mx-auto text-2xl bg-emerald-500/15 text-emerald-400">
            <i class="fa-solid fa-circle-check"></i>
          </div>
          <p class="text-base font-extrabold text-white">{{ quickAdResult?.message }}</p>
          <p class="text-xs text-[#9ca3af]">Namba: {{ quickAdPhone }} · Jumla ya Free MB: {{ quickAdResult?.totalMB || 0 }} MB</p>
          <button type="button" class="hb-submit" @click="closeQuickAdFlow">Maliza</button>
        </div>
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

        <div v-else-if="voucherStep === 'connecting'" class="py-8 text-center">
          <div class="w-14 h-14 border-4 border-[#FF7A30]/25 border-t-[#FF7A30] rounded-full animate-spin mx-auto mb-5"></div>
          <p class="text-base font-bold text-white leading-relaxed">tafadhari subili tukiwa tunakuunganisha</p>
          <p class="text-xs text-[#9ca3af] mt-2">Usifunge dirisha hili wakati router inathibitisha mtandao...</p>
        </div>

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

          <button type="button" class="hb-submit mt-2" @click="closeVoucherFlow">Maliza</button>
        </div>
      </div>
    </div>

    <!-- Real Login / Signup Modal (For full social media platform users) -->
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
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useHotspotStore } from '../../stores/hotspot'
import { apiPost, hotspotGet, hotspotPost } from '../../api/client'
import { useHotspotI18n } from '../../utils/hotspotI18n'
import PesapalCheckoutModal from '../../components/PesapalCheckoutModal.vue'

const { t } = useHotspotI18n()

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

// Quick Phone-based Watch Ads flow state
const showQuickAdModal = ref(false)
const quickAdStep = ref('phone')
const quickAdPhone = ref('')
const quickAdsList = ref([])
const quickAdIndex = ref(0)
const quickAdWatchedSeconds = ref(0)
const quickAdRequiredSeconds = ref(15)
const quickAdBusy = ref(false)
const quickAdErr = ref('')
const quickAdResult = ref(null)
const quickAdVideoEl = ref(null)
let quickAdTimer = null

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

// Auth modal state (only when user explicitly clicks Ingia / Jisajili)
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
const currentQuickAd = computed(() => quickAdsList.value[quickAdIndex.value] || null)
const quickAdReadyToClaim = computed(() => currentQuickAd.value && quickAdWatchedSeconds.value >= Math.max(1, Math.ceil(quickAdRequiredSeconds.value * 0.8)))
const quickAdProgressPct = computed(() => Math.min(100, Math.round((quickAdWatchedSeconds.value / Math.max(1, quickAdRequiredSeconds.value)) * 100)))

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

function resolveMediaUrl(url) {
  if (!url) return ''
  const clean = String(url).trim()
  if (/^https?:\/\//i.test(clean) || clean.startsWith('/')) return clean
  return `/uploads/${clean.replace(/^\/+/, '')}`
}

async function retryWifiCheck() {
  retryingWifi.value = true
  try {
    await store.retrySession(route.query)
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
  await loadPackages()
})

onUnmounted(() => {
  if (quickAdTimer) clearInterval(quickAdTimer)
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

// Quick Watch Ads flow (Phone -> Watch -> Shaking Green Claim Button)
function chooseAds() {
  quickAdStep.value = 'phone'
  quickAdErr.value = ''
  quickAdResult.value = null
  showQuickAdModal.value = true
}

function closeQuickAdFlow() {
  if (quickAdTimer) {
    clearInterval(quickAdTimer)
    quickAdTimer = null
  }
  showQuickAdModal.value = false
}

async function beginPlayingCurrentQuickAd() {
  if (quickAdTimer) {
    clearInterval(quickAdTimer)
    quickAdTimer = null
  }
  const ad = currentQuickAd.value
  if (!ad) return
  quickAdWatchedSeconds.value = 0
  quickAdRequiredSeconds.value = Number(ad.duration || 15)
  quickAdErr.value = ''

  const startRes = await hotspotPost(`/quick-ads/${ad.id}/start`, { phone_number: quickAdPhone.value })
  if (startRes?.duration) quickAdRequiredSeconds.value = Number(startRes.duration)

  quickAdTimer = setInterval(() => {
    if (quickAdStep.value !== 'watch') return
    if (!ad.is_video || !quickAdVideoEl.value || quickAdVideoEl.value.paused) {
      quickAdWatchedSeconds.value = Math.min(quickAdRequiredSeconds.value, quickAdWatchedSeconds.value + 1)
    }
  }, 1000)
}

async function submitQuickAdPhone() {
  const cleanPhone = normalizePhone(quickAdPhone.value)
  if (!isValidTzPhone(cleanPhone)) {
    quickAdErr.value = 'Weka namba sahihi ya simu (mfano: 0712345678).'
    return
  }
  quickAdPhone.value = cleanPhone
  quickAdBusy.value = true
  quickAdErr.value = ''

  try {
    const res = await hotspotGet('/quick-ads')
    const list = Array.isArray(res?.ads) ? res.ads : []
    if (!list.length) {
      quickAdErr.value = 'Hakuna tangazo linapatikana kwa sasa. Jaribu kifurushi au vocha.'
      return
    }
    quickAdsList.value = list
    quickAdIndex.value = 0
    quickAdStep.value = 'watch'
    await beginPlayingCurrentQuickAd()
  } catch (e) {
    quickAdErr.value = e.response?.data?.message || 'Imeshindikana kupakia tangazo.'
  } finally {
    quickAdBusy.value = false
  }
}

async function nextQuickAd() {
  if (!quickAdsList.value.length) return
  quickAdIndex.value = (quickAdIndex.value + 1) % quickAdsList.value.length
  await beginPlayingCurrentQuickAd()
}

function onQuickAdVideoProgress() {
  if (!quickAdVideoEl.value) return
  const tSec = Number(quickAdVideoEl.value.currentTime || 0)
  if (tSec > quickAdWatchedSeconds.value) quickAdWatchedSeconds.value = tSec
}

function onQuickAdVideoEnded() {
  quickAdWatchedSeconds.value = Math.max(quickAdWatchedSeconds.value, quickAdRequiredSeconds.value)
}

async function claimQuickAdReward() {
  if (!currentQuickAd.value || !quickAdReadyToClaim.value || quickAdBusy.value) return
  quickAdBusy.value = true
  quickAdErr.value = ''
  try {
    const res = await hotspotPost(`/quick-ads/${currentQuickAd.value.id}/complete`, {
      watched_duration: Math.ceil(quickAdWatchedSeconds.value)
    }, { timeout: 20000 })
    if (res?.success) {
      if (quickAdTimer) {
        clearInterval(quickAdTimer)
        quickAdTimer = null
      }
      quickAdResult.value = res
      quickAdStep.value = 'result'
    } else {
      quickAdErr.value = res?.message || 'Endelea kutazama tangazo kidogo.'
    }
  } catch (e) {
    quickAdErr.value = e.response?.data?.message || 'Imeshindikana kutoa zawadi ya MB.'
  } finally {
    quickAdBusy.value = false
  }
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
      password: loginPassword.value,
      router_id: store.routerID || '',
      mac: store.mac || ''
    })
    if (res?.success) {
      store.hydrateAuthResponse(res)
      await store.refreshUser()
      showAuthModal.value = false
      router.replace({ path: '/hotspot/dashboard', query: route.query })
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
      password_confirm: signupConfirm.value,
      router_id: store.routerID || '',
      mac: store.mac || ''
    })
    if (res?.success) {
      store.hydrateAuthResponse(res)
      await store.refreshUser()
      showAuthModal.value = false
      router.replace({ path: '/hotspot/dashboard', query: route.query })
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
  background:
    radial-gradient(circle at 20% 10%, rgba(255, 122, 48, 0.16) 0%, transparent 45%),
    radial-gradient(circle at 85% 90%, rgba(201, 82, 27, 0.14) 0%, transparent 48%),
    #120905;
  color: #f0f0f5;
  font-family: 'Poppins', sans-serif;
}
.hb-app {
  max-width: 470px;
  margin: 0 auto;
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  background:
    radial-gradient(circle at 50% 0%, rgba(255, 122, 48, 0.16) 0%, transparent 52%),
    #0f0805;
  border-left: 1px solid rgba(255, 152, 84, 0.14);
  border-right: 1px solid rgba(255, 152, 84, 0.14);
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
  max-width: 450px;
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
.hb-green-cta {
  width: 100%;
  min-height: 48px;
  padding: 12px 16px;
  background: #16a34a;
  color: #fff;
  border: 1px solid rgba(134, 239, 172, 0.55);
  border-radius: 14px;
  font-size: 14px;
  font-weight: 800;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  box-shadow: 0 8px 24px rgba(22, 163, 74, 0.35);
}
.hb-green-cta:disabled {
  background: #14532d;
  opacity: 0.65;
  cursor: not-allowed;
  box-shadow: none;
}
.hb-btn-shake {
  animation: hbShake 0.72s cubic-bezier(0.36, 0.07, 0.19, 0.97) infinite;
  box-shadow: 0 0 0 3px rgba(74, 222, 128, 0.45), 0 10px 28px rgba(22, 163, 74, 0.55);
}
@keyframes hbShake {
  0%, 100% { transform: translateX(0) rotate(0deg); }
  15% { transform: translateX(-5px) rotate(-1.2deg); }
  30% { transform: translateX(5px) rotate(1.2deg); }
  45% { transform: translateX(-4px) rotate(-0.8deg); }
  60% { transform: translateX(4px) rotate(0.8deg); }
  75% { transform: translateX(-2px) rotate(0deg); }
}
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
</style>
