"use client";

import { MessageCircle, Phone, Settings } from "lucide-react";
import { cn } from "@/lib/utils";

export type Tab = "messages" | "calls" | "contacts" | "controls" | "settings";

export const TABS: Tab[] = ["messages", "calls", "contacts", "controls", "settings"];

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

/** A person in a filled circle (SF Symbol "person.crop.circle.fill"). */
function ContactsGlyph() {
    return (
        <svg viewBox="0 0 24 24" aria-hidden fill="var(--glyph-cut, var(--sys-bg))">
            <circle cx="12" cy="12" r="10.5" fill="currentColor" />
            <ellipse cx="12" cy="9.4" rx="3.5" ry="3.8" />
            <path d="M5.4 17.5C6.9 15.4 9.3 14.5 12 14.5S17.1 15.4 18.6 17.5C16.9 19.6 14.6 20.6 12 20.6S7.1 19.6 5.4 17.5Z" />
        </svg>
    );
}

export const ITEMS: Record<Tab, { label: string; icon: React.ReactNode }> = {
    messages: {
        label: "Messages",
        icon: <MessageCircle fill="currentColor" strokeWidth={1.5} />,
    },
    calls: { label: "Calls", icon: <Phone fill="currentColor" strokeWidth={1} /> },
    contacts: { label: "Contacts", icon: <ContactsGlyph /> },
    controls: { label: "Controls", icon: <ControlsGlyph /> },
    settings: { label: "Settings", icon: <Settings strokeWidth={2.2} /> },
};

export function Badge({ count, className }: { count: number; className?: string }) {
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

/** The app's sections as a slim column at the side, in the split layout. */
export function TabBar({
    tab,
    onChange,
    badges,
}: {
    tab: Tab;
    /** Also called for the tab that is already open, which then scrolls to its top. */
    onChange: (tab: Tab) => void;
    badges: Partial<Record<Tab, number>>;
}) {
    const index = TABS.indexOf(tab);
    return (
        <nav
            aria-label="Sections"
            className="flex h-full w-[88px] shrink-0 flex-col items-center pt-[calc(16px+var(--safe-top))]"
        >
            <div className="relative flex flex-col gap-1.5">
                {/* The selection slides to the new tab. */}
                <span
                    aria-hidden
                    className="bg-fill-3 ease-ios absolute top-0 left-0 h-[60px] w-[68px] rounded-[20px] transition-transform duration-[380ms]"
                    style={{ transform: `translateY(${index * 66}px)` }}
                />
                {TABS.map((t) => {
                    const { label, icon } = ITEMS[t];
                    const on = t === tab;
                    const count = badges[t] ?? 0;
                    return (
                        <button
                            key={t}
                            type="button"
                            aria-current={on ? "page" : undefined}
                            aria-label={count ? `${label}, ${count} new` : label}
                            onClick={() => onChange(t)}
                            className={cn(
                                "tap relative flex h-[60px] w-[68px] flex-col items-center justify-center gap-[3px] active:opacity-60",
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
                    );
                })}
            </div>
        </nav>
    );
}
