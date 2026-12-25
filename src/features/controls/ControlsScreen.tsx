"use client";

import { useCallback, useEffect, useState } from "react";
import {
    AlarmClock,
    AppWindow,
    BatteryWarning,
    BatteryCharging,
    BatteryFull,
    BatteryLow,
    BatteryMedium,
    Bell,
    CalendarClock,
    Hash,
    MapPin,
    PhoneOff,
    RefreshCw,
    Reply,
    Send,
    Sun,
    UsersRound,
    Vibrate,
    Volume2,
    Wifi,
    WifiOff,
} from "lucide-react";
import { getAutoReply, listScheduled } from "@/lib/api";
import { SCREEN_TIMEOUTS } from "@/lib/controls";
import { formatRelative, formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ios/Button";
import { ContentUnavailable } from "@/components/ios/ContentUnavailable";
import { IconTile, List, Row, Section } from "@/components/ios/List";
import { Menu } from "@/components/ios/Menu";
import { Screen } from "@/components/ios/Screen";
import { Slider } from "@/components/ios/Slider";
import { Spinner } from "@/components/ios/Spinner";
import { Switch } from "@/components/ios/Switch";
import { useToast } from "@/components/ios/Toast";
import { useApp } from "@/features/app/AppProvider";
import { ControlCenter } from "@/features/controls/ControlCenter";
import { type Phone, usePhone } from "@/features/controls/usePhone";
import { AutoReplySheet, ScheduledSheet } from "@/features/controls/AutomationSheets";
import {
    AppsSheet,
    ClockSheet,
    LocateSheet,
    NotificationsSheet,
    SendSheet,
} from "@/features/controls/ToolSheets";

type Tool =
    | "notifications"
    | "locate"
    | "send"
    | "apps"
    | "clock"
    | "autoReply"
    | "scheduled";

const QUIET_FOR = [30, 60, 120, 480] as const;

function quietLabel(minutes: number): string {
    return minutes < 60
        ? `${minutes} minutes`
        : minutes === 60
          ? "1 hour"
          : `${minutes / 60} hours`;
}

function timeoutLabel(s: number): string {
    return s < 60 ? `${s} seconds` : s === 60 ? "1 minute" : `${s / 60} minutes`;
}

const SWITCHES = [
    { key: "vibrateOnRing", title: "Vibrate When Ringing" },
    { key: "touchSounds", title: "Touch Sounds" },
    { key: "touchVibration", title: "Touch Vibration" },
] as const;

const gb = (bytes: number) => `${Math.round(bytes / 1e9)} GB`;

function Bars({ level }: { level: number }) {
    return (
        <span
            role="img"
            aria-label={`Signal ${level} of 4`}
            className="inline-flex items-end gap-[1.5px]"
        >
            {[0, 1, 2, 3].map((i) => (
                <span
                    key={i}
                    className={cn(
                        "w-[3px] rounded-[1px]",
                        i < level ? "bg-label" : "bg-fill"
                    )}
                    style={{ height: 4 + i * 2.5 }}
                />
            ))}
        </span>
    );
}

/** Everything worth knowing about the phone in one strip of small facts. */
function Facts({ phone }: { phone: Phone }) {
    const { status, values: v } = phone;
    if (!status) return null;
    const level = status.battery;
    const BatteryIcon = status.charging
        ? BatteryCharging
        : (level ?? 100) <= 20
          ? BatteryLow
          : (level ?? 100) < 70
            ? BatteryMedium
            : BatteryFull;
    return (
        <ul
            aria-label="Phone status"
            className="text-footnote [&>li]:bg-cell flex flex-wrap gap-2 px-4 pb-4 font-medium [&_svg]:size-4 [&>li]:flex [&>li]:h-8 [&>li]:items-center [&>li]:gap-1.5 [&>li]:rounded-full [&>li]:px-3"
        >
            {typeof level === "number" ? (
                <li>
                    <BatteryIcon
                        aria-hidden
                        className={
                            status.charging
                                ? "text-green"
                                : level <= 20
                                  ? "text-red"
                                  : undefined
                        }
                    />
                    <span className="sr-only">Battery</span>
                    {level}%
                </li>
            ) : null}
            {status.network ? (
                <li>
                    {status.network === "None" ? (
                        <WifiOff aria-hidden />
                    ) : (
                        <Wifi aria-hidden />
                    )}
                    {status.network === "None" ? "No internet" : status.network}
                </li>
            ) : null}
            {(status.sims ?? []).map((s) => (
                <li key={s.slot}>
                    {typeof s.signal === "number" ? <Bars level={s.signal} /> : null}
                    {s.carrier || s.name || `SIM ${s.slot + 1}`}
                </li>
            ))}
            {v.batterySaver ? (
                <li>
                    <BatteryWarning aria-hidden className="text-orange" />
                    Battery saver
                </li>
            ) : null}
            {v.storageFree ? <li>{gb(v.storageFree)} free</li> : null}
            {v.temperature ? <li>{Math.round(v.temperature)}°C</li> : null}
        </ul>
    );
}

function VolumeRow({
    label,
    value,
    onCommit,
}: {
    label: string;
    value: number;
    onCommit: (n: number) => void;
}) {
    const [drag, setDrag] = useState<number | null>(null);
    const commit = () => {
        if (drag !== null && drag !== value) onCommit(drag);
        setDrag(null);
    };
    return (
        <div
            className="group/row flex min-h-[52px] items-center gap-3 px-4 py-2"
            onPointerUp={commit}
            onKeyUp={commit}
            onBlur={commit}
        >
            <span className="text-body w-[112px] shrink-0">{label}</span>
            <Slider
                label={`${label} volume`}
                min={0}
                max={100}
                step={1}
                value={drag ?? value}
                valueText={`${drag ?? value}%`}
                onChange={setDrag}
            />
        </div>
    );
}

export function ControlsScreen({
    active,
    onKeypad,
}: {
    active: boolean;
    onKeypad: (number?: string) => void;
}) {
    const { session, activeThreadId } = useApp();
    const token = session?.pairToken;
    const phone = usePhone(active);
    const tooOld = phone.seenAt !== null && !phone.status;
    const toast = useToast();
    const { status, values: v, online, ready, run, running, set, allowed } = phone;
    const [tool, setTool] = useState<Tool | null>(null);
    const [autoReplyOn, setAutoReplyOn] = useState<boolean | null>(null);
    const [scheduled, setScheduled] = useState<number | null>(null);

    useEffect(() => {
        if (!active || !token) return;
        getAutoReply(token)
            .then((r) => setAutoReplyOn(r.autoReply.on))
            .catch(() => {});
        listScheduled(token)
            .then((r) => setScheduled(r.scheduled.length))
            .catch(() => {});
    }, [active, token]);

    // A chat opened from here (or a notification) covers this screen.
    useEffect(() => {
        if (activeThreadId || !active) setTool(null);
    }, [activeThreadId, active]);

    const close = useCallback((o: boolean) => {
        if (!o) setTool(null);
    }, []);

    if (!phone.info) {
        return (
            <Screen title="Controls" grouped>
                {phone.error ? (
                    <ContentUnavailable
                        className="pt-16"
                        icon={<WifiOff />}
                        title="Can't Load the Phone"
                        description="Check your connection."
                        actions={
                            <Button variant="gray" onClick={() => void phone.load()}>
                                Try Again
                            </Button>
                        }
                    />
                ) : (
                    <div className="flex justify-center py-16">
                        <Spinner size={26} />
                    </div>
                )}
            </Screen>
        );
    }

    const refresh = async () => {
        if ((await run({ kind: "refresh" })) !== undefined) await phone.load();
    };

    const sync = async () => {
        const r = await run({ kind: "sync_contacts" });
        if (r !== undefined) toast({ title: r || "Contacts Synced", tone: "success" });
    };

    const hangUp = async () => {
        if ((await run({ kind: "end_call" })) !== undefined) await phone.load();
    };

    const off = !online;
    const presence = online
        ? v.locked === undefined
            ? "Online"
            : `Online · ${v.locked ? "Locked" : v.screenOn ? "In use" : "Screen off"}`
        : phone.seenAt
          ? `Offline · last seen ${formatRelative(phone.seenAt).toLowerCase()}`
          : "Never connected";

    return (
        <>
            <Screen
                title={phone.name}
                grouped
                subtitle={
                    <span className="flex items-center gap-1.5">
                        <span
                            aria-hidden
                            className={cn(
                                "size-2 rounded-full",
                                online ? "bg-green" : "bg-gray"
                            )}
                        />
                        {presence}
                    </span>
                }
                trailing={
                    <Button
                        variant="glass"
                        tone="label"
                        size="bar"
                        aria-label="Refresh"
                        loading={running.has("refresh")}
                        disabled={off}
                        onClick={() => void refresh()}
                    >
                        <RefreshCw className="size-[19px]" />
                    </Button>
                }
            >
                <Facts phone={phone} />

                {v.inCall ? (
                    <div className="flex gap-2 px-4 pb-4">
                        <Button
                            className="flex-1"
                            variant={v.speaker ? "prominent" : "gray"}
                            tone={v.speaker ? "tint" : "label"}
                            size="lg"
                            aria-pressed={Boolean(v.speaker)}
                            icon={<Volume2 className="size-5" />}
                            onClick={() =>
                                allowed("speaker") && void set("speaker", !v.speaker)
                            }
                        >
                            Speaker
                        </Button>
                        <Button
                            className="flex-1"
                            tone="red"
                            size="lg"
                            icon={<PhoneOff className="size-5" />}
                            loading={running.has("end_call")}
                            onClick={() => void hangUp()}
                        >
                            End Call
                        </Button>
                    </div>
                ) : null}

                {ready ? (
                    <ControlCenter phone={phone} />
                ) : (
                    <p className="bg-cell text-callout text-label-2 mx-4 rounded-[26px] p-4">
                        Update the gateway app on the phone to control its sound, screen,
                        flashlight, media and more from here.
                    </p>
                )}

                <List className="pt-7">
                    {ready ? (
                        <Section>
                            <Row
                                icon={
                                    <IconTile className="bg-red">
                                        <Bell fill="currentColor" />
                                    </IconTile>
                                }
                                title="Notifications"
                                subtitle="See and answer what's on the phone"
                                accessory="chevron"
                                disabled={off}
                                onClick={() =>
                                    allowed("notifications") && setTool("notifications")
                                }
                            />
                            <Row
                                icon={
                                    <IconTile className="bg-blue">
                                        <Send />
                                    </IconTile>
                                }
                                title="Send to Phone"
                                subtitle="Links, text, spoken messages"
                                accessory="chevron"
                                disabled={off}
                                onClick={() => setTool("send")}
                            />
                            <Row
                                icon={
                                    <IconTile className="bg-green">
                                        <MapPin />
                                    </IconTile>
                                }
                                title="Location"
                                subtitle="Where the phone is now"
                                accessory="chevron"
                                disabled={off}
                                onClick={() => allowed("location") && setTool("locate")}
                            />
                            <Row
                                icon={
                                    <IconTile className="bg-indigo">
                                        <AppWindow />
                                    </IconTile>
                                }
                                title="Apps"
                                subtitle="Open an app on the phone"
                                accessory="chevron"
                                disabled={off}
                                onClick={() => allowed("openThings") && setTool("apps")}
                            />
                            <Row
                                icon={
                                    <IconTile className="bg-orange">
                                        <AlarmClock />
                                    </IconTile>
                                }
                                title="Alarms and Timers"
                                subtitle="Set one in the phone's clock"
                                accessory="chevron"
                                disabled={off}
                                onClick={() => allowed("clock") && setTool("clock")}
                            />
                        </Section>
                    ) : null}

                    {ready ? (
                        <Section>
                            <Row
                                icon={
                                    <IconTile className="bg-orange">
                                        <Sun />
                                    </IconTile>
                                }
                                title="Wake the Screen"
                                disabled={off || running.has("wake")}
                                onClick={() => void run({ kind: "wake" })}
                            />
                            <Row
                                icon={
                                    <IconTile className="bg-indigo">
                                        <Vibrate />
                                    </IconTile>
                                }
                                title="Vibrate"
                                subtitle="Get attention without a sound"
                                disabled={off || running.has("vibrate")}
                                onClick={() =>
                                    allowed("vibrate") && void run({ kind: "vibrate" })
                                }
                            />
                        </Section>
                    ) : null}

                    {ready ? (
                        <Section header="Sound">
                            <div
                                inert={off}
                                className={cn(off && "opacity-40", "divide-y-0")}
                            >
                                <VolumeRow
                                    label="Ringtone"
                                    value={v.ringVolume ?? 0}
                                    onCommit={(n) => void set("ringVolume", n)}
                                />
                                <VolumeRow
                                    label="Notifications"
                                    value={v.notificationVolume ?? 0}
                                    onCommit={(n) => void set("notificationVolume", n)}
                                />
                                <VolumeRow
                                    label="Alarms"
                                    value={v.alarmVolume ?? 0}
                                    onCommit={(n) => void set("alarmVolume", n)}
                                />
                                {v.callVolume !== undefined ? (
                                    <VolumeRow
                                        label="Calls"
                                        value={v.callVolume}
                                        onCommit={(n) => void set("callVolume", n)}
                                    />
                                ) : null}
                            </div>
                            <Row
                                title="Do Not Disturb For"
                                accessory={
                                    <Menu
                                        label="Do Not Disturb for"
                                        sections={[
                                            QUIET_FOR.map((m) => ({
                                                label: quietLabel(m),
                                                onSelect: async () => {
                                                    if (!allowed("dnd")) return;
                                                    const r = await run({
                                                        kind: "dnd_for",
                                                        minutes: m,
                                                    });
                                                    if (r !== undefined)
                                                        await phone.load();
                                                },
                                            })),
                                        ]}
                                        trigger={
                                            <button
                                                type="button"
                                                disabled={off}
                                                className="tap text-body text-tint -my-2 min-h-11 active:opacity-50 disabled:opacity-40"
                                            >
                                                {v.dnd && v.dndUntil
                                                    ? `Until ${formatTime(v.dndUntil)}`
                                                    : "Choose"}
                                            </button>
                                        }
                                    />
                                }
                            />
                            {SWITCHES.map(({ key, title }) =>
                                v[key] === undefined ? null : (
                                    <Row
                                        key={key}
                                        title={title}
                                        accessory={
                                            <Switch
                                                label={title}
                                                disabled={off}
                                                checked={Boolean(v[key])}
                                                onChange={(on) =>
                                                    allowed("settings") &&
                                                    void set(key, on)
                                                }
                                            />
                                        }
                                    />
                                )
                            )}
                        </Section>
                    ) : null}

                    {ready ? (
                        <Section header="Screen">
                            <Row
                                title="Automatic Brightness"
                                accessory={
                                    <Switch
                                        label="Automatic brightness"
                                        disabled={off}
                                        checked={Boolean(v.autoBrightness)}
                                        onChange={(on) =>
                                            allowed("settings") &&
                                            void set("autoBrightness", on)
                                        }
                                    />
                                }
                            />
                            <Row
                                title="Turn Off After"
                                accessory={
                                    <Menu
                                        label="Turn screen off after"
                                        sections={[
                                            SCREEN_TIMEOUTS.map((s) => ({
                                                label: timeoutLabel(s),
                                                checked: v.screenTimeout === s,
                                                onSelect: () => {
                                                    if (allowed("settings"))
                                                        void set("screenTimeout", s);
                                                },
                                            })),
                                        ]}
                                        trigger={
                                            <button
                                                type="button"
                                                disabled={off}
                                                className="tap text-body text-tint -my-2 min-h-11 active:opacity-50 disabled:opacity-40"
                                            >
                                                {v.screenTimeout
                                                    ? timeoutLabel(v.screenTimeout)
                                                    : "Choose"}
                                            </button>
                                        }
                                    />
                                }
                            />
                        </Section>
                    ) : null}

                    <Section
                        header="Automatic"
                        footer="These run on the server, even when no app is open."
                    >
                        <Row
                            icon={
                                <IconTile className="bg-green">
                                    <Reply />
                                </IconTile>
                            }
                            title="Missed Call Reply"
                            // Gateway apps before 1.2 report neither calls nor status.
                            subtitle={tooOld ? "Needs the new gateway app" : undefined}
                            disabled={tooOld}
                            value={autoReplyOn === null ? "" : autoReplyOn ? "On" : "Off"}
                            accessory="chevron"
                            onClick={() => setTool("autoReply")}
                        />
                        <Row
                            icon={
                                <IconTile className="bg-orange">
                                    <CalendarClock />
                                </IconTile>
                            }
                            title="Scheduled Texts"
                            value={scheduled || ""}
                            accessory="chevron"
                            onClick={() => setTool("scheduled")}
                        />
                    </Section>

                    {status ? (
                        <Section
                            footer={
                                phone.statusAt
                                    ? `Updated ${formatRelative(phone.statusAt).toLowerCase()}`
                                    : undefined
                            }
                        >
                            {ready ? null : (
                                <Row
                                    title="Ring the Phone"
                                    tone="tint"
                                    disabled={off || running.has("ring")}
                                    onClick={() => void run({ kind: "ring" })}
                                />
                            )}
                            {v.autoSync === undefined ? null : (
                                <Row
                                    title="Background Sync"
                                    subtitle="Mail, contacts and photos stay up to date"
                                    accessory={
                                        <Switch
                                            label="Background sync"
                                            disabled={off}
                                            checked={v.autoSync}
                                            onChange={(on) => void set("autoSync", on)}
                                        />
                                    }
                                />
                            )}
                            <Row
                                icon={
                                    <IconTile className="bg-gray">
                                        <Hash />
                                    </IconTile>
                                }
                                title="Carrier Codes"
                                subtitle="Balance and packages, like *140#"
                                accessory="chevron"
                                disabled={off}
                                onClick={() => onKeypad("*")}
                            />
                            <Row
                                icon={
                                    <IconTile className="bg-gray">
                                        <UsersRound />
                                    </IconTile>
                                }
                                title="Sync Contacts Now"
                                disabled={off || running.has("sync_contacts")}
                                accessory={
                                    running.has("sync_contacts") ? (
                                        <Spinner size={18} />
                                    ) : undefined
                                }
                                onClick={() => void sync()}
                            />
                        </Section>
                    ) : null}
                </List>
            </Screen>

            <NotificationsSheet
                phone={phone}
                open={tool === "notifications"}
                onOpenChange={close}
            />
            <LocateSheet phone={phone} open={tool === "locate"} onOpenChange={close} />
            <SendSheet phone={phone} open={tool === "send"} onOpenChange={close} />
            <ClockSheet phone={phone} open={tool === "clock"} onOpenChange={close} />
            <AppsSheet phone={phone} open={tool === "apps"} onOpenChange={close} />
            <AutoReplySheet
                open={tool === "autoReply"}
                onOpenChange={close}
                onSaved={(a) => setAutoReplyOn(a.on)}
            />
            <ScheduledSheet
                open={tool === "scheduled"}
                onOpenChange={close}
                onCount={setScheduled}
            />
        </>
    );
}
