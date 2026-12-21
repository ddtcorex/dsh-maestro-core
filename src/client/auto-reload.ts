/**
 * dsh-maestro-supervisor — client auto-reload for DSH Web after restart.
 * Hybrid: polls `HEAD /manifest.webmanifest` when the server is down
 * (offline/WebSocket close) and reloads as soon as it is back.
 *
 * The probe hits the manifest: it answers without minting a device credential.
 */

export function apply(ctx: any): void {
  try {
    ctx.effect(() => {
      let timer: ReturnType<typeof setInterval> | null = null
      let reloading = false

      const checkAndReload = async () => {
        if (reloading) return
        try {
          const res = await fetch('/manifest.webmanifest', { method: 'HEAD', cache: 'no-store' })
          if (res.ok) {
            reloading = true
            if (timer) { clearInterval(timer); timer = null }
            window.location.reload()
          }
        } catch {
          // still down — keep polling
        }
      }

      const startPolling = () => {
        if (timer || reloading) return
        timer = setInterval(checkAndReload, 1000)
      }

      const stopPolling = () => {
        if (timer) { clearInterval(timer); timer = null }
      }

      const onOffline = () => startPolling()
      const onOnline = () => {
        const wasPolling = !!timer
        stopPolling()
        if (wasPolling) void checkAndReload()
      }

      // DSH Web uses WebSocket for sessions; a close does NOT necessarily mean server down
      // (normal session end also closes WS). Only start polling if HEAD fetch actually fails.
      const OriginalWebSocket = (window as any).WebSocket
      let wsCloseHandler: (() => void) | null = null
      try {
        if (OriginalWebSocket) {
          const Patched = function (this: any, url: string, protocols?: string | string[]) {
            const ws = protocols ? new OriginalWebSocket(url, protocols) : new OriginalWebSocket(url)
            ws.addEventListener('close', () => {
              try {
                const u = new URL(url, window.location.href)
                if (u.host !== window.location.host) return
              } catch { /* ignore */ }
              // Verify server is actually down before polling — avoid reload on normal WS close
              fetch('/manifest.webmanifest', { method: 'HEAD', cache: 'no-store' }).then(res => {
                if (!res.ok) startPolling()
              }).catch(() => startPolling())
            })
            ws.addEventListener('open', () => {
              // If we were polling and WS reopens, check immediately
              if (timer) void checkAndReload()
            })
            return ws
          } as any
          Patched.prototype = OriginalWebSocket.prototype
          Object.setPrototypeOf(Patched, OriginalWebSocket)
          ;(window as any).WebSocket = Patched
          wsCloseHandler = () => { (window as any).WebSocket = OriginalWebSocket }
        }
      } catch {}

      window.addEventListener('offline', onOffline)
      window.addEventListener('online', onOnline)
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && timer) void checkAndReload()
      })

      // If the page loads while the server is already down (e.g. hard refresh
      // during restart), start polling immediately.
      void fetch('/manifest.webmanifest', { method: 'HEAD', cache: 'no-store' }).catch(() => startPolling())

      return () => {
        window.removeEventListener('offline', onOffline)
        window.removeEventListener('online', onOnline)
        if (timer) clearInterval(timer)
        if (wsCloseHandler) wsCloseHandler()
      }
    }, 'supervisor:auto-reload')
  } catch {}
}
