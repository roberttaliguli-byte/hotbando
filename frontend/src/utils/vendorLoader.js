let vendorPromise = null

function loadStylesheet(href) {
  if (typeof document === 'undefined') return Promise.resolve()
  if (document.querySelector(`link[rel="stylesheet"][href="${href}"]`)) return Promise.resolve()
  return new Promise((resolve) => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = href
    link.onload = () => resolve()
    link.onerror = () => resolve()
    document.head.appendChild(link)
  })
}

function loadScript(src) {
  if (typeof document === 'undefined') return Promise.resolve()
  if (document.querySelector(`script[src="${src}"]`)) return Promise.resolve()
  return new Promise((resolve) => {
    const script = document.createElement('script')
    script.src = src
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => resolve()
    document.head.appendChild(script)
  })
}

/**
 * Lazily load heavy admin/portal vendor libraries (Leaflet + Chart.js, ~361 KB)
 * only when entering portal dashboards so customer & landing opens stay fast.
 */
export function ensurePortalVendorAssets() {
  if (!vendorPromise) {
    vendorPromise = Promise.all([
      loadStylesheet('/vendor/css/leaflet.css'),
      loadScript('/vendor/js/leaflet.js'),
      loadScript('/vendor/js/chart.umd.min.js')
    ]).then(() => true)
  }
  return vendorPromise
}
