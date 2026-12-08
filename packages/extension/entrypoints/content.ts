import type { Runtime } from 'wxt/browser';

// Backoff for reopening the notify port. A port that stayed up for
// NOTIFY_STABLE_MS closed because the worker went idle, not because it
// can't be reached, so the backoff starts over.
const NOTIFY_RETRY_MIN_MS = 1_000;
const NOTIFY_RETRY_MAX_MS = 60_000;
const NOTIFY_STABLE_MS = 10_000;

// How often a port that waits on the background (a proxy request, a connect
// left for the user) pings it. The background is stopped 30 s after its last
// extension event (Chrome's MV3 worker, Safari's non-persistent page), and a
// port that is merely open isn't one; a message on it is.
const KEEPALIVE_MS = 15_000;

// Where the running copy of this script leaves its mark for a second one:
// the content scripts' own global, which the page can neither see nor set.
const INSTANCE_KEY = '__byokyContentScript';

// What the page gets when this script has been cut off from the extension.
const WALLET_RELOADED = {
  code: 'WALLET_RELOADED',
  message: 'Byoky was updated. Reload this page.',
};

export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_start',
  allFrames: true,

  main() {
    // One copy per frame. Safari runs this script twice in a frame (seen in
    // Safari 27 with the site allowed by "Always Allow on This Website"),
    // and each copy relayed every message: the wallet sent, and counted,
    // each request twice, and the app got the two answers interleaved.
    // A copy the extension has cut off (runtime.id is gone after an update)
    // doesn't count: the new one takes over.
    const instances = globalThis as unknown as Record<string, (() => boolean) | undefined>;
    try {
      if (instances[INSTANCE_KEY]?.()) return;
    } catch {
      // Not ours to trust: carry on as the only copy.
    }
    // This copy's own runtime object: a later copy may get a new one.
    const runtime = browser.runtime;
    instances[INSTANCE_KEY] = () => {
      try {
        return !!runtime?.id;
      } catch {
        return false;
      }
    };

    // Ports registered by SDK instances for push notifications (revocations).
    // MessagePort cannot be spoofed by page scripts, unlike CustomEvent.
    const notifyPorts = new Set<MessagePort>();

    // This frame's notify port to the background (see connectNotifyPort).
    let notifyPort: Runtime.Port | null = null;
    let notifyRetryTimer: ReturnType<typeof setTimeout> | null = null;
    let notifyRetryMs = NOTIFY_RETRY_MIN_MS;

    // The background port of each in-flight proxy request, by request id,
    // so the page can cancel it (BYOKY_PROXY_CANCEL).
    const proxyPorts = new Map<string, Runtime.Port>();

    // Relay messages from page to background
    window.addEventListener('message', (event) => {
      if (event.source !== window) return;
      const data = event.data;

      if (typeof data?.type !== 'string' || !data.type.startsWith('BYOKY_')) return;

      // Prefer MessagePort for response delivery (secure, unspoofable by page scripts).
      // Falls back to CustomEvent for older SDK versions that don't transfer a port.
      const replyPort: MessagePort | undefined = event.ports[0];

      function reply(msg: unknown) {
        if (replyPort) {
          replyPort.postMessage(msg);
        } else {
          document.dispatchEvent(
            new CustomEvent('byoky-message', { detail: msg }),
          );
        }
      }

      if (data.type === 'BYOKY_PROXY_REQUEST') {
        // Validate message structure before forwarding to background
        if (
          typeof data.requestId !== 'string' ||
          typeof data.sessionKey !== 'string' ||
          typeof data.providerId !== 'string' ||
          typeof data.url !== 'string' ||
          typeof data.method !== 'string'
        ) return;

        // Use a port for streaming proxy requests. Closing it cancels the
        // request: the background aborts the upstream fetch.
        const requestId: string = data.requestId;
        const port = connectToBackground('byoky-proxy');
        if (!port) {
          reply({ type: 'BYOKY_PROXY_RESPONSE_ERROR', requestId, status: 503, error: WALLET_RELOADED });
          return;
        }
        proxyPorts.set(requestId, port);

        port.postMessage(data);
        // Until the response ends, the port closes or the page cancels.
        keepAlive(port);

        // Stops tracking the request. False if the response already finished
        // or the page cancelled it.
        const untrack = () => {
          if (proxyPorts.get(requestId) !== port) return false;
          proxyPorts.delete(requestId);
          stopKeepalive(port);
          return true;
        };

        port.onMessage.addListener((msg) => {
          const type = (msg as { type?: string } | null)?.type;
          if (type === 'BYOKY_PROXY_RESPONSE_DONE' || type === 'BYOKY_PROXY_RESPONSE_ERROR') {
            untrack();
          }
          reply(msg);
        });

        port.onDisconnect.addListener(() => {
          if (!untrack()) return;
          reply({
            type: 'BYOKY_PROXY_RESPONSE_ERROR',
            requestId,
            status: 500,
            error: {
              code: 'PROXY_ERROR',
              message: 'Extension disconnected',
            },
          });
        });
      } else if (data.type === 'BYOKY_PROXY_CANCEL') {
        if (typeof data.requestId !== 'string') return;
        const port = proxyPorts.get(data.requestId);
        if (!port) return;
        proxyPorts.delete(data.requestId);
        stopKeepalive(port);
        // disconnect() doesn't fire this side's onDisconnect, so the page
        // gets no "Extension disconnected" error for its own cancel.
        port.disconnect();
      } else if (
        data.type === 'BYOKY_CONNECT_REQUEST' ||
        data.type === 'BYOKY_DISCONNECT' ||
        data.type === 'BYOKY_SESSION_STATUS' ||
        data.type === 'BYOKY_SESSION_USAGE'
      ) {
        // Older SDKs sent a disconnect with neither a port nor an id, and
        // nothing on the page waits for its acknowledgement.
        const isDisconnect = data.type === 'BYOKY_DISCONNECT';

        // When a MessagePort is available, skip the id check (port IS the reply channel).
        // Old SDK without MessagePort still needs id for CustomEvent correlation.
        if (!replyPort && !isDisconnect && typeof data.id !== 'string') return;

        // Use a port for these requests so the message goes directly to the
        // background and isn't also dispatched to the side-panel/popup, which
        // can swallow the response in Chrome MV3 when multiple onMessage
        // listeners exist.
        const port = connectToBackground('byoky-message');
        if (!port) {
          if (data.type === 'BYOKY_SESSION_STATUS') {
            reply({ type: 'BYOKY_SESSION_STATUS_RESPONSE', requestId: data.requestId, payload: { connected: false } });
          } else if (!isDisconnect) {
            reply({ type: 'BYOKY_ERROR', requestId: data.id || data.requestId, payload: WALLET_RELOADED });
          }
          return;
        }
        let replied = false;
        port.postMessage(data);
        // A connect can wait up to two minutes for the user.
        keepAlive(port);
        port.onMessage.addListener((msg) => {
          replied = true;
          stopKeepalive(port);
          // The background acknowledges a disconnect only so this port can
          // close; the page doesn't need it.
          if (!isDisconnect) reply(msg);
          port.disconnect();
        });
        port.onDisconnect.addListener(() => {
          stopKeepalive(port);
          if (replied || isDisconnect) return;
          reply({
            type: 'BYOKY_ERROR',
            requestId: data.id || data.requestId,
            payload: { code: 'EXTENSION_ERROR', message: 'Extension disconnected' },
          });
        });
      } else if (data.type === 'BYOKY_INTERNAL_FROM_PAGE') {
        // Only allow from localhost/127.0.0.1, checked by exact hostname match
        const hostname = window.location.hostname;
        if (hostname !== 'localhost' && hostname !== '127.0.0.1' && hostname !== '[::1]') {
          return;
        }
        // Only allow safe actions — never expose admin/crypto actions to web pages
        const ALLOWED_PAGE_ACTIONS = ['startBridgeProxy', 'checkBridge'];
        if (!ALLOWED_PAGE_ACTIONS.includes(data.action)) {
          return;
        }
        if (!extensionAlive()) return;
        let sent: Promise<unknown>;
        try {
          sent = browser.runtime.sendMessage({
            type: 'BYOKY_INTERNAL',
            action: data.action,
            payload: data.payload,
          });
        } catch {
          return;
        }
        sent.then((response) => {
          reply({ requestId: data.requestId, payload: response });
        }).catch(() => {});
      } else if (data.type === 'BYOKY_REGISTER_NOTIFY') {
        // SDK registers a MessagePort for secure push notifications
        if (replyPort) {
          const sdkPort = replyPort;
          notifyPorts.add(sdkPort);
          // The SDK hands the port back when its session ends.
          sdkPort.onmessage = (e: MessageEvent) => {
            if (e.data?.type === 'BYOKY_UNREGISTER_NOTIFY') releaseSdkPort(sdkPort);
          };
          // Browsers that fire 'close' on MessagePort also report a page
          // that dropped its end without unregistering.
          sdkPort.addEventListener('close', () => releaseSdkPort(sdkPort));
          if (!notifyPort && !notifyRetryTimer) connectNotifyPort();
        }
      }
    });

    // Once no SDK in this frame listens, the notify connection closes, so
    // it stops waking the service worker.
    function releaseSdkPort(port: MessagePort) {
      if (!notifyPorts.delete(port)) return;
      port.close();
      if (notifyPorts.size > 0) return;
      if (notifyRetryTimer) {
        clearTimeout(notifyRetryTimer);
        notifyRetryTimer = null;
      }
      // disconnect() doesn't fire this side's onDisconnect, so nothing
      // schedules a reopen.
      try {
        notifyPort?.disconnect();
      } catch {
        // Already cut off from the extension.
      }
      notifyPort = null;
    }

    // Persistent port for receiving notifications (revocations, provider
    // updates) from background. They carry a session key, so the background
    // only sends this frame the ones for sessions of its own origin.
    //
    // The port closes whenever the background service worker shuts down
    // (after ~30 s idle in MV3), so it is reopened, but only while an SDK in
    // this frame listens: reopening it in every frame of every tab would keep
    // waking the worker. The background needs no message to register a
    // port; it keys notifications by the port's sender origin.
    function forwardNotification(msg: unknown) {
      // Push to registered SDK notification ports (secure channel)
      for (const port of notifyPorts) {
        try {
          port.postMessage(msg);
        } catch {
          notifyPorts.delete(port);
        }
      }
      // Also dispatch CustomEvent for backwards compat with old SDK versions
      document.dispatchEvent(
        new CustomEvent('byoky-message', { detail: msg }),
      );
    }

    // After an extension update or reload this script lives on in the page
    // but is cut off: runtime.id goes away and connect() throws.
    function extensionAlive(): boolean {
      try {
        return !!browser.runtime?.id;
      } catch {
        return false;
      }
    }

    // The keepalive timer of each port that waits on the background.
    const keepalives = new Map<Runtime.Port, ReturnType<typeof setInterval>>();

    /** Ping `port` every KEEPALIVE_MS until stopKeepalive(port); the background ignores the pings. */
    function keepAlive(port: Runtime.Port) {
      keepalives.set(port, setInterval(() => {
        try {
          port.postMessage({ type: 'BYOKY_KEEPALIVE' });
        } catch {
          // The port closed under us.
          stopKeepalive(port);
        }
      }, KEEPALIVE_MS));
    }

    function stopKeepalive(port: Runtime.Port) {
      clearInterval(keepalives.get(port));
      keepalives.delete(port);
    }

    // A port to the background, or null once this script is cut off. The
    // caller then answers the page at once: Chrome doesn't re-inject
    // content scripts on update, so otherwise every call in an open tab
    // would hang until the SDK's timeout and end in a generic error.
    function connectToBackground(name: string): Runtime.Port | null {
      if (!extensionAlive()) return null;
      try {
        return browser.runtime.connect({ name });
      } catch {
        return null;
      }
    }

    function connectNotifyPort() {
      notifyRetryTimer = null;
      const port = connectToBackground('byoky-notify');
      if (!port) {
        announceWalletReloaded();
        return;
      }
      notifyPort = port;
      const connectedAt = Date.now();
      port.onMessage.addListener(forwardNotification);
      port.onDisconnect.addListener(() => {
        notifyPort = null;
        // Chrome usually reports the drop while runtime.id is still set, so
        // a reload mostly shows up only when the reopen fails (above).
        if (!extensionAlive()) {
          announceWalletReloaded();
          return;
        }
        if (Date.now() - connectedAt >= NOTIFY_STABLE_MS) notifyRetryMs = NOTIFY_RETRY_MIN_MS;
        scheduleNotifyReconnect();
      });
    }

    function scheduleNotifyReconnect() {
      if (notifyPort || notifyRetryTimer || notifyPorts.size === 0) return;
      if (!extensionAlive()) {
        announceWalletReloaded();
        return;
      }
      notifyRetryTimer = setTimeout(connectNotifyPort, notifyRetryMs);
      notifyRetryMs = Math.min(notifyRetryMs * 2, NOTIFY_RETRY_MAX_MS);
    }

    // Byoky was updated or reloaded, so the sessions of the SDKs in this
    // frame are gone. Like a proxy request that can't open its port, this
    // counts a notify port that can't be opened as cut off. Each SDK ends
    // its session and hands its port back (BYOKY_UNREGISTER_NOTIFY).
    function announceWalletReloaded() {
      if (notifyPorts.size === 0) return;
      forwardNotification({ type: 'BYOKY_WALLET_RELOADED' });
    }

    connectNotifyPort();
  },
});
