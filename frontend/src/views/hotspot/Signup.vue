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

    <!-- NOT on WiFi — captive portal instruction or retry -->
    <div v-if="store.initialized && !store.onWifi" class="bg-[#111118] rounded-2xl shadow-2xl p-8 w-full max-w-md relative text-center">
      <img src="/logo.png" class="h-16 mx-auto mb-4" alt="HotBando">
      <template v-if="store.identityStatus === 'unavailable'">
        <div class="w-16 h-16 rounded-full bg-[#FF7A30]/10 flex items-center justify-center mx-auto mb-4">
          <i class="fas fa-sync text-2xl text-[#FF7A30]" :class="{ 'fa-spin': retrying }"></i>
        </div>
        <h2 class="text-lg font-bold text-white mb-2">Tunahakiki Muunganisho wa WiFi</h2>
        <p class="text-sm text-white/60 mb-6">
          Mtandao bado unathibitisha kifaa chako. Gusa kitufe hapa chini kujaribu tena.
        </p>
        <button type="button" @click="retryRouterCheck" :disabled="retrying" class="ig-btn ig-btn-primary w-full py-2.5 disabled:opacity-60">
          {{ retrying ? 'Inathibitisha...' : 'Jaribu Tena' }}
        </button>
        <a href="http://10.5.50.1/status" class="ig-btn ig-btn-outline w-full py-2.5 mt-2 inline-block">Fungua Ukurasa wa WiFi</a>
      </template>
      <template v-else>
        <div class="w-16 h-16 rounded-full bg-[#FF7A30]/10 flex items-center justify-center mx-auto mb-4">
          <i class="fas fa-wifi text-2xl text-[#FF7A30]"></i>
        </div>
        <h2 class="text-lg font-bold text-white mb-2">Unganisha kwenye HotBando WiFi</h2>
        <p class="text-sm text-white/60 mb-6">
          Ili kujisajili na kupata intaneti ya bure au vifurushi, unganisha kwanza kwenye WiFi ya HotBando.
        </p>
        <div class="bg-[#0a0a0f] rounded-xl p-4 text-left space-y-3">
          <div class="flex items-start gap-3">
            <span class="text-[#FF7A30] font-bold text-sm">1.</span>
            <p class="text-sm text-white/70">Nenda kwenye mipangilio ya WiFi kisha chagua <b class="text-white">HotBando WiFi</b></p>
          </div>
          <div class="flex items-start gap-3">
            <span class="text-[#FF7A30] font-bold text-sm">2.</span>
            <p class="text-sm text-white/70">Gusa kitufe hapa chini kukamilisha uthibitisho wa kifaa chako</p>
          </div>
          <div class="flex items-start gap-3">
            <span class="text-[#FF7A30] font-bold text-sm">3.</span>
            <p class="text-sm text-white/70">Jisajili kisha uchague kifurushi au tangazo la bure</p>
          </div>
        </div>
        <a :href="store.portalRedirectHint || 'http://10.5.50.1/status'" class="ig-btn ig-btn-primary w-full py-2.5 mt-5 inline-flex items-center justify-center gap-2">Tayari Niko Kwenye WiFi</a>
        <router-link to="/hotspot" class="ig-btn ig-btn-outline w-full py-2.5 mt-2 inline-block">Rudi Nyuma</router-link>
      </template>
    </div>

    <!-- ON WiFi — show signup form -->
    <div v-else class="bg-[#111118] rounded-2xl shadow-2xl p-8 w-full max-w-md relative">
      <img src="/logo.png" class="h-12 mx-auto mb-6" alt="HotBando">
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
      <p class="text-center text-sm text-white/50 mt-4">{{ t('Tayari una akaunti?', 'Already have an account?') }} <router-link to="/hotspot/login" class="text-[#FF7A30] hover:underline">{{ t('Ingia Hapa', 'Sign In') }}</router-link></p>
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
    await hotspotPost('/register', {
      name: name.value,
      phone_number: localPhone,
      email: email.value,
      password: password.value,
      password_confirm: passwordConfirm.value,
      referral_code: referralCode.value,
      router_id: store.routerID || '',
      mac: store.mac || ''
    })
    await store.refreshUser()
    router.replace('/hotspot/dashboard')
  } catch (e) {
    error.value = e.response?.data?.error || 'Imeshindikana kukamilisha usajili.'
  } finally { loading.value = false }
}
</script>
