"use client";

import { useCallback, useEffect, useState } from "react";
import { Clock } from "lucide-react";
import { cancelScheduled, listScheduled, type ScheduledText } from "@/lib/api";
import { formatThreadTimestamp } from "@/lib/format";
import { useToast } from "@/components/ios/Toast";
import { useApp } from "@/features/app/AppProvider";

/** Fired after a text is scheduled here, so the conversation shows it at once. */
export const SCHEDULED_EVENT = "app:scheduled";

/** Texts of this conversation that wait for their time, below the sent ones. */
export function ScheduledBubbles({ onShown }: { onShown?: () => void }) {
    const { session, activeThreadId, messagesByThread } = useApp();
    const token = session?.pairToken;
    const toast = useToast();
    const [items, setItems] = useState<ScheduledText[]>([]);
    // One leaves the list when it is sent, which adds a message here.
    const sent = activeThreadId ? (messagesByThread[activeThreadId]?.length ?? 0) : 0;

    const load = useCallback(async () => {
        if (!token || !activeThreadId) return;
        try {
            const r = await listScheduled(token);
            setItems(r.scheduled.filter((s) => s.threadId === activeThreadId));
        } catch {
            // Keeps what is shown; the next message or event tries again.
        }
    }, [token, activeThreadId]);

    useEffect(() => {
        void load();
        window.addEventListener(SCHEDULED_EVENT, load);
        return () => window.removeEventListener(SCHEDULED_EVENT, load);
    }, [load, sent]);

    const count = items.length;
    useEffect(() => {
        if (count) onShown?.();
    }, [count, onShown]);

    const cancel = async (id: string) => {
        if (!token) return;
        try {
            await cancelScheduled(token, id);
            setItems((l) => l.filter((s) => s.id !== id));
        } catch (e) {
            toast({
                title: "Couldn't Cancel",
                body: e instanceof Error ? e.message : undefined,
                tone: "error",
            });
            void load();
        }
    };

    if (!count) return null;
    return (
        <ul
            aria-label="Scheduled texts"
            className="mx-auto flex max-w-[var(--thread-max)] flex-col gap-3 px-4 pt-4"
        >
            {items.map((s) => {
                const t = formatFuture(s.sendAt);
                return (
                    <li key={s.id} className="flex flex-col items-end gap-1">
                        <span className="text-caption-1 text-label-2 flex items-center gap-1 px-1">
                            <Clock aria-hidden className="size-3" strokeWidth={2.4} />
                            {t}
                        </span>
                        <p
                            dir="auto"
                            className="text-body border-tint text-tint max-w-[75%] rounded-[20px] border-[1.5px] border-dashed px-3.5 py-2 break-words whitespace-pre-wrap"
                        >
                            {s.body}
                        </p>
                        <button
                            type="button"
                            onClick={() => void cancel(s.id)}
                            className="tap text-footnote text-red relative px-1 font-medium before:absolute before:-inset-3 before:content-[''] active:opacity-50"
                        >
                            Cancel
                        </button>
                    </li>
                );
            })}
        </ul>
    );
}

function formatFuture(ts: number): string {
    const day = new Date(ts).toDateString();
    const now = new Date();
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    // formatThreadTimestamp only knows past days by name.
    if (day === tomorrow.toDateString()) {
        return `Tomorrow ${new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(ts)}`;
    }
    if (day === now.toDateString()) {
        const t = formatThreadTimestamp(ts);
        return `${t.day} ${t.time}`;
    }
    return new Intl.DateTimeFormat(undefined, {
        weekday: "short",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
    }).format(ts);
}
