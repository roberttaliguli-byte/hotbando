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
      let mergedParams = { ...(params || {}) }
      try {
        if (typeof window !== 'undefined' && window.sessionStorage) {
          const explicit = !!(mergedParams.routerID || mergedParams.routerid || mergedParams.router_id || mergedParams.mac || mergedParams.ip)
          if (explicit) {
            const saved = {
              router_id: mergedParams.routerID || mergedParams.routerid || mergedParams.router_id || '',
              mac: mergedParams.mac || '',
              ip: mergedParams.ip || ''
            }
            window.sessionStorage.setItem('hb_captive_ctx', JSON.stringify(saved))
          } else if (!mergedParams.handoff) {
            const raw = window.sessionStorage.getItem('hb_captive_ctx')
            if (raw) {
              const ctx = JSON.parse(raw)
              if (ctx && typeof ctx === 'object') {
                if (ctx.router_id && !mergedParams.router_id && !mergedParams.routerID) mergedParams.router_id = ctx.router_id
                if (ctx.mac && !mergedParams.mac) mergedParams.mac = ctx.mac
                if (ctx.ip && !mergedParams.ip) mergedParams.ip = ctx.ip
              }
            }
          }
        }
      } catch (_) {}
      const hasCaptiveParams = !!(mergedParams && (mergedParams.routerID || mergedParams.routerid || mergedParams.router_id || mergedParams.mac || mergedParams.ip || mergedParams.handoff))
      try {
        const r = await hotspotGet('/session', { params: mergedParams, timeout: hasCaptiveParams ? 8000 : 4500 })
        this.hydrateAuthResponse(r)
        if (this.onWifi && typeof window !== 'undefined' && window.sessionStorage) {
          try { window.sessionStorage.removeItem('hb_gateway_rebound_attempted') } catch (_) {}
        }
      } catch (e) {
        console.error('Session init failed', e)
      } finally {
        this.initialized = true
      }
    },
    hydrateAuthResponse(r) {
      if (!r || typeof r !== 'object') return
      if (r.mac !== undefined) this.mac = r.mac || ''
      if (r.routerID !== undefined) this.routerID = r.routerID || ''
      if (r.ssidshow !== undefined) this.ssidshow = r.ssidshow || ''
      if (r.location !== undefined) this.location = r.location || ''
      if (typeof r.onWifi === 'boolean') this.onWifi = r.onWifi
      if (r.identityStatus !== undefined) this.identityStatus = r.identityStatus || ''
      if (r.portalRedirectHint !== undefined) this.portalRedirectHint = r.portalRedirectHint || ''
      if (r.user) {
        this.user = {
          ...(this.user || {}),
          ...r.user,
          mac_address: r.mac_address || r.mac || r.user.mac_address || this.user?.mac_address,
          last_router_id: r.last_router_id || r.routerID || r.user.last_router_id || this.user?.last_router_id
        }
      } else if (r.user === null) {
        this.user = null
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
        this.hydrateAuthResponse(r)
        if (r.onWifi === undefined) this.onWifi = true
        this.initialized = true
        return r
      } catch (e) {
        if (e.response?.status === 401) {
          this.user = null
          return null
        }
        try {
          let ctx = {}
          if (typeof window !== 'undefined' && window.sessionStorage) {
            try { ctx = JSON.parse(window.sessionStorage.getItem('hb_captive_ctx') || '{}') || {} } catch (_) {}
          }
          const s = await hotspotGet('/session', { params: ctx, timeout: 4500 })
          this.hydrateAuthResponse(s)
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
