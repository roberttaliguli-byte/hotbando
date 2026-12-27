// Share the native PWA install prompt across the welcome page, navbar and app.
// When the browser has not fired beforeinstallprompt yet (or on iOS/WebView),
// open the hotspot dashboard (the same HotBando app) where install guidance exists.
export function triggerAppInstall(fallbackPath = '/hotspot/dashboard') {
    if (typeof window === 'undefined') return
    const prompt = window.deferredPrompt
    if (prompt && typeof prompt.prompt === 'function') {
        prompt.prompt().then((choice) => {
            if (choice?.outcome === 'accepted') window.deferredPrompt = null
        }).catch(() => {})
        return
    }
    window.location.href = fallbackPath
}
