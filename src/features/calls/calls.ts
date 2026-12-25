import type { Call } from "@/lib/api";

/** A call still marked "ringing" after this was never closed off by the phone. */
const RING_MAX_MS = 75_000;

export function isRinging(c: Call): boolean {
    return c.state === "ringing" && Date.now() - c.startedAt < RING_MAX_MS;
}

export function callerName(c: Call): string {
    return c.peerName || c.peer || "Hidden Number";
}
