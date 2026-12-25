"use client";

import { useRef, useState } from "react";
import {
    ArrowDownUp,
    Bell,
    BellOff,
    BellRing,
    Bluetooth,
    Flashlight,
    Lock,
    Moon,
    Music,
    Pause,
    Play,
    RadioTower,
    RotateCw,
    SkipBack,
    SkipForward,
    Smartphone,
    Sun,
    Vibrate,
    Volume1,
    Volume2,
    VolumeX,
    Wifi,
    WifiOff,
} from "lucide-react";
import type { MediaAction } from "@/lib/controls";
import { cn } from "@/lib/utils";
import { Menu } from "@/components/ios/Menu";
import { useConfirm } from "@/components/ios/ConfirmDialog";
import { useToast } from "@/components/ios/Toast";
import { hasNetworkControls, useNetworkSwitches } from "@/features/controls/NetworkSheet";
import type { Phone } from "@/features/controls/usePhone";

function Module({
    children,
    className,
}: {
    children: React.ReactNode;
    className?: string;
}) {
    return <div className={cn("bg-cell rounded-[30px]", className)}>{children}</div>;
}

/** Round button with its name below: gray when off, colored when on. */
function Toggle({
    label,
    state,
    caption,
    icon,
    on,
    color = "bg-blue",
    busy,
    onClick,
    ...rest
}: {
    label: string;
    /** Spoken and shown instead of On/Off, e.g. "Vibrate". */
    state?: string;
    /** Shorter visible name; `label` is still what's spoken. */
    caption?: string;
    icon: React.ReactNode;
    on: boolean;
    color?: string;
    busy?: boolean;
    onClick?: () => void;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onClick">) {
    return (
        <button
            type="button"
            aria-pressed={state ? undefined : on}
            aria-label={state ? `${label}, ${state}` : label}
            onClick={onClick}
            {...rest}
            className="tap group flex min-w-0 flex-col items-center gap-1.5"
        >
            <span
                className={cn(
                    "ease-ios flex size-[54px] items-center justify-center rounded-full transition-[background-color,color,transform] duration-200 group-active:scale-90 [&_svg]:size-[25px]",
                    on ? cn(color, "text-white") : "bg-fill-3 text-label",
                    busy && "animate-pulse"
                )}
            >
                {icon}
            </span>
            <span className="text-caption-2 text-label-2 max-w-full truncate font-medium">
                {state ?? caption ?? label}
            </span>
        </button>
    );
}

/** Tall slider that fills from the bottom, as in Control Center. */
export function LevelSlider({
    label,
    value,
    icon,
    onCommit,
    className,
}: {
    label: string;
    /** 0–100. */
    value: number;
    icon: (level: number) => React.ReactNode;
    /** Called when the finger lifts, and after each key press. */
    onCommit: (v: number) => void;
    className?: string;
}) {
    const [drag, setDrag] = useState<number | null>(null);
    const start = useRef<{ y: number; from: number; h: number } | null>(null);
    const level = drag ?? value;
    const clamp = (n: number) => Math.min(100, Math.max(0, Math.round(n)));

    return (
        <div className={cn("flex min-w-0 flex-col items-center gap-1.5", className)}>
            <div
                role="slider"
                tabIndex={0}
                aria-label={label}
                aria-orientation="vertical"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={level}
                aria-valuetext={`${level}%`}
                onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    start.current = {
                        y: e.clientY,
                        from: value,
                        h: e.currentTarget.offsetHeight,
                    };
                    setDrag(value);
                }}
                onPointerMove={(e) => {
                    const s = start.current;
                    if (s) setDrag(clamp(s.from + ((s.y - e.clientY) / s.h) * 100));
                }}
                onPointerUp={(e) => {
                    const s = start.current;
                    start.current = null;
                    if (!s) return;
                    // A tap jumps to that level; a drag moves from where it was.
                    const box = e.currentTarget.getBoundingClientRect();
                    const tapped = Math.abs(e.clientY - s.y) < 4;
                    const next = tapped
                        ? clamp(((box.bottom - e.clientY) / box.height) * 100)
                        : (drag ?? value);
                    setDrag(null);
                    if (next !== value) onCommit(next);
                }}
                onPointerCancel={() => {
                    start.current = null;
                    setDrag(null);
                }}
                onKeyDown={(e) => {
                    const step: Record<string, number> = {
                        ArrowUp: 5,
                        ArrowRight: 5,
                        ArrowDown: -5,
                        ArrowLeft: -5,
                        PageUp: 20,
                        PageDown: -20,
                        Home: -100,
                        End: 100,
                    };
                    if (!(e.key in step)) return;
                    e.preventDefault();
                    onCommit(clamp(value + step[e.key]));
                }}
                className="bg-cell relative h-[150px] w-full cursor-ns-resize touch-none overflow-hidden rounded-[30px] select-none"
            >
                <div
                    className={cn(
                        "absolute inset-0 origin-bottom bg-[light-dark(#c7c7cc,#e5e5ea)]",
                        drag === null && "ease-ios transition-transform duration-300"
                    )}
                    style={{ transform: `scaleY(${level / 100})` }}
                />
                <span
                    className={cn(
                        "absolute inset-x-0 bottom-4 flex justify-center transition-colors [&_svg]:size-[26px]",
                        level > 22 ? "text-[#1c1c1e]" : "text-label-2"
                    )}
                >
                    {icon(level)}
                </span>
                {drag !== null ? (
                    <span
                        aria-hidden
                        className={cn(
                            "text-subhead absolute inset-x-0 top-3 text-center font-semibold tabular-nums",
                            level > 88 ? "text-[#1c1c1e]" : "text-label"
                        )}
                    >
                        {level}
                    </span>
                ) : null}
            </div>
            <span className="text-caption-2 text-label-2 font-medium">{label}</span>
        </div>
    );
}

const RINGER = {
    normal: { state: "Ring", icon: <Bell /> },
    vibrate: { state: "Vibrate", icon: <Vibrate /> },
    silent: { state: "Silent", icon: <BellOff /> },
} as const;

export function ControlCenter({ phone }: { phone: Phone }) {
    const { values: v, set, run, running, allowed, online } = phone;
    const toast = useToast();
    const [confirmNode, confirm] = useConfirm();
    const [ringing, setRinging] = useState(false);
    const network = useNetworkSwitches(phone);
    const hasNetwork = hasNetworkControls(phone);

    const ring = async () => {
        if (ringing) {
            setRinging(false);
            await run({ kind: "stop_ring" });
            return;
        }
        if ((await run({ kind: "ring" })) === undefined) return;
        setRinging(true);
        toast({
            title: `${phone.name} Is Ringing`,
            body: "It stops by itself after 30 seconds.",
            tone: "success",
        });
        window.setTimeout(() => setRinging(false), 30_000);
    };

    const lock = async () => {
        if (!allowed("lock")) return;
        if ((await run({ kind: "lock" })) !== undefined) {
            toast({ title: `${phone.name} Locked`, tone: "success" });
        }
    };

    const wifi = async () => {
        if (!allowed("wifi")) return;
        if (v.wifi) {
            const ok = await confirm({
                title: "Turn Off Wi-Fi?",
                message:
                    "The phone will use mobile data. If it loses its connection, it turns Wi-Fi back on by itself.",
                confirmLabel: "Turn Off",
                destructive: false,
            });
            if (!ok) return;
        }
        void set("wifi", !v.wifi);
    };

    const media = (action: MediaAction) => async () => {
        if ((await run({ kind: "media", action })) !== undefined) void phone.load();
    };

    // In the first module on older gateway apps, which have no network switches.
    const quietAndRotation = (
        <>
            <Toggle
                label="Do Not Disturb"
                caption="Quiet"
                icon={<Moon fill={v.dnd ? "currentColor" : "none"} />}
                on={Boolean(v.dnd)}
                color="bg-indigo"
                onClick={() => allowed("dnd") && void set("dnd", !v.dnd)}
            />
            <Toggle
                label="Rotation"
                icon={<RotateCw />}
                on={Boolean(v.autoRotate)}
                color="bg-green"
                onClick={() =>
                    allowed("settings") && void set("autoRotate", !v.autoRotate)
                }
            />
        </>
    );

    const ringer = RINGER[v.ringer ?? "normal"];
    const song = v.media;
    const playing = Boolean(song?.playing);

    return (
        <section
            aria-label="Control Center"
            inert={!online}
            className={cn(
                "grid grid-cols-4 gap-3 px-4 transition-opacity sm:grid-cols-8",
                !online && "opacity-40"
            )}
        >
            <Module className="col-span-2 grid aspect-square grid-cols-2 place-items-center gap-y-1 px-2 py-3 sm:aspect-auto">
                <Toggle
                    label="Wi-Fi"
                    icon={v.wifi === false ? <WifiOff /> : <Wifi />}
                    on={Boolean(v.wifi)}
                    onClick={() => void wifi()}
                />
                <Toggle
                    label="Bluetooth"
                    icon={<Bluetooth />}
                    on={Boolean(v.bluetooth)}
                    onClick={() =>
                        allowed("bluetooth") && void set("bluetooth", !v.bluetooth)
                    }
                />
                {hasNetwork ? (
                    <>
                        <Toggle
                            label="Mobile Data"
                            caption="Data"
                            icon={<ArrowDownUp />}
                            on={Boolean(v.mobileData)}
                            color="bg-green"
                            onClick={() => void network.setData(!v.mobileData)}
                        />
                        <Toggle
                            label="Hotspot"
                            icon={<RadioTower />}
                            on={Boolean(v.hotspot)}
                            color="bg-green"
                            onClick={() => void network.setHotspot(!v.hotspot)}
                        />
                    </>
                ) : (
                    quietAndRotation
                )}
            </Module>

            <Module className="col-span-2 flex aspect-square flex-col justify-between p-4 sm:aspect-auto">
                <div className="flex min-w-0 flex-col">
                    <span className="text-caption-1 text-label-2 flex items-center gap-1 font-medium">
                        <Music aria-hidden className="size-3.5" />
                        <span className="truncate">{song?.app || "Now Playing"}</span>
                    </span>
                    <span dir="auto" className="text-headline mt-1.5 line-clamp-2">
                        {song?.title || (playing ? "Playing" : "Nothing Playing")}
                    </span>
                    {song?.artist ? (
                        <span dir="auto" className="text-footnote text-label-2 truncate">
                            {song.artist}
                        </span>
                    ) : null}
                </div>
                <div className="-mx-1.5 flex items-center justify-between [&_button]:flex [&_button]:size-11 [&_button]:items-center [&_button]:justify-center [&_button]:rounded-full [&_svg]:size-[25px]">
                    <button
                        type="button"
                        aria-label="Previous"
                        className="tap active:bg-fill-3"
                        onClick={media("previous")}
                    >
                        <SkipBack fill="currentColor" />
                    </button>
                    <button
                        type="button"
                        aria-label={playing ? "Pause" : "Play"}
                        className={cn(
                            "tap active:bg-fill-3 [&_svg]:!size-[31px]",
                            running.has("media") && "animate-pulse"
                        )}
                        onClick={media("play_pause")}
                    >
                        {playing ? (
                            <Pause fill="currentColor" strokeWidth={1} />
                        ) : (
                            <Play fill="currentColor" />
                        )}
                    </button>
                    <button
                        type="button"
                        aria-label="Next"
                        className="tap active:bg-fill-3"
                        onClick={media("next")}
                    >
                        <SkipForward fill="currentColor" />
                    </button>
                </div>
            </Module>

            <LevelSlider
                label={v.autoBrightness ? "Auto" : "Brightness"}
                value={v.brightness ?? 0}
                icon={() => <Sun fill="currentColor" />}
                onCommit={(n) => {
                    if (allowed("settings")) void set("brightness", n);
                }}
            />
            <LevelSlider
                label="Volume"
                value={v.mediaVolume ?? 0}
                icon={(n) => (n === 0 ? <VolumeX /> : n < 50 ? <Volume1 /> : <Volume2 />)}
                onCommit={(n) => void set("mediaVolume", n)}
            />
            <div className="col-span-2 grid grid-cols-2 place-items-center gap-y-2">
                {hasNetwork ? quietAndRotation : null}
                <Toggle
                    label="Flashlight"
                    icon={<Flashlight fill={v.torch ? "currentColor" : "none"} />}
                    on={Boolean(v.torch)}
                    color="bg-orange"
                    onClick={() => allowed("torch") && void set("torch", !v.torch)}
                />
                <Menu
                    label="Ringer"
                    align="end"
                    sections={[
                        (["normal", "vibrate", "silent"] as const).map((mode) => ({
                            label: RINGER[mode].state,
                            icon: RINGER[mode].icon,
                            checked: (v.ringer ?? "normal") === mode,
                            onSelect: () => {
                                if (mode !== "silent" || allowed("dnd")) {
                                    void set("ringer", mode);
                                }
                            },
                        })),
                    ]}
                    trigger={
                        <Toggle
                            label="Ringer"
                            state={ringer.state}
                            icon={ringer.icon}
                            on={v.ringer !== undefined && v.ringer !== "normal"}
                            color="bg-red"
                        />
                    }
                />
            </div>

            <div className="col-span-4 grid grid-cols-4 place-items-center pt-1">
                <Toggle
                    label={ringing ? "Stop" : "Find"}
                    icon={<BellRing />}
                    on={ringing}
                    color="bg-green"
                    busy={running.has("ring")}
                    onClick={() => void ring()}
                />
                <Toggle
                    label="Lock"
                    state={v.locked ? "Locked" : "Lock"}
                    icon={<Lock />}
                    on={false}
                    busy={running.has("lock")}
                    onClick={() => void lock()}
                />
                <Toggle
                    label="Wake the screen"
                    caption="Wake"
                    icon={<Smartphone />}
                    on={false}
                    busy={running.has("wake")}
                    onClick={() => void run({ kind: "wake" })}
                />
                <Toggle
                    label="Vibrate the phone"
                    caption="Buzz"
                    icon={<Vibrate />}
                    on={false}
                    busy={running.has("vibrate")}
                    onClick={() => allowed("vibrate") && void run({ kind: "vibrate" })}
                />
            </div>
            {confirmNode}
            {network.confirmNode}
        </section>
    );
}
