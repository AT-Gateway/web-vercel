"use client";

import { Fragment } from "react";
import { MessageCircle, Phone, Settings } from "lucide-react";
import { cn } from "@/lib/utils";

export type Tab = "messages" | "calls" | "controls" | "settings";

export const TABS: Tab[] = ["messages", "calls", "controls", "settings"];

/** Two switches, one on and one off (SF Symbol "switch.2"). */
export function ControlsGlyph({ className }: { className?: string }) {
    return (
        <svg viewBox="0 0 24 24" aria-hidden className={className}>
            <rect x="2" y="3" width="20" height="8" rx="4" fill="currentColor" />
            <circle cx="18" cy="7" r="2.5" fill="var(--glyph-cut, var(--sys-bg))" />
            <rect
                x="3"
                y="14"
                width="18"
                height="6"
                rx="3"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
            />
            <circle cx="6" cy="17" r="1.6" fill="currentColor" />
        </svg>
    );
}

const ITEMS: Record<Tab, { label: string; icon: React.ReactNode }> = {
    messages: {
        label: "Messages",
        icon: <MessageCircle fill="currentColor" strokeWidth={1.5} />,
    },
    calls: { label: "Calls", icon: <Phone fill="currentColor" strokeWidth={1} /> },
    controls: { label: "Controls", icon: <ControlsGlyph /> },
    settings: { label: "Settings", icon: <Settings strokeWidth={2.2} /> },
};

function Badge({ count, className }: { count: number; className?: string }) {
    if (!count) return null;
    return (
        <span
            aria-hidden
            className={cn(
                "bg-red absolute flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-[5px] text-[11px] leading-none font-semibold text-white tabular-nums",
                className
            )}
        >
            {count > 99 ? "99+" : count}
        </span>
    );
}

/**
 * The app's four sections: a floating glass capsule at the bottom on phones, a
 * slim column at the side in the split layout.
 */
export function TabBar({
    tab,
    onChange,
    badges,
    side = false,
}: {
    tab: Tab;
    /** Also called for the tab that is already open, which then scrolls to its top. */
    onChange: (tab: Tab) => void;
    badges: Partial<Record<Tab, number>>;
    side?: boolean;
}) {
    const index = TABS.indexOf(tab);
    return (
        <nav
            aria-label="Sections"
            className={cn(
                side
                    ? "flex h-full w-[88px] shrink-0 flex-col items-center pt-[calc(16px+var(--safe-top))]"
                    : "tab-bar pointer-events-none absolute inset-x-0 bottom-0 z-40 flex justify-center px-5 pb-[var(--tab-bottom)]"
            )}
        >
            <div
                className={cn(
                    "relative",
                    side
                        ? "flex flex-col gap-1.5"
                        : "glass pointer-events-auto grid h-[62px] w-full max-w-[420px] grid-cols-4 rounded-full p-1"
                )}
            >
                {/* The selection slides to the new tab. */}
                <span
                    aria-hidden
                    className={cn(
                        "bg-fill-3 ease-ios absolute transition-transform duration-[380ms]",
                        side
                            ? "top-0 left-0 h-[60px] w-[68px] rounded-[20px]"
                            : "top-1 bottom-1 left-1 w-[calc((100%-8px)/4)] rounded-full"
                    )}
                    style={{
                        transform: side
                            ? `translateY(${index * 66}px)`
                            : `translateX(${index * 100}%)`,
                    }}
                />
                {TABS.map((t) => {
                    const { label, icon } = ITEMS[t];
                    const on = t === tab;
                    const count = badges[t] ?? 0;
                    return (
                        <Fragment key={t}>
                            <button
                                type="button"
                                aria-current={on ? "page" : undefined}
                                aria-label={count ? `${label}, ${count} new` : label}
                                onClick={() => onChange(t)}
                                className={cn(
                                    "tap relative flex flex-col items-center justify-center gap-[3px] active:opacity-60",
                                    side ? "h-[60px] w-[68px]" : "h-full",
                                    on ? "text-tint" : "text-label"
                                )}
                            >
                                <span className="relative [&>svg]:size-[25px]">
                                    {icon}
                                    <Badge
                                        count={count}
                                        className="-top-1 left-[calc(100%-9px)]"
                                    />
                                </span>
                                <span className="text-[10.5px] leading-none font-semibold tracking-[0.005em]">
                                    {label}
                                </span>
                            </button>
                        </Fragment>
                    );
                })}
            </div>
        </nav>
    );
}
