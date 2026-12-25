"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
    Copy,
    Grid3x3,
    MessageCircle,
    Phone,
    PhoneIncoming,
    PhoneMissed,
    PhoneOff,
    PhoneOutgoing,
    WifiOff,
} from "lucide-react";
import { type Call, listCalls } from "@/lib/api";
import { formatListDate, formatTime } from "@/lib/format";
import { simLabel } from "@/lib/sim";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ios/Avatar";
import { Button, IconButton } from "@/components/ios/Button";
import { ContentUnavailable } from "@/components/ios/ContentUnavailable";
import { SegmentedControl } from "@/components/ios/SegmentedControl";
import { Menu } from "@/components/ios/Menu";
import { Screen } from "@/components/ios/Screen";
import { Spinner } from "@/components/ios/Spinner";
import { useToast } from "@/components/ios/Toast";
import { useApp } from "@/features/app/AppProvider";
import { RingingCard } from "@/features/calls/RingingCard";
import { callerName, isRinging } from "@/features/calls/calls";

const PAGE = 50;
const POLL_MS = 4_000;

const KIND: Record<Call["state"], { label: string; Icon: typeof Phone }> = {
    ringing: { label: "Ringing", Icon: PhoneIncoming },
    answered: { label: "Incoming", Icon: PhoneIncoming },
    missed: { label: "Missed", Icon: PhoneMissed },
    declined: { label: "Declined", Icon: PhoneOff },
    outgoing: { label: "Outgoing", Icon: PhoneOutgoing },
};

function formatDuration(s: number): string {
    if (s < 60) return `${s} sec`;
    const m = Math.floor(s / 60);
    return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** The Calls tab. */
export function CallsScreen({
    active,
    onKeypad,
}: {
    active: boolean;
    /** Opens the keypad, with a number filled in when calling someone back. */
    onKeypad: (number?: string) => void;
}) {
    const { session, openThread, seeCalls } = useApp();
    const toast = useToast();
    const [calls, setCalls] = useState<Call[] | null>(null);
    const [error, setError] = useState(false);
    const [filter, setFilter] = useState<"all" | "missed">("all");
    const [more, setMore] = useState(false);
    const [loadingMore, setLoadingMore] = useState(false);
    const token = session?.pairToken;
    // Calls that were new when they were first shown keep their dot.
    const fresh = useRef(new Set<string>());

    const load = useCallback(async () => {
        if (!token) return;
        try {
            const r = await listCalls(token, { limit: PAGE });
            r.calls.forEach((c) => {
                if (c.state === "missed" && !c.seen) fresh.current.add(c.id);
            });
            setCalls((prev) => {
                if (!prev) {
                    setMore(r.calls.length === PAGE);
                    return r.calls;
                }
                // Keep the earlier pages that were loaded.
                const ids = new Set(r.calls.map((c) => c.id));
                const oldest = r.calls[r.calls.length - 1]?.startedAt ?? 0;
                return [
                    ...r.calls,
                    ...prev.filter((c) => !ids.has(c.id) && c.startedAt < oldest),
                ];
            });
            setError(false);
            if (r.calls.some((c) => c.state === "missed" && !c.seen)) void seeCalls();
        } catch {
            setError(true);
        }
    }, [token, seeCalls]);

    useEffect(() => {
        if (!active) return;
        void load();
        const t = window.setInterval(() => {
            if (document.visibilityState === "visible") void load();
        }, POLL_MS);
        const onCalls = () => void load();
        window.addEventListener("app:calls", onCalls);
        return () => {
            window.clearInterval(t);
            window.removeEventListener("app:calls", onCalls);
        };
    }, [load, active]);

    const loadMore = async () => {
        const last = calls?.[calls.length - 1];
        if (!token || !last) return;
        setLoadingMore(true);
        try {
            const r = await listCalls(token, { limit: PAGE, before: last.startedAt });
            setCalls((prev) => [...(prev ?? []), ...r.calls]);
            setMore(r.calls.length === PAGE);
        } catch {
            // The button stays; tapping it again retries.
        } finally {
            setLoadingMore(false);
        }
    };

    const copy = async (number: string) => {
        try {
            await navigator.clipboard.writeText(number);
            toast({ title: "Number Copied", tone: "success" });
        } catch {
            toast({ title: "Couldn't Copy", tone: "error" });
        }
    };

    const ringing = calls?.find((c) => isRinging(c)) ?? null;
    const list = (calls ?? []).filter(
        (c) => c !== ringing && (filter === "all" || c.state === "missed")
    );

    return (
        <>
            <Screen
                title="Calls"
                center={
                    <div className="glass w-[176px] rounded-full">
                        <SegmentedControl
                            label="Which calls"
                            value={filter}
                            onChange={setFilter}
                            segments={[
                                { value: "all", label: "All" },
                                { value: "missed", label: "Missed" },
                            ]}
                        />
                    </div>
                }
                trailing={
                    <IconButton
                        label="Keypad"
                        icon={<Grid3x3 />}
                        onClick={() => onKeypad()}
                    />
                }
            >
                <div className="px-4">
                    {ringing ? <RingingCard call={ringing} onDone={load} /> : null}
                    {calls === null ? (
                        error ? (
                            <ContentUnavailable
                                className="pt-16"
                                icon={<WifiOff />}
                                title="Can't Load Calls"
                                description="Check your connection."
                                actions={
                                    <Button variant="gray" onClick={() => void load()}>
                                        Try Again
                                    </Button>
                                }
                            />
                        ) : (
                            <div className="flex justify-center py-10">
                                <Spinner />
                            </div>
                        )
                    ) : calls.length === 0 ? (
                        <ContentUnavailable
                            className="pt-16"
                            icon={<Phone />}
                            title="No Calls Yet"
                            description="Calls on your Android phone will show up here. This needs version 1.2 or later of its gateway app."
                        />
                    ) : (
                        <>
                            {list.length === 0 ? (
                                <p className="text-callout text-label-2 py-10 text-center">
                                    {filter === "missed"
                                        ? "No missed calls"
                                        : "No other calls"}
                                </p>
                            ) : (
                                <ul className="-mx-4">
                                    {list.map((c) => (
                                        <CallRow
                                            key={c.id}
                                            call={c}
                                            fresh={fresh.current.has(c.id)}
                                            onCall={() => onKeypad(c.peer)}
                                            onMessage={() =>
                                                openThread({
                                                    threadId: c.threadId,
                                                    peer: c.peer,
                                                    name: c.peerName,
                                                })
                                            }
                                            onCopy={() => void copy(c.peer)}
                                        />
                                    ))}
                                </ul>
                            )}
                            {more ? (
                                <div className="flex justify-center py-5">
                                    <Button
                                        variant="gray"
                                        size="sm"
                                        loading={loadingMore}
                                        onClick={loadMore}
                                    >
                                        Show Earlier Calls
                                    </Button>
                                </div>
                            ) : (
                                <div className="h-6" />
                            )}
                        </>
                    )}
                </div>
            </Screen>
        </>
    );
}

function CallRow({
    call: c,
    fresh,
    onCall,
    onMessage,
    onCopy,
}: {
    call: Call;
    fresh: boolean;
    onCall: () => void;
    onMessage: () => void;
    onCopy: () => void;
}) {
    const { label, Icon } = KIND[c.state];
    const missed = c.state === "missed";
    const day = formatListDate(c.startedAt);
    const time = formatTime(c.startedAt);
    const name = callerName(c);
    const { phoneSims } = useApp();
    // Just the number: the carrier's name doesn't fit beside the rest.
    const sim = phoneSims.length > 1 ? simLabel(c.simSlotIndex) : null;

    const row = (
        <button
            type="button"
            disabled={!c.peer}
            aria-label={[
                name,
                label,
                c.durationS ? formatDuration(c.durationS) : null,
                sim,
                day,
                fresh ? "new" : null,
            ]
                .filter(Boolean)
                .join(", ")}
            className="tap cell-press flex w-full min-w-0 items-center gap-3 pl-4 text-left disabled:cursor-default"
        >
            <Avatar name={c.peerName} size={46} />
            <span className="border-separator flex min-w-0 flex-1 items-center gap-2 border-b-[0.5px] py-2.5 pr-4 group-last/row:border-b-0">
                <span className="flex min-w-0 flex-1 flex-col">
                    <span
                        dir="auto"
                        className={cn("text-headline truncate", missed && "text-red")}
                    >
                        {name}
                        {fresh ? (
                            <span className="bg-tint ml-1.5 inline-block size-2 rounded-full align-middle" />
                        ) : null}
                    </span>
                    <span className="text-subhead text-label-2 flex min-w-0 items-center gap-1">
                        <Icon
                            aria-hidden
                            className="size-3.5 shrink-0"
                            strokeWidth={2.2}
                        />
                        <span className="truncate">
                            {label}
                            {c.durationS ? ` · ${formatDuration(c.durationS)}` : ""}
                            {day === time ? "" : ` · ${time}`}
                            {sim ? ` · ${sim}` : ""}
                        </span>
                    </span>
                </span>
                <span className="text-subhead text-label-2 shrink-0">{day}</span>
            </span>
        </button>
    );

    return (
        <li className="group/row">
            {c.peer ? (
                <Menu
                    label={`Actions for ${name}`}
                    align="center"
                    sections={[
                        [
                            {
                                label: "Message",
                                icon: <MessageCircle />,
                                onSelect: onMessage,
                            },
                            {
                                label: "Call from Phone",
                                icon: <Phone />,
                                onSelect: onCall,
                            },
                            { label: "Copy Number", icon: <Copy />, onSelect: onCopy },
                        ],
                    ]}
                    trigger={row}
                />
            ) : (
                row
            )}
        </li>
    );
}
