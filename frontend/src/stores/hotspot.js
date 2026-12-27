import { defineStore } from 'pinia'
import { hotspotGet } from '../api/client'

export const useHotspotStore = defineStore('hotspot', {
  state: () => ({
    initialized: false,
    mac: '',
    routerID: '',
    ssidshow: '',
    location: '',
    onWifi: false,
    identityStatus: '',
    portalRedirectHint: '',
    user: null,
    initPromise: null,
    initParamsKey: ''
  }),
  getters: {
    isLoggedIn: (state) => !!state.user
  },
  actions: {
    async init(params = {}) {
      const explicitRouterID = params.routerID || params.routerid || params.router_id || ''
      const explicitMac = params.mac || ''
      const explicitIp = params.ip || ''
      const explicitHandoff = params.handoff || ''
      const paramsKey = `${explicitRouterID}|${explicitMac}|${explicitIp}|${explicitHandoff}`
      if (this.initialized && (!explicitRouterID && !explicitHandoff || this.initParamsKey === paramsKey)) return
      if (this.initPromise && this.initParamsKey === paramsKey) return this.initPromise
      this.initParamsKey = paramsKey
      this.initPromise = this.loadSession(params)
      try { await this.initPromise } finally { this.initPromise = null }
    },
    async retrySession(params = {}) {
      this.initialized = false
      this.initParamsKey = ''
      return this.init(params)
    },
    async loadSession(params) {
      const hasCaptiveParams = !!(params && (params.routerID || params.routerid || params.router_id || params.mac || params.ip || params.handoff))
      try {
        const r = await hotspotGet('/session', { params, timeout: hasCaptiveParams ? 8000 : 4000 })
        this.mac = r.mac || ''
        this.routerID = r.routerID || ''
        this.ssidshow = r.ssidshow || ''
        this.location = r.location || ''
        this.onWifi = !!r.onWifi
        this.identityStatus = r.identityStatus || ''
        this.portalRedirectHint = r.portalRedirectHint || ''
        this.user = r.user || null
        if (this.onWifi && typeof window !== 'undefined' && window.sessionStorage) {
          try { window.sessionStorage.removeItem('hb_gateway_rebound_attempted') } catch (_) {}
        }
      } catch (e) {
        console.error('Session init failed', e)
      } finally {
        this.initialized = true
      }
    },
    tryGatewayRebound() {
      if (this.onWifi || !this.portalRedirectHint) return false
      try {
        if (typeof window === 'undefined' || !window.sessionStorage) return false
        if (window.sessionStorage.getItem('hb_gateway_rebound_attempted')) return false
        window.sessionStorage.setItem('hb_gateway_rebound_attempted', '1')
        window.location.href = this.portalRedirectHint
        return true
      } catch (_) {
        return false
      }
    },
    async refreshUser() {
      try {
        const r = await hotspotGet('/dashboard')
        if (r.user) {
          this.user = { ...this.user, ...r.user, mac_address: r.mac_address || r.user.mac_address || this.user?.mac_address, last_router_id: r.last_router_id || r.user.last_router_id || this.user?.last_router_id }
        }
        return r
      } catch (e) {
        if (e.response?.status === 401) {
          this.user = null
          return null
        }
        try {
          const s = await hotspotGet('/session', { timeout: 4000 })
          this.mac = s.mac || this.mac
          this.routerID = s.routerID || this.routerID
          this.ssidshow = s.ssidshow || this.ssidshow
          this.location = s.location || this.location
          this.onWifi = !!s.onWifi
          this.identityStatus = s.identityStatus || this.identityStatus
          this.portalRedirectHint = s.portalRedirectHint || this.portalRedirectHint
          this.user = s.user || null
          this.initialized = true
          return s
        } catch {
          return null
        }
      }
    },
    async logout() {
      this.user = null
      this.initialized = false
      this.initParamsKey = ''
      this.mac = ''
      this.routerID = ''
      this.ssidshow = ''
      this.location = ''
      this.onWifi = false
      this.portalRedirectHint = ''
    }
  }
})
