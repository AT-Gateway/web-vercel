// Service worker: push notifications and (in production) the offline app shell.

// ---------------- offline app shell ----------------
// Enabled only when registered as /sw.js?cache=1 (production; see src/lib/sw.ts).
// Bump VERSION to drop every cache from older workers.
const CACHING = new URL(self.location.href).searchParams.get("cache") === "1";
const VERSION = "v7";
const SHELL_CACHE = `shell-${VERSION}`;
const STATIC_CACHE = `static-${VERSION}`;
const PRECACHE = [
    "/",
    "/icon.svg",
    "/icon-192.png",
    "/icon-512.png",
    "/apple-touch-icon.png",
    "/favicon.svg?v=2",
    "/notice-text.png",
    "/notice-code.png",
    "/notice-missed.png",
    "/notice-status.png",
    "/loading.svg",
    "/loading-under.webp",
    "/loading-shade.webp",
    "/loading-over.webp",
    "/manifest.webmanifest",
];

self.addEventListener("install", (event) => {
    if (CACHING) {
        event.waitUntil(
            caches
                .open(SHELL_CACHE)
                .then((c) => c.addAll(PRECACHE))
                .catch(() => {})
        );
    }
    self.skipWaiting();
});

self.addEventListener("activate", (event) => {
    event.waitUntil(
        caches
            .keys()
            .then((keys) =>
                Promise.all(
                    keys
                        .filter(
                            (k) => !CACHING || (k !== SHELL_CACHE && k !== STATIC_CACHE)
                        )
                        .map((k) => caches.delete(k))
                )
            )
            .then(() => self.clients.claim())
    );
});

self.addEventListener("fetch", (event) => {
    if (!CACHING) return;
    const req = event.request;
    if (req.method !== "GET") return;
    const url = new URL(req.url);
    if (url.origin !== self.location.origin) return;
    // Live data is never cached.
    if (url.pathname.startsWith("/api/")) return;

    // App launches/reloads: network first, cached shell only when offline.
    if (req.mode === "navigate") {
        event.respondWith(navigationResponse(event));
        return;
    }

    // Hashed build assets never change: cache first.
    if (url.pathname.startsWith("/_next/static/")) {
        event.respondWith(cacheFirst(req));
        return;
    }

    // Icons, launch images, manifest: serve cached, refresh in the background.
    if (
        /^\/(icon|apple-touch-icon|favicon|badge|loading|link|notice|splash\/|manifest\.webmanifest)/.test(
            url.pathname
        )
    ) {
        event.respondWith(staleWhileRevalidate(event, req));
    }
});

/** The build files a page needs to start. */
function buildFiles(html) {
    return [...new Set(html.match(/\/_next\/static\/[^"'\\\s)<>]+\.(?:js|css)/g) || [])];
}

/**
 * The page is a single client-rendered shell, so the one from last time opens the app at
 * once and the new one is fetched meanwhile for the next launch. Only when every build
 * file it needs is here too: a newer deploy may have removed them from the server.
 * (The app itself notices a new version and offers to reload.)
 */
async function navigationResponse(event) {
    const shell = await caches.open(SHELL_CACHE);
    const files = await caches.open(STATIC_CACHE);
    const cached = await shell.match("/").catch(() => undefined);

    // A reload asks for the newest version.
    if (cached && event.request.cache !== "reload" && event.request.cache !== "no-cache") {
        const needed = buildFiles(await cached.clone().text());
        const have = await Promise.all(needed.map((f) => files.match(f)));
        if (needed.length && have.every(Boolean)) {
            event.waitUntil(updateShell(shell, files).catch(() => {}));
            return cached;
        }
    }
    try {
        const res = await fetch(event.request);
        // From the next launch on it opens at once.
        if (res.ok) event.waitUntil(keepShell(shell, files, res.clone()).catch(() => {}));
        return res;
    } catch {
        if (cached) return cached;
        throw new Error("offline and no cached app shell");
    }
}

async function updateShell(shell, files) {
    const res = await fetch("/", { cache: "no-cache" });
    if (res.ok) await keepShell(shell, files, res);
}

/**
 * Puts the newest page in place, after its build files, so it can always start. All of
 * them: the page also names one for old browsers that this one never asks for.
 */
async function keepShell(shell, files, res) {
    const needed = buildFiles(await res.clone().text());
    if (!needed.length) return;
    await Promise.all(
        needed.map(async (f) => {
            if (await files.match(f)) return;
            const file = await fetch(f);
            if (!file.ok) throw new Error(`missing ${f}`);
            await files.put(f, file);
        })
    );
    const before = await shell.match("/");
    const old = before ? buildFiles(await before.text()) : [];
    await shell.put("/", res);

    // Files of builds before the one that is open now. Fonts and pictures stay.
    const inUse = new Set([...needed, ...old]);
    for (const req of await files.keys()) {
        const { pathname } = new URL(req.url);
        if (/\.(js|css)$/.test(pathname) && !inUse.has(pathname)) await files.delete(req);
    }
}

async function cacheFirst(req) {
    const cache = await caches.open(STATIC_CACHE);
    const hit = await cache.match(req);
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
}

async function staleWhileRevalidate(event, req) {
    const cache = await caches.open(SHELL_CACHE);
    const hit = await cache.match(req);
    const refresh = fetch(req)
        .then((res) => {
            if (res.ok) cache.put(req, res.clone());
            return res;
        })
        .catch(() => hit);
    if (hit) {
        event.waitUntil(refresh);
        return hit;
    }
    return refresh;
}

// ---------------- notifications ----------------

/** Lines kept when several texts from one conversation share a notification. */
const MAX_LINES = 5;

/**
 * The notification the server described (src/server/services/notify.ts). Safari 18.4+
 * parses the message itself and hands it over as `event.notification`, with no data;
 * every other browser passes the JSON. null = nothing readable.
 */
function readPush(event) {
    let msg = null;
    try {
        msg = event.data ? event.data.json() : null;
    } catch {
        msg = null;
    }
    if (msg && msg.notification) return msg.notification;
    const proposed = event.notification;
    if (proposed && proposed.title) {
        return {
            title: proposed.title,
            body: proposed.body,
            tag: proposed.tag,
            timestamp: proposed.timestamp,
            data: proposed.data,
        };
    }
    return null;
}

self.addEventListener("push", (event) => {
    const note = readPush(event);
    // Showing nothing here makes Safari fall back to the server's own version.
    if (!note) return;
    event.waitUntil(showPush(note));
});

async function showPush(note) {
    const data = note.data || {};
    const { kind = "message", threadId = null, code = null, hidden = false } = data;

    // Every open window refreshes now instead of waiting for its polling loop.
    const wins = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
    });
    wins.forEach((c) =>
        c.postMessage({ type: kind === "call" ? "calls" : "sms", threadId })
    );

    // Already looking at this conversation: still show the notification (iOS revokes
    // push permission after pushes that show nothing), but quietly.
    const viewing =
        kind === "message" &&
        Boolean(threadId) &&
        wins.some((c) => {
            if (c.visibilityState !== "visible" || !c.focused) return false;
            try {
                return new URL(c.url).searchParams.get("tid") === threadId;
            } catch {
                return false;
            }
        });

    // Several texts from one person: one notification that keeps the earlier lines,
    // instead of the last text silently replacing the others.
    let title = note.title;
    let body = note.body || "";
    let lines = [body];
    let count = 1;
    if (kind === "message" && note.tag && !viewing) {
        const shown = await self.registration
            .getNotifications({ tag: note.tag })
            .catch(() => []);
        const before = shown.map((n) => n.data).find((d) => d && Array.isArray(d.lines));
        // The push service may deliver the same text twice.
        if (before && !(data.id && before.id === data.id)) {
            lines = [...before.lines, body].slice(-MAX_LINES);
            count = (before.count || before.lines.length) + 1;
        } else if (before) {
            lines = before.lines;
            count = before.count || 1;
        }
        if (count > 1) {
            if (hidden) body = `${count} new messages`;
            else if (!code) body = lines.join("\n");
            if (!code) title = `${note.title} (${count})`;
        }
    }

    await self.registration.showNotification(title, {
        body,
        tag: note.tag || undefined,
        renotify: Boolean(note.tag) && !viewing,
        silent: viewing,
        dir: "auto",
        // Beside the text on Android and computers; iOS always shows the app's own icon.
        icon: `/notice-${code ? "code" : kind === "call" ? "missed" : kind === "test" ? "status" : "text"}.png`,
        badge: "/badge-96.png",
        timestamp: note.timestamp || Date.now(),
        // Android and desktop: a call or a code stays up until it is dealt with.
        requireInteraction: (kind === "call" || Boolean(code)) && !viewing,
        vibrate: kind === "call" ? [400, 200, 400, 200, 400] : undefined,
        // Action buttons show on Android and desktop; iOS uses the plain tap.
        actions: code && !hidden ? [{ action: "copy-code", title: `Copy ${code}` }] : [],
        data: { ...data, lines, count },
    });

    // The server keeps Telegram ready until it hears that this one was shown.
    if (data.receipt) {
        await fetch("/api/push/shown", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ receipt: data.receipt }),
            keepalive: true,
        }).catch(() => {});
    }

    // Home-screen badge: unread conversations and missed calls, counted by the server.
    if (typeof data.unread === "number" && self.navigator.setAppBadge) {
        await self.navigator.setAppBadge(data.unread).catch(() => {});
    }
}

// Tapping a notification (or its "Copy" action) opens the right screen. Service
// workers can't use the clipboard, so a verification code travels in the URL
// (?code=) and the app copies it (see AppProvider).
self.addEventListener("notificationclick", (event) => {
    const data = event.notification?.data || {};
    // `url` was used by notifications shown before this version.
    const path = data.path || data.url || "/";
    event.notification.close();
    const target = data.code
        ? `${path}${path.includes("?") ? "&" : "?"}code=${encodeURIComponent(data.code)}`
        : path;

    event.waitUntil(
        self.clients
            .matchAll({ type: "window", includeUncontrolled: true })
            .then((list) => {
                // Prefer the window the user is looking at, not merely the first one.
                const client =
                    list.find((c) => c.focused) ||
                    list.find((c) => c.visibilityState === "visible") ||
                    list[0];
                if (client) {
                    // Hand off to the running app: no reload, it navigates in place.
                    client.postMessage({ type: "open-url", url: target });
                    return client.focus();
                }
                return self.clients.openWindow(target);
            })
    );
});

// The browser rotated or expired the push subscription: subscribe again with the same
// VAPID key, then let open windows re-register it with the server (AppProvider).
// WebKit never fires this; the app's launch resync covers iOS.
self.addEventListener("pushsubscriptionchange", (event) => {
    event.waitUntil(
        (async () => {
            try {
                const opts = event.oldSubscription && event.oldSubscription.options;
                if (opts && opts.applicationServerKey) {
                    const next =
                        event.newSubscription ||
                        (await self.registration.pushManager.subscribe({
                            userVisibleOnly: true,
                            applicationServerKey: opts.applicationServerKey,
                        }));
                    await fetch("/api/push/rotate", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                            oldEndpoint: event.oldSubscription.endpoint,
                            subscription: next,
                        }),
                    });
                }
            } catch {
                // The app resubscribes from scratch on the next resync.
            }
            const wins = await self.clients.matchAll({
                type: "window",
                includeUncontrolled: true,
            });
            wins.forEach((c) => c.postMessage({ type: "push-resync" }));
        })()
    );
});
