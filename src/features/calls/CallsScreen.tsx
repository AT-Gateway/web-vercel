"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
    ArrowDownLeft,
    ArrowUpRight,
    Copy,
    Grid3x3,
    ListFilter,
    MessageCircle,
    Phone,
    PhoneMissed,
    StarOff,
    UserRound,
    UserRoundX,
    WifiOff,
} from "lucide-react";
import { type Call, listCalls } from "@/lib/api";
import { formatListDate, formatTime } from "@/lib/format";
import { simLabel } from "@/lib/sim";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ios/Avatar";
import { Button, GlassGroup, IconButton } from "@/components/ios/Button";
import { ContentUnavailable } from "@/components/ios/ContentUnavailable";
import { Menu, useContextMenu } from "@/components/ios/Menu";
import { Screen } from "@/components/ios/Screen";
import { Spinner } from "@/components/ios/Spinner";
import { useToast } from "@/components/ios/Toast";
import { useApp } from "@/features/app/AppProvider";
import { RingingCard } from "@/features/calls/RingingCard";
import { CALL_LABEL, callerName, groupCalls, isRinging } from "@/features/calls/calls";
import { toggleFavorite, useFavorites } from "@/features/contacts/favorites";
import { type Person, PersonSheet } from "@/features/contacts/PersonSheet";
import { type Favorite, loadCachedList, saveCachedList } from "@/lib/storage";

const PAGE = 50;
const POLL_MS = 4_000;

type Filter = "all" | "missed" | "unknown";

const FILTERS: Array<{ id: Filter; label: string; icon: React.ReactNode }> = [
    { id: "all", label: "Calls", icon: <Phone /> },
    { id: "missed", label: "Missed", icon: <PhoneMissed /> },
    { id: "unknown", label: "Unknown Callers", icon: <UserRoundX /> },
];

const matches = (c: Call, filter: Filter) =>
    filter === "all" || (filter === "missed" ? c.state === "missed" : !c.peerName);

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
    const { session, openThread, seeCalls, activeThreadId } = useApp();
    const favorites = useFavorites();
    const [person, setPerson] = useState<Person | null>(null);
    const toast = useToast();
    const [calls, setCalls] = useState<Call[] | null>(null);
    const [error, setError] = useState(false);
    const [filter, setFilter] = useState<Filter>("all");
    const [more, setMore] = useState(false);
    const [loadingMore, setLoadingMore] = useState(false);
    const token = session?.pairToken;
    const pairingId = session?.pairingId ?? "";

    // What was here last time, until the answer comes.
    useEffect(() => {
        const last = loadCachedList<Call>(pairingId, "calls");
        if (last) setCalls((prev) => prev ?? last);
    }, [pairingId]);

    const answered = useRef(false);
    const load = useCallback(async () => {
        if (!token) return;
        try {
            const r = await listCalls(token, { limit: PAGE });
            saveCachedList(pairingId, "calls", r.calls);
            const isFirst = !answered.current;
            answered.current = true;
            setCalls((prev) => {
                if (!prev || isFirst) {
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
    }, [token, pairingId, seeCalls]);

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

    // A chat opened from here (or a notification) covers this screen.
    useEffect(() => {
        if (activeThreadId || !active) setPerson(null);
    }, [activeThreadId, active]);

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
    const list = groupCalls(
        (calls ?? []).filter((c) => c !== ringing && matches(c, filter))
    );
    const title = FILTERS.find((f) => f.id === filter)!.label;
    const showsFavorites = filter === "all" && favorites.length > 0;

    return (
        <>
            <Screen
                title={title}
                trailing={
                    <GlassGroup>
                        <IconButton
                            label="Keypad"
                            icon={<Grid3x3 />}
                            variant="plain"
                            onClick={() => onKeypad()}
                        />
                        <Menu
                            label="Filter calls"
                            sections={[
                                FILTERS.map((f) => ({
                                    label: f.label,
                                    icon: f.icon,
                                    checked: filter === f.id,
                                    onSelect: () => setFilter(f.id),
                                })),
                            ]}
                            trigger={
                                <IconButton
                                    label="Filter"
                                    icon={<ListFilter strokeWidth={2.2} />}
                                    variant="plain"
                                    className={cn(filter !== "all" && "text-tint")}
                                />
                            }
                        />
                    </GlassGroup>
                }
            >
                <div className="px-4">
                    {ringing ? <RingingCard call={ringing} onDone={load} /> : null}
                    {showsFavorites ? (
                        <Favorites
                            people={favorites}
                            onCall={(f) => onKeypad(f.number)}
                            onDetails={(f) =>
                                setPerson({ name: f.name, numbers: [f.number] })
                            }
                            onMessage={(f) =>
                                openThread({ peer: f.number, name: f.name })
                            }
                        />
                    ) : null}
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
                                    {filter === "all" ? "No other calls" : `No ${title}`}
                                </p>
                            ) : (
                                <>
                                    {showsFavorites ? (
                                        <h2 className="text-subhead text-label-2 pt-3 pb-1 font-semibold">
                                            Recents
                                        </h2>
                                    ) : null}
                                    <ul className="-mx-4">
                                        {list.map(({ latest: c, count }) => (
                                            <CallRow
                                                key={c.id}
                                                call={c}
                                                count={count}
                                                onOpen={() =>
                                                    setPerson({
                                                        name: c.peerName,
                                                        numbers: [c.peer],
                                                    })
                                                }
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
                                </>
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
            <PersonSheet
                person={person}
                onClose={() => setPerson(null)}
                onCall={onKeypad}
                onSaved={() => void load()}
            />
        </>
    );
}

/** Large faces side by side: a tap calls, holding one shows the rest. */
function Favorites({
    people,
    ...actions
}: {
    people: Favorite[];
    onCall: (f: Favorite) => void;
    onDetails: (f: Favorite) => void;
    onMessage: (f: Favorite) => void;
}) {
    return (
        <section aria-label="Favorites" className="pb-3">
            <h2 className="text-subhead text-label-2 pb-2 font-semibold">Favorites</h2>
            <ul className="-mx-4 flex gap-3 overflow-x-auto px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {people.map((f) => (
                    <li key={f.number}>
                        <FavoriteFace person={f} {...actions} />
                    </li>
                ))}
            </ul>
        </section>
    );
}

function FavoriteFace({
    person: f,
    onCall,
    onDetails,
    onMessage,
}: {
    person: Favorite;
    onCall: (f: Favorite) => void;
    onDetails: (f: Favorite) => void;
    onMessage: (f: Favorite) => void;
}) {
    const menu = useContextMenu({
        label: `Actions for ${f.name}`,
        title: <bdi className="block truncate">{f.name}</bdi>,
        renderPreview: () => (
            <div className="flex h-full items-center justify-center">
                <Avatar name={f.name} size={72} />
            </div>
        ),
        sections: [
            [
                {
                    label: "Contact Details",
                    icon: <UserRound />,
                    onSelect: () => onDetails(f),
                },
                {
                    label: "Message",
                    icon: <MessageCircle />,
                    onSelect: () => onMessage(f),
                },
            ],
            [
                {
                    label: "Remove from Favorites",
                    icon: <StarOff />,
                    destructive: true,
                    onSelect: () => toggleFavorite(f),
                },
            ],
        ],
    });
    return (
        <>
            <button
                type="button"
                {...menu.triggerProps}
                onClick={() => onCall(f)}
                aria-label={`Call ${f.name}`}
                className={cn(
                    "tap flex w-[80px] flex-col items-center gap-1.5 [-webkit-touch-callout:none] active:opacity-60",
                    menu.isOpen && "opacity-0"
                )}
            >
                <Avatar name={f.name} size={72} />
                <span dir="auto" className="text-caption-1 max-w-full truncate">
                    {f.name}
                </span>
            </button>
            {menu.node}
        </>
    );
}

/** One line, with the sizes of the iPhone's Phone app: the name opens the person, the phone calls. */
function CallRow({
    call: c,
    count,
    onOpen,
    onCall,
    onMessage,
    onCopy,
}: {
    call: Call;
    count: number;
    onOpen: () => void;
    onCall: () => void;
    onMessage: () => void;
    onCopy: () => void;
}) {
    const { phoneSims } = useApp();
    const missed = c.state === "missed";
    const day = formatListDate(c.startedAt);
    const name = callerName(c);
    const Arrow = c.state === "outgoing" ? ArrowUpRight : ArrowDownLeft;
    // Just the number: the carrier's name doesn't fit beside the rest.
    const sim = phoneSims.length > 1 ? simLabel(c.simSlotIndex) : null;
    const detail =
        [c.peer && !c.peerName ? "unknown" : null, sim].filter(Boolean).join(" · ") ||
        "phone";

    const menu = useContextMenu({
        label: `Actions for ${name}`,
        disabled: !c.peer,
        title: (
            <bdi className="block truncate" dir="auto">
                {name}
            </bdi>
        ),
        renderPreview: () => (
            <div className="bg-cell flex h-full items-center gap-3 rounded-[26px] px-4 shadow-[var(--menu-shadow)]">
                <Avatar name={c.peerName} size={44} />
                <span className="text-headline truncate" dir="auto">
                    {name}
                </span>
            </div>
        ),
        sections: [
            [
                { label: "Call", icon: <Phone />, onSelect: onCall },
                { label: "Message", icon: <MessageCircle />, onSelect: onMessage },
                { label: "Copy Number", icon: <Copy />, onSelect: onCopy },
            ],
        ],
    });

    return (
        <li className="group/row relative flex h-[74px] items-center pr-4 pl-4">
            <button
                type="button"
                {...menu.triggerProps}
                disabled={!c.peer}
                onClick={onOpen}
                aria-label={[
                    name,
                    count > 1 ? `${count} calls` : null,
                    CALL_LABEL[c.state],
                    c.durationS ? formatDuration(c.durationS) : null,
                    sim,
                    day,
                ]
                    .filter(Boolean)
                    .join(", ")}
                className={cn(
                    "tap flex h-full min-w-0 flex-1 items-center gap-[9px] text-left [-webkit-touch-callout:none] active:opacity-60 disabled:cursor-default disabled:opacity-50",
                    menu.isOpen && "opacity-0"
                )}
            >
                <Avatar name={c.peerName} size={45} />
                <span className="flex min-w-0 flex-1 flex-col">
                    <span
                        className={cn(
                            "text-callout truncate leading-[20px] font-semibold",
                            missed && "text-red"
                        )}
                    >
                        <bdi>{name}</bdi>
                        {count > 1 ? ` (${count})` : ""}
                    </span>
                    <span className="text-subhead text-label-2 flex min-w-0 items-center gap-1 leading-[18px]">
                        <Arrow
                            aria-hidden
                            className="-ml-0.5 size-[14px] shrink-0"
                            strokeWidth={2}
                        />
                        <span className="truncate">{detail}</span>
                    </span>
                </span>
                <span className="text-subhead text-label-2 shrink-0">{day}</span>
            </button>
            <button
                type="button"
                disabled={!c.peer}
                onClick={onCall}
                aria-label={`Call ${name}`}
                className="tap bg-fill-4 text-tint ml-[9px] flex size-10 shrink-0 items-center justify-center rounded-full active:opacity-50 disabled:opacity-40"
            >
                <Phone
                    aria-hidden
                    fill="currentColor"
                    strokeWidth={0}
                    className="size-[19px]"
                />
            </button>
            <span
                aria-hidden
                className="bg-separator absolute right-4 bottom-0 left-[70px] h-[0.5px]"
            />
            {menu.node}
        </li>
    );
}
