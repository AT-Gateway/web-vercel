/**
 * Service worker script URL. Production builds enable offline caching of the
 * app shell (`?cache=1`); dev keeps it off so hot reload never serves stale chunks.
 * Every registration must use this URL — a different URL replaces the worker.
 */
export const SW_URL = process.env.NODE_ENV === "production" ? "/sw.js?cache=1" : "/sw.js";

/** Reloads into the newest version. The worker opens the app with the page from last time, so that goes first. */
export async function reloadFresh() {
    try {
        for (const key of await caches.keys()) {
            if (key.startsWith("shell-")) await (await caches.open(key)).delete("/");
        }
    } catch {
        // No caches here; a plain reload does it.
    }
    location.reload();
}
