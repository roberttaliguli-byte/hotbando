// Share the native PWA install prompt across the welcome page, navbar and app.
// When the browser has not fired beforeinstallprompt yet (or on iOS/WebView),
// open /app where AppInstallCard shows clear platform-specific install steps.
export function triggerAppInstall(fallbackPath = '/app') {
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
