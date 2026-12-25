"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
    BellOff,
    ClipboardCopy,
    ClipboardPaste,
    Link as LinkIcon,
    MapPin,
    MessageSquareText,
    Reply,
    Volume2,
    X,
} from "lucide-react";
import {
    type PhoneApp,
    type PhoneLocation,
    type PhoneNotification,
    normalizeUrl,
} from "@/lib/controls";
import { isIOS } from "@/lib/device";
import { formatListDate, formatRelative, initialsFor } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button, IconButton } from "@/components/ios/Button";
import { ContentUnavailable } from "@/components/ios/ContentUnavailable";
import { List, Row, Section } from "@/components/ios/List";
import { SearchField } from "@/components/ios/SearchField";
import { Sheet, SheetBody, SheetClose, SheetHeader } from "@/components/ios/Sheet";
import { Spinner } from "@/components/ios/Spinner";
import { useToast } from "@/components/ios/Toast";
import type { Phone } from "@/features/controls/usePhone";

type SheetProps = {
    phone: Phone;
    open: boolean;
    onOpenChange: (o: boolean) => void;
};

function parse<T>(json: string | null | undefined): T | null {
    if (!json) return null;
    try {
        return JSON.parse(json) as T;
    } catch {
        return null;
    }
}

function Loading({ label }: { label: string }) {
    return (
        <div role="status" className="flex flex-col items-center gap-3 py-16">
            <Spinner size={26} />
            <p className="text-subhead text-label-2">{label}</p>
        </div>
    );
}

// ---- Notifications ----

export function NotificationsSheet({ phone, open, onOpenChange }: SheetProps) {
    const { run, running } = phone;
    const [items, setItems] = useState<PhoneNotification[] | null>(null);
    const [failed, setFailed] = useState(false);
    const [replyTo, setReplyTo] = useState<string | null>(null);
    const [text, setText] = useState("");

    const load = useCallback(async () => {
        setFailed(false);
        const list = parse<PhoneNotification[]>(await run({ kind: "notifications" }));
        if (list) setItems(list);
        else setFailed(true);
    }, [run]);

    useEffect(() => {
        if (!open) return;
        setItems(null);
        setReplyTo(null);
        void load();
    }, [open, load]);

    const dismiss = async (key: string) => {
        const before = items;
        setItems((l) => l?.filter((n) => n.key !== key) ?? null);
        const done = await run({ kind: "notification_dismiss", key });
        if (done === undefined) setItems(before);
    };

    const reply = async (key: string) => {
        if (!text.trim()) return;
        const done = await run({ kind: "notification_reply", key, text });
        if (done === undefined) return;
        setReplyTo(null);
        setText("");
        window.setTimeout(() => void load(), 1_200);
    };

    const clear = async () => {
        if ((await run({ kind: "notifications_clear" })) !== undefined) await load();
    };

    return (
        <Sheet
            open={open}
            onOpenChange={onOpenChange}
            description="Notifications on the phone"
        >
            <SheetHeader
                title="Notifications"
                leading={
                    items?.some((n) => n.canDismiss) ? (
                        <Button
                            variant="glass"
                            tone="label"
                            size="bar"
                            loading={running.has("notifications_clear")}
                            onClick={clear}
                        >
                            Clear
                        </Button>
                    ) : undefined
                }
                trailing={<SheetClose onClick={() => onOpenChange(false)} />}
            />
            <SheetBody className="px-4 pt-1">
                {items === null ? (
                    failed ? (
                        <ContentUnavailable
                            icon={<BellOff />}
                            title="Can't Get Notifications"
                            actions={
                                <Button variant="gray" onClick={() => void load()}>
                                    Try Again
                                </Button>
                            }
                        />
                    ) : (
                        <Loading label="Asking the phone…" />
                    )
                ) : items.length === 0 ? (
                    <ContentUnavailable icon={<BellOff />} title="No Notifications" />
                ) : (
                    <ul className="flex flex-col gap-2 pb-8">
                        {items.map((n) => (
                            <li key={n.key} className="bg-cell rounded-[24px] p-4">
                                <div className="flex items-start gap-2">
                                    <div className="min-w-0 flex-1">
                                        <p className="text-footnote text-label-2 truncate">
                                            {n.app} · {formatListDate(n.at)}
                                        </p>
                                        {n.title ? (
                                            <p
                                                dir="auto"
                                                className="text-headline mt-0.5"
                                            >
                                                {n.title}
                                            </p>
                                        ) : null}
                                        <p
                                            dir="auto"
                                            className="text-callout mt-0.5 break-words whitespace-pre-wrap select-text"
                                        >
                                            {n.text}
                                        </p>
                                    </div>
                                    {n.canDismiss ? (
                                        <IconButton
                                            label={`Dismiss ${n.title || n.app}`}
                                            size="sm"
                                            variant="gray"
                                            icon={<X strokeWidth={2.4} />}
                                            onClick={() => void dismiss(n.key)}
                                        />
                                    ) : null}
                                </div>
                                {n.canReply ? (
                                    replyTo === n.key ? (
                                        <form
                                            className="mt-3 flex items-center gap-2"
                                            onSubmit={(e) => {
                                                e.preventDefault();
                                                void reply(n.key);
                                            }}
                                        >
                                            <input
                                                autoFocus
                                                value={text}
                                                onChange={(e) => setText(e.target.value)}
                                                dir="auto"
                                                maxLength={2000}
                                                aria-label={`Reply to ${n.title || n.app}`}
                                                placeholder="Reply"
                                                className="bg-fill-3 text-body h-10 min-w-0 flex-1 rounded-full px-4 outline-none"
                                            />
                                            <Button
                                                type="submit"
                                                size="sm"
                                                disabled={!text.trim()}
                                                loading={running.has(
                                                    "notification_reply"
                                                )}
                                            >
                                                Send
                                            </Button>
                                        </form>
                                    ) : (
                                        <Button
                                            className="mt-3"
                                            variant="gray"
                                            size="sm"
                                            icon={<Reply className="size-4" />}
                                            onClick={() => {
                                                setText("");
                                                setReplyTo(n.key);
                                            }}
                                        >
                                            Reply
                                        </Button>
                                    )
                                ) : null}
                            </li>
                        ))}
                    </ul>
                )}
            </SheetBody>
        </Sheet>
    );
}

// ---- Location ----

export function LocateSheet({ phone, open, onOpenChange }: SheetProps) {
    const { run, running, name } = phone;
    const [place, setPlace] = useState<PhoneLocation | null>(null);
    const [failed, setFailed] = useState(false);

    const locate = useCallback(async () => {
        setFailed(false);
        const found = parse<PhoneLocation>(await run({ kind: "locate" }));
        if (found) setPlace(found);
        else setFailed(true);
    }, [run]);

    useEffect(() => {
        if (!open) return;
        setPlace(null);
        void locate();
    }, [open, locate]);

    const at = place ? `${place.lat.toFixed(6)},${place.lng.toFixed(6)}` : "";
    // Opened only when tapped: nothing goes to a map service before that.
    const map = isIOS()
        ? `https://maps.apple.com/?ll=${at}&q=${encodeURIComponent(name)}`
        : `https://www.google.com/maps/search/?api=1&query=${at}`;

    return (
        <Sheet
            open={open}
            onOpenChange={onOpenChange}
            detent="auto"
            description="Find the phone"
        >
            <SheetHeader
                title="Location"
                trailing={<SheetClose onClick={() => onOpenChange(false)} />}
            />
            <SheetBody>
                {place ? (
                    <ContentUnavailable
                        icon={<MapPin className="text-green" />}
                        title={
                            place.accuracy
                                ? `Found within ${Math.round(place.accuracy)} m`
                                : "Found"
                        }
                        description={
                            <>
                                <span className="tabular-nums select-text">
                                    {at.replace(",", ", ")}
                                </span>
                                <br />
                                {formatRelative(place.at)}
                            </>
                        }
                        actions={
                            <>
                                <Button
                                    onClick={() =>
                                        window.open(map, "_blank", "noopener,noreferrer")
                                    }
                                >
                                    Open in Maps
                                </Button>
                                <Button
                                    variant="gray"
                                    loading={running.has("locate")}
                                    onClick={() => void locate()}
                                >
                                    Update
                                </Button>
                            </>
                        }
                    />
                ) : failed ? (
                    <ContentUnavailable
                        icon={<MapPin />}
                        title="Not Found"
                        description="The phone may be indoors or have Location switched off."
                        actions={
                            <Button variant="gray" onClick={() => void locate()}>
                                Try Again
                            </Button>
                        }
                    />
                ) : (
                    <Loading label="Finding the phone. This can take half a minute…" />
                )}
            </SheetBody>
        </Sheet>
    );
}

// ---- Send to phone ----

export function SendSheet({ phone, open, onOpenChange }: SheetProps) {
    const { run, running, allowed } = phone;
    const toast = useToast();
    const [text, setText] = useState("");
    const [clip, setClip] = useState<string | null>(null);
    const url = normalizeUrl(text);
    const looksLikeLink = Boolean(url) && !/\s/.test(text.trim());

    useEffect(() => {
        if (open) setClip(null);
    }, [open]);

    const done = (title: string) => {
        toast({ title, tone: "success" });
        setText("");
    };

    const show = async (speak: boolean) => {
        const r = await run(
            { kind: "show_message", text, speak },
            speak ? "speak" : "show"
        );
        if (r !== undefined) done(r || "Shown on the phone");
    };

    const copyClip = async () => {
        try {
            await navigator.clipboard.writeText(clip ?? "");
            toast({ title: "Copied", tone: "success" });
        } catch {
            toast({ title: "Couldn't Copy", tone: "error" });
        }
    };

    const empty = !text.trim();
    const busy = (k: string) => (running.has(k) ? <Spinner size={18} /> : undefined);

    return (
        <Sheet
            open={open}
            onOpenChange={onOpenChange}
            description="Send text or a link to the phone"
        >
            <SheetHeader
                title="Send to Phone"
                trailing={<SheetClose onClick={() => onOpenChange(false)} />}
            />
            <SheetBody className="pt-2">
                <List>
                    <Section>
                        <textarea
                            value={text}
                            onChange={(e) => setText(e.target.value)}
                            rows={4}
                            dir="auto"
                            maxLength={10_000}
                            aria-label="Text or link"
                            placeholder="Type or paste text or a link"
                            className="text-body placeholder:text-label-3 block w-full resize-none bg-transparent px-4 py-3 outline-none"
                        />
                    </Section>
                    <Section footer="Speaking is heard even when the phone is on silent.">
                        <Row
                            icon={<LinkIcon className="text-tint size-[22px]" />}
                            title="Open Link"
                            tone="tint"
                            disabled={!looksLikeLink || running.has("open_url")}
                            accessory={busy("open_url")}
                            onClick={async () => {
                                if (!url) return;
                                const r = await run({ kind: "open_url", url });
                                if (r !== undefined) done(r || "Opened on the phone");
                            }}
                        />
                        <Row
                            icon={<ClipboardCopy className="text-tint size-[22px]" />}
                            title="Copy to Phone's Clipboard"
                            tone="tint"
                            disabled={empty || running.has("set_clipboard")}
                            accessory={busy("set_clipboard")}
                            onClick={async () => {
                                const r = await run({ kind: "set_clipboard", text });
                                if (r !== undefined) done("Ready to Paste on the Phone");
                            }}
                        />
                        <Row
                            icon={<MessageSquareText className="text-tint size-[22px]" />}
                            title="Show on Screen"
                            tone="tint"
                            disabled={empty || text.length > 500 || running.has("show")}
                            accessory={busy("show")}
                            onClick={() => void show(false)}
                        />
                        <Row
                            icon={<Volume2 className="text-tint size-[22px]" />}
                            title="Say It Out Loud"
                            tone="tint"
                            disabled={empty || text.length > 500 || running.has("speak")}
                            accessory={busy("speak")}
                            onClick={() => void show(true)}
                        />
                    </Section>
                    <Section header="From the Phone">
                        <Row
                            icon={<ClipboardPaste className="text-tint size-[22px]" />}
                            title="Get What's Copied There"
                            tone="tint"
                            disabled={running.has("get_clipboard")}
                            accessory={busy("get_clipboard")}
                            onClick={async () => {
                                if (!allowed("readClipboard")) return;
                                const r = await run({ kind: "get_clipboard" });
                                if (r !== undefined) setClip(r ?? "");
                            }}
                        />
                        {clip !== null ? (
                            <div className="px-4 py-3">
                                <p
                                    dir="auto"
                                    className="text-callout max-h-48 overflow-y-auto break-words whitespace-pre-wrap select-text"
                                >
                                    {clip}
                                </p>
                                <Button
                                    className="mt-3"
                                    size="sm"
                                    variant="tinted"
                                    onClick={() => void copyClip()}
                                >
                                    Copy Here
                                </Button>
                            </div>
                        ) : null}
                    </Section>
                </List>
            </SheetBody>
        </Sheet>
    );
}

// ---- Alarms and timers ----

const TIMERS = [1, 5, 10, 15, 30, 60] as const;

export function ClockSheet({ phone, open, onOpenChange }: SheetProps) {
    const { run, running } = phone;
    const toast = useToast();
    const [time, setTime] = useState("07:00");
    const [label, setLabel] = useState("");

    const done = (r: string | null | undefined, fallback: string) => {
        if (r === undefined) return;
        toast({
            title: r || fallback,
            body: "In the phone's clock app.",
            tone: "success",
        });
        onOpenChange(false);
    };

    const alarm = async () => {
        const [hour, minute] = time.split(":").map(Number);
        done(await run({ kind: "set_alarm", hour, minute, label }), "Alarm Set");
    };

    return (
        <Sheet
            open={open}
            onOpenChange={onOpenChange}
            description="Set an alarm or a timer on the phone"
        >
            <SheetHeader
                title="Alarms and Timers"
                trailing={<SheetClose onClick={() => onOpenChange(false)} />}
            />
            <SheetBody className="pt-2">
                <List>
                    <Section footer="Optional. Shown when it goes off.">
                        <input
                            value={label}
                            onChange={(e) => setLabel(e.target.value)}
                            dir="auto"
                            maxLength={60}
                            aria-label="Label"
                            placeholder="Label"
                            className="text-body placeholder:text-label-3 block h-[52px] w-full bg-transparent px-4 outline-none"
                        />
                    </Section>
                    <Section header="Alarm" footer="In the phone's own time zone.">
                        <Row
                            title="Time"
                            accessory={
                                <input
                                    type="time"
                                    value={time}
                                    onChange={(e) => setTime(e.target.value)}
                                    aria-label="Alarm time"
                                    className="text-body bg-fill-3 h-9 rounded-full px-3 outline-none"
                                />
                            }
                        />
                        <Row
                            title="Set Alarm"
                            tone="tint"
                            disabled={!time || running.has("set_alarm")}
                            accessory={
                                running.has("set_alarm") ? (
                                    <Spinner size={18} />
                                ) : undefined
                            }
                            onClick={() => void alarm()}
                        />
                    </Section>
                    <Section header="Timer">
                        <div className="grid grid-cols-3 gap-2 p-4">
                            {TIMERS.map((m) => (
                                <Button
                                    key={m}
                                    variant="gray"
                                    tone="label"
                                    disabled={running.has("set_timer")}
                                    onClick={async () =>
                                        done(
                                            await run({
                                                kind: "set_timer",
                                                seconds: m * 60,
                                                label,
                                            }),
                                            "Timer Started"
                                        )
                                    }
                                >
                                    {m === 60 ? "1 hour" : `${m} min`}
                                </Button>
                            ))}
                        </div>
                    </Section>
                </List>
            </SheetBody>
        </Sheet>
    );
}

// ---- Apps ----

const APP_COLORS = ["bg-blue", "bg-green", "bg-orange", "bg-red", "bg-indigo", "bg-gray"];

function appColor(id: string): string {
    let h = 0;
    for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return APP_COLORS[h % APP_COLORS.length];
}

export function AppsSheet({ phone, open, onOpenChange }: SheetProps) {
    const { run, running } = phone;
    const toast = useToast();
    const [apps, setApps] = useState<PhoneApp[] | null>(null);
    const [failed, setFailed] = useState(false);
    const [query, setQuery] = useState("");

    const load = useCallback(async () => {
        setFailed(false);
        const list = parse<PhoneApp[]>(await run({ kind: "apps" }));
        if (list) setApps(list);
        else setFailed(true);
    }, [run]);

    useEffect(() => {
        if (!open) return;
        setQuery("");
        void load();
    }, [open, load]);

    const shown = useMemo(() => {
        const q = query.trim().toLowerCase();
        return (apps ?? []).filter((a) => a.name.toLowerCase().includes(q));
    }, [apps, query]);

    return (
        <Sheet open={open} onOpenChange={onOpenChange} description="Apps on the phone">
            <SheetHeader
                title="Open an App"
                trailing={<SheetClose onClick={() => onOpenChange(false)} />}
            />
            <SheetBody>
                {apps === null ? (
                    failed ? (
                        <ContentUnavailable
                            title="Can't Get the App List"
                            actions={
                                <Button variant="gray" onClick={() => void load()}>
                                    Try Again
                                </Button>
                            }
                        />
                    ) : (
                        <Loading label="Asking the phone…" />
                    )
                ) : (
                    <>
                        <SearchField
                            className="px-4 pb-3"
                            value={query}
                            onChange={setQuery}
                            placeholder="Search Apps"
                        />
                        <ul className="grid grid-cols-4 gap-x-2 gap-y-5 px-4 pt-1 pb-10">
                            {shown.map((a) => (
                                <li key={a.id} className="min-w-0">
                                    <button
                                        type="button"
                                        disabled={running.has(a.id)}
                                        onClick={async () => {
                                            const r = await run(
                                                { kind: "open_app", app: a.id },
                                                a.id
                                            );
                                            if (r === undefined) return;
                                            toast({
                                                title: `${a.name} Opened`,
                                                body: phone.values.locked
                                                    ? "It shows once the phone is unlocked."
                                                    : undefined,
                                                tone: "success",
                                            });
                                        }}
                                        className="tap flex w-full flex-col items-center gap-1.5 active:opacity-60"
                                    >
                                        <span
                                            aria-hidden
                                            className={cn(
                                                "text-title-2 flex size-[60px] items-center justify-center rounded-[15px] font-semibold text-white",
                                                appColor(a.id),
                                                running.has(a.id) && "animate-pulse"
                                            )}
                                        >
                                            {initialsFor(a.name).slice(0, 1) || "#"}
                                        </span>
                                        <span
                                            dir="auto"
                                            className="text-caption-2 max-w-full truncate"
                                        >
                                            {a.name}
                                        </span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                        {shown.length === 0 ? (
                            <p className="text-callout text-label-2 pb-10 text-center">
                                No apps found
                            </p>
                        ) : null}
                    </>
                )}
            </SheetBody>
        </Sheet>
    );
}
