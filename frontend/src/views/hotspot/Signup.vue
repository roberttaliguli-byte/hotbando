<template>
  <div class="min-h-screen bg-[#0a0a0f] flex items-center justify-center p-4 relative overflow-hidden">
    <div class="absolute inset-0 pointer-events-none">
      <svg width="100%" height="100%" xmlns="http://www.w3.org/2000/svg" class="opacity-[0.07]">
        <defs><pattern id="honeycomb" x="0" y="0" width="56" height="97" patternUnits="userSpaceOnUse">
          <path d="M28 0L56 16.2V48.5L28 64.7L0 48.5V16.2Z" fill="none" stroke="white" stroke-width="1.5"/>
          <path d="M28 32.4L56 48.6V80.9L28 97L0 80.9V48.6Z" fill="none" stroke="white" stroke-width="1"/>
        </pattern></defs>
        <rect width="100%" height="100%" fill="url(#honeycomb)"/>
      </svg>
    </div>

    <!-- Signup form works both on HotBando WiFi and off-WiFi in the installed app -->
    <div class="bg-[#111118] rounded-2xl shadow-2xl p-8 w-full max-w-md relative">
      <img src="/logo.png" class="h-12 mx-auto mb-4" alt="HotBando">
      <div
        v-if="store.initialized && !store.onWifi"
        class="mb-4 rounded-xl bg-[#FF7A30]/10 border border-[#FF7A30]/30 px-3.5 py-2.5 text-xs text-white/80 flex items-start gap-2.5"
      >
        <i class="fas fa-wifi text-[#FF7A30] mt-0.5"></i>
        <span>
          {{ store.identityStatus === 'unavailable'
            ? t('Router bado inathibitisha WiFi. Unaweza kufungua akaunti sasa hivi na kuendelea kutumia app.', 'Router is still verifying WiFi. You can create your account now and continue using the app.')
            : t('Haujaunganishwa na HotBando WiFi — fungua akaunti utumie social feed na kukusanya zawadi za MB.', 'Not on HotBando WiFi — create an account to use the social feed and collect MB rewards.') }}
        </span>
      </div>
      <h2 class="text-xl font-bold text-white mb-4 text-center">{{ t('Fungua Akaunti', 'Create Account') }}</h2>
      <form @submit.prevent="handleRegister" class="space-y-3">
        <div><label class="input-label">{{ t('Jina Kamili', 'Full Name') }}</label><input v-model="name" type="text" required class="input" :placeholder="t('Jina lako kamili', 'Your full name')"></div>
        <div><label class="input-label">{{ t('Namba ya Simu', 'Phone Number') }}</label><input v-model="phoneFull" type="tel" required maxlength="10" class="input" placeholder="07XXXXXXXX"></div>
        <div><label class="input-label">{{ t('Barua Pepe (hiari)', 'Email (optional)') }}</label><input v-model="email" type="email" class="input" placeholder="jina@mfano.com"></div>
        <div><label class="input-label">{{ t('Neno la Siri', 'Password') }}</label><input v-model="password" type="password" required minlength="6" class="input" :placeholder="t('Angalau herufi 6', 'At least 6 characters')"></div>
        <div><label class="input-label">{{ t('Rudia Neno la Siri', 'Confirm Password') }}</label><input v-model="passwordConfirm" type="password" required minlength="6" class="input" :placeholder="t('Andika tena neno la siri', 'Re-enter password')"></div>
        <div><label class="input-label">{{ t('Kodi ya Mwaliko (hiari)', 'Referral Code (optional)') }}</label><input v-model="referralCode" type="text" class="input" :placeholder="t('Kama unayo', 'Optional')"></div>
        <p v-if="error" class="text-red-400 text-sm bg-red-500/10 p-3 rounded-lg">{{ error }}</p>
        <button type="submit" :disabled="loading" class="btn btn-primary w-full justify-center py-2.5">{{ loading ? t('Inasajili...', 'Registering...') : t('Jisajili Sasa', 'Register Now') }}</button>
      </form>
      <p class="text-center text-sm text-white/50 mt-4">{{ t('Tayari una akaunti?', 'Already have an account?') }} <router-link :to="{ path: '/hotspot/login', query: route.query }" class="text-[#FF7A30] hover:underline">{{ t('Ingia Hapa', 'Sign In') }}</router-link></p>

      <!-- Partnership Entry Point below main Sign Up card -->
      <div class="mt-5 pt-4 border-t border-white/10 text-center space-y-2" data-testid="signup-partnership-box">
        <p class="text-xs text-white/55">
          {{ t('Unataka kutangaza biashara au kuuza bidhaa zako?', 'Want to advertise your business or sell products?') }}
        </p>
        <router-link
          to="/partner/signup"
          data-testid="signup-partnership-link"
          class="inline-flex items-center justify-center gap-2 w-full py-2.5 px-4 rounded-xl bg-[#FF6A00]/12 border border-[#FF6A00]/35 text-[#FF7A30] hover:bg-[#FF6A00]/20 text-xs font-extrabold transition"
        >
          <i class="fa-solid fa-rocket"></i>
          <span>Sign up for Partnership</span>
        </router-link>
        <p class="text-[11px] text-white/45">
          <router-link to="/partner/login" class="hover:text-[#FF7A30] underline">Sign in for Partnership</router-link>
        </p>
      </div>

      <p class="text-center text-xs text-white/45 mt-3">
        <router-link to="/hotspot/dashboard" class="hover:text-white underline">{{ t('Rudi kwenye App', 'Back to App') }}</router-link>
      </p>
    </div>
  </div>
</template>

<script setup>
import { ref } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { hotspotPost } from '../../api/client'
import { useHotspotStore } from '../../stores/hotspot'
import { useHotspotI18n } from '../../utils/hotspotI18n'
import PhoneInput from '../../components/PhoneInput.vue'

const { t } = useHotspotI18n()

const router = useRouter()
const route = useRoute()
const store = useHotspotStore()
const name = ref('')
const phoneFull = ref('')
const email = ref('')
const password = ref('')
const passwordConfirm = ref('')
const referralCode = ref('')
const error = ref('')
const loading = ref(false)
const retrying = ref(false)

async function retryRouterCheck() {
  if (retrying.value) return
  retrying.value = true
  try {
    await store.retrySession(route.query)
    if (store.isLoggedIn && store.onWifi) {
      router.replace('/hotspot/dashboard')
    }
  } finally {
    retrying.value = false
  }
}

function normalizePhone(p) {
  if (!p) return p
  let phone = String(p).trim().replace(/[\s\-\(\)]/g, '')
  if (phone.startsWith('+')) phone = phone.substring(1)
  if (phone.startsWith('255') && phone.length === 12) phone = '0' + phone.substring(3)
  if (/^7[0-9]{8}$/.test(phone)) phone = '0' + phone
  if (/^6[0-9]{8}$/.test(phone)) phone = '0' + phone
  return phone
}

async function handleRegister() {
  if (password.value !== passwordConfirm.value) {
    error.value = 'Maneno ya siri hayafanani.'
    return
  }
  loading.value = true; error.value = ''
  const localPhone = normalizePhone(phoneFull.value)
  try {
    const r = await hotspotPost('/register', {
      name: name.value,
      phone_number: localPhone,
      email: email.value,
      password: password.value,
      password_confirm: passwordConfirm.value,
      referral_code: referralCode.value,
      router_id: store.routerID || '',
      mac: store.mac || ''
    })
    store.hydrateAuthResponse(r)
    await store.refreshUser()
    router.replace({ path: '/hotspot/dashboard', query: route.query })
  } catch (e) {
    error.value = e.response?.data?.error || 'Imeshindikana kukamilisha usajili.'
  } finally { loading.value = false }
}
</script>
