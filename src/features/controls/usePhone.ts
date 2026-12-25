"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type PhoneCommand, phoneInfo, type PhoneRes, runPhoneCommand } from "@/lib/api";
import type { ControlKey, ControlValues } from "@/lib/controls";
import { useToast } from "@/components/ios/Toast";
import { useApp } from "@/features/app/AppProvider";

const POLL_MS = 2_000;
/** The phone polls every few seconds; this long without a word means it's offline. */
const OFFLINE_MS = 3 * 60_000;

export type Phone = ReturnType<typeof usePhone>;

/** Where on the phone each kind of access is switched on. */
const WHERE: Record<string, string> = {
    settings: "Screen settings",
    dnd: "Do Not Disturb",
    notifications: "Notifications",
    location: "Location",
    lock: "Lock the screen",
    hotspot: "Screen settings",
};

/** Android keeps these two from apps; a small program started over USB does them. */
const NEEDS_HELPER = new Set(["mobileData", "networkMode"]);
export const HELPER_NOTE =
    "Android protects mobile data and the network type. They work after the network helper was started from your Mac, once after each restart of the phone.";

/**
 * The phone's live state and everything it can be asked to do. A changed switch or
 * slider shows its new place at once, and follows the phone again when it has answered.
 */
export function usePhone(active: boolean) {
    const { session } = useApp();
    const toast = useToast();
    const token = session?.pairToken;
    const [info, setInfo] = useState<PhoneRes | null>(null);
    const [loadedAt, setLoadedAt] = useState(0);
    const [error, setError] = useState(false);
    const [running, setRunning] = useState<ReadonlySet<string>>(new Set());
    const [wanted, setWanted] = useState<Partial<ControlValues>>({});
    /** Per setting: the value being sent, and the one to send after it. */
    const queue = useRef(new Map<ControlKey, { next?: ControlValues[ControlKey] }>());
    const alive = useRef(new AbortController());

    const load = useCallback(async () => {
        if (!token) return;
        try {
            const r = await phoneInfo(token, { live: true });
            setInfo(r);
            setLoadedAt(Date.now());
            setError(false);
        } catch {
            setError(true);
        }
    }, [token]);

    useEffect(() => {
        if (!active) return;
        const tick = () => {
            if (document.visibilityState === "visible") void load();
        };
        tick();
        const t = window.setInterval(tick, POLL_MS);
        document.addEventListener("visibilitychange", tick);
        return () => {
            window.clearInterval(t);
            document.removeEventListener("visibilitychange", tick);
        };
    }, [active, load]);

    useEffect(() => {
        const ac = new AbortController();
        alive.current = ac;
        return () => ac.abort();
    }, []);

    const fail = useCallback(
        (e: unknown) => {
            if ((e as Error)?.name === "AbortError") return;
            toast({
                title: "The Phone Couldn't Do That",
                body: e instanceof Error ? e.message : undefined,
                tone: "error",
                duration: 6000,
            });
        },
        [toast]
    );

    /** Runs one action; undefined when it failed (already reported). */
    const run = useCallback(
        async (
            command: PhoneCommand,
            name: string = command.kind
        ): Promise<string | null | undefined> => {
            if (!token) return undefined;
            setRunning((s) => new Set(s).add(name));
            try {
                return await runPhoneCommand(token, command, alive.current.signal);
            } catch (e) {
                fail(e);
                return undefined;
            } finally {
                setRunning((s) => {
                    const next = new Set(s);
                    next.delete(name);
                    return next;
                });
            }
        },
        [token, fail]
    );

    const set = useCallback(
        async <K extends ControlKey>(key: K, value: ControlValues[K]) => {
            if (!token) return;
            setWanted((w) => ({ ...w, [key]: value }));
            const waiting = queue.current.get(key);
            if (waiting) {
                // Only where the slider ended up matters, not every step on the way.
                waiting.next = value;
                return;
            }
            const slot: { next?: ControlValues[ControlKey] } = {};
            queue.current.set(key, slot);
            let current: ControlValues[ControlKey] | undefined = value;
            try {
                while (current !== undefined) {
                    slot.next = undefined;
                    await runPhoneCommand(
                        token,
                        { kind: "set", key, value: current },
                        alive.current.signal
                    );
                    current = slot.next;
                }
                await load();
            } catch (e) {
                fail(e);
            } finally {
                queue.current.delete(key);
                setWanted((w) => {
                    const rest = { ...w };
                    delete rest[key];
                    return rest;
                });
            }
        },
        [token, load, fail]
    );

    const status = info?.status ?? null;
    const online = info?.idleMs != null && info.idleMs < OFFLINE_MS;
    const values = useMemo(
        () => ({ ...(status?.controls ?? {}), ...wanted }),
        [status?.controls, wanted]
    );

    /** False, with a pointer to the right switch, when the phone's owner hasn't allowed it. */
    const allowed = useCallback(
        (what: keyof NonNullable<NonNullable<PhoneRes["status"]>["can"]>) => {
            if (status?.can?.[what] !== false) return true;
            if (NEEDS_HELPER.has(what)) {
                toast({
                    title: "Start the Network Helper First",
                    body: "From your Mac, once after each restart of the phone.",
                    duration: 8000,
                });
                return false;
            }
            const where = WHERE[what];
            toast({
                title: where
                    ? "Allow It on the Phone First"
                    : "Not Possible on This Phone",
                body: where
                    ? `On the phone, open AT Gateway › Remote controls › ${where}.`
                    : "Its Android version doesn't let apps do this.",
                duration: 7000,
            });
            return false;
        },
        [status?.can, toast]
    );

    return {
        info,
        status,
        values,
        online,
        /** The gateway app is new enough to be controlled. */
        ready: Boolean(status?.controls),
        error,
        running,
        load,
        run,
        set,
        allowed,
        name: status?.model?.replace(/^Galaxy /, "") || "Phone",
        seenAt: info?.idleMs != null ? loadedAt - info.idleMs : null,
        statusAt: info?.statusAgeMs != null ? loadedAt - info.statusAgeMs : null,
    };
}
