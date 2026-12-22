import { ref } from 'vue'

function readInitialLang() {
  if (typeof window === 'undefined') return 'sw'
  try {
    const saved = window.localStorage.getItem('hb_lang')
    return saved === 'en' ? 'en' : 'sw'
  } catch {
    return 'sw'
  }
}

export const hotspotLang = ref(readInitialLang())

export function setHotspotLang(next) {
  const clean = next === 'en' ? 'en' : 'sw'
  hotspotLang.value = clean
  if (typeof window !== 'undefined') {
    try { window.localStorage.setItem('hb_lang', clean) } catch {}
  }
  return clean
}

export function toggleHotspotLang() {
  return setHotspotLang(hotspotLang.value === 'sw' ? 'en' : 'sw')
}

export function translateHotspot(swText, enText) {
  return hotspotLang.value === 'en' ? enText : swText
}

export function formatRemainingLifetime(seconds, { paidActive = false, freeMB = 0 } = {}) {
  const sec = Math.max(0, Number(seconds) || 0)
  const freeVal = Math.max(0, Number(freeMB) || 0)
  const isEn = hotspotLang.value === 'en'

  if (paidActive && sec > 0) {
    const days = Math.floor(sec / 86400)
    const hours = Math.floor((sec % 86400) / 3600)
    const minutes = Math.floor((sec % 3600) / 60)
    if (days > 0) return isEn ? `${days}d ${hours}h` : `${days} siku ${hours} masaa`
    if (hours > 0) return isEn ? `${hours}h ${minutes}m` : `${hours} masaa ${minutes} dakika`
    if (minutes > 0) return isEn ? `${minutes} min` : `${minutes} dakika`
    return isEn ? 'Under 1 min' : 'Chini ya dakika moja'
  }

  if (freeVal > 0) {
    return isEn ? 'Rewarded MB Active' : 'Data ya Zawadi Inatumika'
  }

  return isEn ? 'No time remaining' : 'Hakuna muda uliobaki'
}

export function useHotspotI18n() {
  return {
    lang: hotspotLang,
    t: translateHotspot,
    setLang: setHotspotLang,
    toggleLanguage: toggleHotspotLang,
    formatRemainingLifetime
  }
}
