import axios from 'axios'

// CSRF token is bound to the Express session. Fetch it once, cache it, and
// refresh it after login/register/logout (those endpoints regenerate the session).
let csrfToken = ''
let csrfPromise = null

async function fetchCsrfToken(force = false) {
  if (force) csrfToken = ''
  if (csrfToken) return csrfToken
  if (!csrfPromise) {
    csrfPromise = axios.get('/api/csrf', { timeout: 10000 })
      .then(r => {
        csrfToken = r.data?.csrfToken || ''
        return csrfToken
      })
      .catch(() => '')
      .finally(() => { csrfPromise = null })
  }
  return csrfPromise
}

function isMutation(config) {
  return ['post', 'put', 'patch', 'delete'].includes(String(config.method || '').toLowerCase())
}

function isAuthEndpoint(url = '') {
  return /\/(?:login|register|register-or-apply|logout)(?:\?.*)?$/.test(url)
}

function installInterceptors(instance) {
  instance.interceptors.request.use(async (config) => {
    if (typeof FormData !== 'undefined' && config.data instanceof FormData && config.headers) {
      delete config.headers['Content-Type']
    }
    if (isMutation(config)) {
      const token = await fetchCsrfToken()
      if (token) {
        config.headers = config.headers || {}
        config.headers['X-CSRF-TOKEN'] = token
      }
    }
    return config
  })

  instance.interceptors.response.use(
    (r) => {
      // Session is regenerated on auth changes, so the old token is invalid.
      if (isAuthEndpoint(r.config?.url)) csrfToken = ''
      return r
    },
    async (err) => {
      const status = err.response?.status
      const config = err.config || {}

      // Retry once with a fresh token if the server rejected the CSRF token.
      if (status === 403 && !config.__csrfRetried) {
        const data = err.response?.data || {}
        const msg = String(data.error || data.message || '').toLowerCase()
        if (msg.includes('csrf') || msg.includes('token')) {
          config.__csrfRetried = true
          const token = await fetchCsrfToken(true)
          if (token) {
            config.headers = config.headers || {}
            config.headers['X-CSRF-TOKEN'] = token
            return instance.request(config)
          }
        }
      }

      // Automatic backoff retry for idempotent GET/HEAD requests on harsh/spotty mobile networks
      const method = String(config.method || 'get').toLowerCase()
      const transientStatus = !status || [408, 429, 502, 503, 504].includes(status)
      const isAborted = err.code === 'ERR_CANCELED'
      if ((method === 'get' || method === 'head') && !isAborted && transientStatus) {
        const retryCount = Number(config.__netRetryCount || 0)
        if (retryCount < 2) {
          config.__netRetryCount = retryCount + 1
          const delayMs = 450 * (retryCount + 1)
          await new Promise(resolve => setTimeout(resolve, delayMs))
          return instance.request(config)
        }
      }

      const p = window.location.pathname
      if (status === 401 && !p.startsWith('/login') && !p.startsWith('/hotspot') && !p.startsWith('/partner')) {
        window.location.href = '/login'
      }
      return Promise.reject(err)
    }
  )
}

// For API routes that use the /api prefix (campaigns, wallet, etc.)
const api = axios.create({
  baseURL: '/api',
  headers: { 'Content-Type': 'application/json' },
  timeout: 15000
})

installInterceptors(api)

export function adminGet(url) {
  return api.get(`/admin${url}`).then(r => r.data)
}

export function adminPost(url, data) {
  return api.post(`/admin${url}`, data).then(r => r.data)
}

export function adminPut(url, data) {
  return api.put(`/admin${url}`, data).then(r => r.data)
}

export function adminDelete(url) {
  return api.delete(`/admin${url}`).then(r => r.data)
}

export function hotspotGet(url, config) {
  return api.get(`/hotspot${url}`, config).then(r => r.data)
}

export function hotspotPost(url, data, config) {
  return api.post(`/hotspot${url}`, data, config).then(r => r.data)
}


export function apiGet(url, config) {
  return api.get(url, config).then(r => r.data)
}

export function apiPost(url, data, config) {
  return api.post(url, data, config).then(r => r.data)
}

export function apiPut(url, data, config) {
  return api.put(url, data, config).then(r => r.data)
}

export function apiDelete(url, config) {
  return api.delete(url, config).then(r => r.data)
}

export default api
