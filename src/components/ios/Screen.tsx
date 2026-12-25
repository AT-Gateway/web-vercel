"use client";

import React, { useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { LargeTitle, NavBar } from "@/components/ios/NavBar";

/** A tab's main screen: large title that folds into the bar, content under both bars. */
export function Screen({
    title,
    subtitle,
    leading,
    trailing,
    center,
    grouped = false,
    children,
    className,
}: {
    title: string;
    subtitle?: React.ReactNode;
    leading?: React.ReactNode;
    trailing?: React.ReactNode;
    /** Replaces the inline title, e.g. with a segmented control. */
    center?: React.ReactNode;
    /** Gray backdrop for inset-grouped content. */
    grouped?: boolean;
    children: React.ReactNode;
    className?: string;
}) {
    const [scrolled, setScrolled] = useState(false);
    const [showTitle, setShowTitle] = useState(false);
    const titleRef = useRef<HTMLHeadingElement>(null);
    return (
        <div
            className="relative flex h-full min-h-0 flex-col bg-[var(--list-bg)]"
            style={
                {
                    "--list-bg": grouped ? "var(--sys-grouped)" : "var(--sys-bg)",
                } as React.CSSProperties
            }
        >
            <NavBar
                title={title}
                showTitle={showTitle}
                scrolled={scrolled}
                leading={leading}
                trailing={trailing}
                center={center}
            />
            <div
                data-tab-scroll
                className={cn(
                    "min-h-0 flex-1 overflow-y-auto overscroll-contain pt-[calc(60px+var(--safe-top))] pb-[var(--tab-pad)]",
                    className
                )}
                onScroll={(e) => {
                    const el = e.currentTarget;
                    setScrolled(el.scrollTop > 4);
                    setShowTitle(el.scrollTop > (titleRef.current?.offsetHeight ?? 41));
                }}
            >
                <div className="mx-auto w-full max-w-[720px]">
                    <LargeTitle titleRef={titleRef} subtitle={subtitle}>
                        {title}
                    </LargeTitle>
                    {children}
                </div>
            </div>
        </div>
    );
}
