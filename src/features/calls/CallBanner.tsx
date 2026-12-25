"use client";

import { useCallback, useEffect, useState } from "react";
import { X } from "lucide-react";
import { type Call, listCalls } from "@/lib/api";
import { IconButton } from "@/components/ios/Button";
import { useApp } from "@/features/app/AppProvider";
import { RingingCard } from "@/features/calls/RingingCard";
import { isRinging } from "@/features/calls/calls";

/** While a call is on screen, how often to check whether it is still ringing. */
const WATCH_MS = 2_500;

/**
 * Drops in over any screen while the phone is ringing. It wakes on a push or when the
 * app comes to the front, and polls only while a call is actually ringing.
 */
export function CallBanner({ hidden }: { hidden: boolean }) {
    const { session, refreshConversations } = useApp();
    const token = session?.pairToken;
    const [call, setCall] = useState<Call | null>(null);
    const [dismissed, setDismissed] = useState<string | null>(null);

    const check = useCallback(async () => {
        if (!token) return;
        try {
            const r = await listCalls(token, { limit: 3 });
            setCall(r.calls.find((c) => isRinging(c)) ?? null);
        } catch {
            // Try again on the next wake-up.
        }
    }, [token]);

    useEffect(() => {
        void check();
        const wake = () => {
            if (document.visibilityState === "visible") void check();
        };
        window.addEventListener("app:calls", wake);
        document.addEventListener("visibilitychange", wake);
        return () => {
            window.removeEventListener("app:calls", wake);
            document.removeEventListener("visibilitychange", wake);
        };
    }, [check]);

    const id = call?.id;
    useEffect(() => {
        if (!id) return;
        const t = window.setInterval(() => void check(), WATCH_MS);
        return () => {
            window.clearInterval(t);
            // The call ended: the missed-call count may have changed.
            void refreshConversations({ background: true });
        };
    }, [id, check, refreshConversations]);

    if (!call || hidden || dismissed === call.id) return null;
    return (
        <div className="animate-banner-in pointer-events-none fixed inset-x-0 top-0 z-[60] flex justify-center px-3 pt-[calc(var(--safe-top)+8px)]">
            <div className="pointer-events-auto relative w-full max-w-[440px]">
                <RingingCard
                    call={call}
                    onDone={() => void check()}
                    className="glass-strong pt-5"
                />
                <IconButton
                    label="Hide"
                    size="sm"
                    variant="gray"
                    icon={<X strokeWidth={2.4} />}
                    onClick={() => setDismissed(call.id)}
                    className="absolute -top-1 -right-1"
                />
            </div>
        </div>
    );
}
