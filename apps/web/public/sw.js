/* MoneRekho service worker: plain JS, no build step. Served with no-cache headers (see next.config.ts). */

const ORIGIN = self.location.origin;
const DEFAULTS = { title: "MoneRekho", body: "You have a new notification", url: "/" };

/** Click targets: this hub (any path) or an https URL. Anything else falls back to the hub home. */
function safeUrl(raw) {
  try {
    const u = new URL(raw, ORIGIN);
    const ok = u.origin === ORIGIN || u.protocol === "https:" || u.hostname === "localhost";
    if (ok) return u.href;
  } catch {
    /* fall through */
  }
  return ORIGIN + "/";
}

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    try {
      data = { body: event.data.text() };
    } catch {
      data = {};
    }
  }
  const title = (typeof data.title === "string" && data.title) || DEFAULTS.title;
  const options = {
    body: (typeof data.body === "string" && data.body) || DEFAULTS.body,
    icon: "/icons/icon-192.png",
    badge: "/icons/badge-96.png",
    data: { url: safeUrl(data.url || DEFAULTS.url), id: data.id || null },
  };
  if (typeof data.app === "string" && data.app) options.subtitle = data.app;
  if (typeof data.tag === "string" && data.tag) {
    options.tag = data.tag;
    options.renotify = true;
  }

  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, options),
      // Let any open hub tab refresh its inbox live.
      self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
        list.forEach((c) => c.postMessage({ type: "push-received", id: data.id || null }));
      }),
    ]),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = safeUrl((event.notification.data && event.notification.data.url) || "/");
  event.waitUntil(
    (async () => {
      const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const sameOrigin = new URL(target).origin === ORIGIN;
      if (sameOrigin) {
        for (const c of list) {
          if (new URL(c.url).origin === ORIGIN && "focus" in c) {
            await c.focus();
            if (c.url !== target && "navigate" in c) await c.navigate(target).catch(() => {});
            return;
          }
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});

// Subscriptions can be rotated by the browser; the hub client page re-syncs on every load
// (it holds the device token, which the worker cannot read), so nothing to do here.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      list.forEach((c) => c.postMessage({ type: "resync" }));
    }),
  );
});
