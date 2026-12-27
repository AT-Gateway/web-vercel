import type { Call } from "@/lib/api";
import { showNumber } from "@/lib/phoneNumber";

/** A call still marked "ringing" after this was never closed off by the phone. */
const RING_MAX_MS = 75_000;

export function isRinging(c: Call): boolean {
    return c.state === "ringing" && Date.now() - c.startedAt < RING_MAX_MS;
}

export function callerName(c: Call): string {
    return c.peerName || showNumber(c.peer) || "Hidden Number";
}

export const CALL_LABEL: Record<Call["state"], string> = {
    ringing: "Ringing",
    answered: "Incoming",
    missed: "Missed",
    declined: "Declined",
    outgoing: "Outgoing",
};

export type CallGroup = { latest: Call; count: number };

/** Calls in a row with the same person become one line, missed ones apart, as in Phone. */
export function groupCalls(calls: Call[]): CallGroup[] {
    const out: CallGroup[] = [];
    for (const c of calls) {
        const last = out[out.length - 1];
        if (
            last &&
            c.peer &&
            last.latest.threadId === c.threadId &&
            (last.latest.state === "missed") === (c.state === "missed")
        )
            last.count++;
        else out.push({ latest: c, count: 1 });
    }
    return out;
}
