"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BellRing, Check, TriangleAlert } from "lucide-react";
import {
    pushSettings,
    type PushSettingsRes,
    pushTest,
    savePushSettings,
} from "@/lib/api";
import { isIOS, isStandalone } from "@/lib/device";
import { formatRelative } from "@/lib/format";
import { DEFAULT_PUSH_PREFS, type PushPrefs } from "@/lib/pushPrefs";
import {
    currentPushEnabled,
    disablePush,
    enablePush,
    prefetchVapidKey,
    pushSupport,
} from "@/lib/push";
import { getOrCreateDeviceId } from "@/lib/storage";
import { SheetBody } from "@/components/ios/Sheet";
import { IconTile, List, Row, Section } from "@/components/ios/List";
import { Spinner } from "@/components/ios/Spinner";
import { Switch } from "@/components/ios/Switch";
import { useToast } from "@/components/ios/Toast";
import { useApp } from "@/features/app/AppProvider";
import { NotifyWays } from "@/features/settings/NotifyWays";
import { PageHeader } from "@/features/settings/SettingsNav";

const MESSAGE_CHOICES: Array<{
    value: PushPrefs["messages"];
    title: string;
    subtitle: string;
}> = [
    { value: "all", title: "All Messages", subtitle: "Every text that arrives" },
    { value: "known", title: "Contacts and Codes", subtitle: "No ads or strangers" },
    { value: "codes", title: "Codes Only", subtitle: "Only verification codes" },
    { value: "off", title: "None", subtitle: "Texts arrive silently" },
];

function browserTimeZone(): string {
    try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
        return "UTC";
    }
}

function TimeRow({
    title,
    value,
    onChange,
}: {
    title: string;
    value: string;
    onChange: (v: string) => void;
}) {
    return (
        <Row
            as="label"
            title={title}
            accessory={
                <input
                    type="time"
                    value={value}
                    // Clearing the field gives "", which isn't a time.
                    onChange={(e) => e.target.value && onChange(e.target.value)}
                    className="bg-fill-3 text-body rounded-[8px] px-2.5 py-1 tabular-nums outline-none"
                />
            }
        />
    );
}

export function NotificationsPage() {
    const { session } = useApp();
    const toast = useToast();
    const support = useMemo(() => pushSupport(), []);
    const deviceId = getOrCreateDeviceId();

    const [on, setOn] = useState<boolean | null>(null);
    const [busy, setBusy] = useState(false);
    const [testing, setTesting] = useState(false);
    const [info, setInfo] = useState<PushSettingsRes | null>(null);
    const [prefs, setPrefs] = useState<PushPrefs>(DEFAULT_PUSH_PREFS);

    const token = session?.pairToken;

    const load = useCallback(async () => {
        if (!token) return;
        try {
            const r = await pushSettings(token, deviceId);
            setInfo(r);
            setPrefs(r.prefs);
        } catch {
            // The switch still works; the choices stay hidden until they load.
        }
    }, [token, deviceId]);

    useEffect(() => {
        void currentPushEnabled().then(setOn);
        if (support.supported) void prefetchVapidKey();
        void load();
    }, [load, support.supported]);

    // Changes save one after another, so the last one always wins on the server.
    const saving = useRef<Promise<unknown>>(Promise.resolve());
    const update = (next: PushPrefs) => {
        if (!token) return;
        // Quiet hours follow the clock of the device they were set on.
        const value = { ...next, tz: browserTimeZone() };
        setPrefs(value);
        saving.current = saving.current.then(() =>
            savePushSettings(token, deviceId, value).catch((e) => {
                toast({
                    title: "Couldn't Save",
                    body: e instanceof Error ? e.message : undefined,
                    tone: "error",
                });
                return load();
            })
        );
    };
    const quiet = (patch: Partial<PushPrefs["quiet"]>) =>
        update({ ...prefs, quiet: { ...prefs.quiet, ...patch } });

    if (!token) return null;

    const toggle = async (next: boolean) => {
        setBusy(true);
        try {
            if (next) await enablePush(token);
            else await disablePush(token);
            setOn(next);
            toast({
                title: next ? "Notifications On" : "Notifications Off",
                tone: next ? "success" : undefined,
            });
            void load();
        } catch (e) {
            toast({
                title: next
                    ? "Couldn't Turn On Notifications"
                    : "Couldn't Turn Off Notifications",
                body: e instanceof Error ? e.message : undefined,
                tone: "error",
            });
        } finally {
            setBusy(false);
        }
    };

    const test = async () => {
        setTesting(true);
        try {
            await pushTest(token, deviceId);
            toast({
                title: "Test Sent",
                body: "It should appear within a few seconds.",
                tone: "success",
            });
        } catch (e) {
            toast({
                title: "Test Didn't Go Through",
                body: e instanceof Error ? e.message : undefined,
                tone: "error",
            });
        } finally {
            setTesting(false);
            void load();
        }
    };

    const footer =
        isIOS() && !isStandalone()
            ? "Add this app to your Home Screen to get notifications, then pair the Home Screen app with an invite code."
            : !support.supported
              ? support.reason
              : on
                ? "These settings are for this device only."
                : "Get notified on this device about new texts, codes and calls.";

    const failing =
        info?.lastError && info.lastErrorAt && info.lastErrorAt > (info.lastOkAt ?? 0);
    const delivery = failing ? (
        <span className="text-orange inline-flex items-center gap-1">
            <TriangleAlert aria-hidden className="size-3.5" />
            The last one failed {formatRelative(info.lastErrorAt).toLowerCase()}:{" "}
            {info.lastError}
        </span>
    ) : info?.lastOkAt ? (
        `Last delivered ${formatRelative(info.lastOkAt).toLowerCase()}.`
    ) : (
        "Sends a real notification to this device."
    );

    return (
        <>
            <PageHeader title="Notifications" />
            <SheetBody className="pt-2">
                <List>
                    <Section footer={footer}>
                        <Row
                            title="Allow Notifications"
                            accessory={
                                busy || on === null ? (
                                    <Spinner size={18} />
                                ) : (
                                    <Switch
                                        checked={on}
                                        onChange={toggle}
                                        disabled={!support.supported}
                                        label="Allow Notifications"
                                    />
                                )
                            }
                        />
                    </Section>

                    <NotifyWays token={token} />

                    {on && info ? (
                        <>
                            <Section footer={delivery}>
                                <Row
                                    icon={
                                        <IconTile className="bg-red">
                                            <BellRing />
                                        </IconTile>
                                    }
                                    title="Send a Test"
                                    tone="tint"
                                    disabled={testing}
                                    accessory={
                                        testing ? <Spinner size={18} /> : undefined
                                    }
                                    onClick={test}
                                />
                            </Section>

                            <Section
                                header="Messages"
                                footer="To silence one person, touch and hold the conversation and choose Mute."
                            >
                                {MESSAGE_CHOICES.map((c) => (
                                    <Row
                                        key={c.value}
                                        title={c.title}
                                        subtitle={c.subtitle}
                                        ariaLabel={`${c.title}${prefs.messages === c.value ? ", selected" : ""}`}
                                        accessory={
                                            prefs.messages === c.value ? (
                                                <Check
                                                    aria-hidden
                                                    className="text-tint size-5 shrink-0"
                                                    strokeWidth={2.6}
                                                />
                                            ) : undefined
                                        }
                                        onClick={() =>
                                            update({ ...prefs, messages: c.value })
                                        }
                                    />
                                ))}
                            </Section>

                            <Section
                                header="Also Notify About"
                                footer="Phone alerts are for a low battery and for the phone coming back after being offline."
                            >
                                <Row
                                    title="Calls"
                                    accessory={
                                        <Switch
                                            label="Calls"
                                            checked={prefs.calls}
                                            onChange={(calls) =>
                                                update({ ...prefs, calls })
                                            }
                                        />
                                    }
                                />
                                <Row
                                    title="Texts That Failed to Send"
                                    accessory={
                                        <Switch
                                            label="Texts that failed to send"
                                            checked={prefs.failures}
                                            onChange={(failures) =>
                                                update({ ...prefs, failures })
                                            }
                                        />
                                    }
                                />
                                <Row
                                    title="Phone Alerts"
                                    accessory={
                                        <Switch
                                            label="Phone alerts"
                                            checked={prefs.phone}
                                            onChange={(phone) =>
                                                update({ ...prefs, phone })
                                            }
                                        />
                                    }
                                />
                            </Section>

                            <Section footer="Off: the notification says who wrote, but not what. Codes are hidden too.">
                                <Row
                                    title="Show Message Text"
                                    accessory={
                                        <Switch
                                            label="Show message text"
                                            checked={prefs.preview}
                                            onChange={(preview) =>
                                                update({ ...prefs, preview })
                                            }
                                        />
                                    }
                                />
                            </Section>

                            <Section
                                header="Quiet Hours"
                                footer={
                                    prefs.quiet.on
                                        ? "Other notifications aren't sent during these hours. Everything still waits in the app."
                                        : undefined
                                }
                            >
                                <Row
                                    title="Quiet Hours"
                                    accessory={
                                        <Switch
                                            label="Quiet hours"
                                            checked={prefs.quiet.on}
                                            onChange={(v) => quiet({ on: v })}
                                        />
                                    }
                                />
                                {prefs.quiet.on ? (
                                    <>
                                        <TimeRow
                                            title="From"
                                            value={prefs.quiet.from}
                                            onChange={(from) => quiet({ from })}
                                        />
                                        <TimeRow
                                            title="To"
                                            value={prefs.quiet.to}
                                            onChange={(to) => quiet({ to })}
                                        />
                                        <Row
                                            title="Still Allow Codes"
                                            accessory={
                                                <Switch
                                                    label="Still allow codes"
                                                    checked={prefs.quiet.codes}
                                                    onChange={(codes) => quiet({ codes })}
                                                />
                                            }
                                        />
                                        <Row
                                            title="Still Allow Calls"
                                            accessory={
                                                <Switch
                                                    label="Still allow calls"
                                                    checked={prefs.quiet.calls}
                                                    onChange={(calls) => quiet({ calls })}
                                                />
                                            }
                                        />
                                    </>
                                ) : null}
                            </Section>
                        </>
                    ) : on ? (
                        <div className="flex justify-center py-6">
                            <Spinner />
                        </div>
                    ) : null}
                </List>
            </SheetBody>
        </>
    );
}
