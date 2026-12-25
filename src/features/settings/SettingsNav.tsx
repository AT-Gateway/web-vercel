"use client";

import React, { createContext, useContext, useEffect, useRef } from "react";
import { ChevronLeft } from "lucide-react";
import type { Contact } from "@/lib/api";
import { IconButton } from "@/components/ios/Button";
import { SheetHeader } from "@/components/ios/Sheet";

export type SettingsPage =
    | { name: "root" }
    | { name: "notifications" }
    | { name: "telegram" }
    | { name: "contacts" }
    | { name: "contact-edit"; contact: Contact | null }
    | { name: "blocked" }
    | { name: "devices" };

export const PAGE_TITLES: Record<SettingsPage["name"], string> = {
    root: "Settings",
    notifications: "Notifications",
    telegram: "Telegram",
    contacts: "Contacts",
    "contact-edit": "Contact",
    blocked: "Blocked Contacts",
    devices: "Devices",
};

type Nav = {
    push: (p: SettingsPage) => void;
    pop: () => void;
    previousTitle: string;
};

export const SettingsNavContext = createContext<Nav>({
    push: () => {},
    pop: () => {},
    previousTitle: "Settings",
});

export function useSettingsNav() {
    return useContext(SettingsNavContext);
}

/**
 * A settings page title that takes focus when its page appears (pages remount
 * on every push and pop), so screen readers announce the new page instead of
 * losing focus with the button that navigated. Never takes focus from a field
 * the page autofocused.
 */
export function PageTitle({ children }: { children: React.ReactNode }) {
    const ref = useRef<HTMLSpanElement>(null);
    useEffect(() => {
        const active = document.activeElement;
        if (
            !active ||
            active === document.body ||
            active.getAttribute("role") === "dialog"
        ) {
            ref.current?.focus({ preventScroll: true });
        }
    }, []);
    return (
        <span ref={ref} tabIndex={-1} className="outline-none">
            {children}
        </span>
    );
}

/** Pushed-page header: round back button with the page title. */
export function PageHeader({
    title,
    trailing,
}: {
    title: string;
    trailing?: React.ReactNode;
}) {
    const { pop, previousTitle } = useSettingsNav();
    return (
        <SheetHeader
            title={<PageTitle>{title}</PageTitle>}
            leading={
                <IconButton
                    label={`Back to ${previousTitle}`}
                    icon={<ChevronLeft className="!size-6" strokeWidth={2.4} />}
                    onClick={pop}
                />
            }
            trailing={trailing}
        />
    );
}
