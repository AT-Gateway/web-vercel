"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Search, SquarePen, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { ClearGlyph } from "@/components/ios/SearchField";
import { Badge, ITEMS, type Tab, TABS } from "@/features/app/TabBar";
import { isSearchTab, type SearchTab, useTabSearch } from "@/features/app/tabSearch";

/** How far a finger has to scroll one way before the bar follows. */
const TRAVEL = 24;
/** The bar stays whole on pages that barely scroll. */
const MIN_SCROLL = 120;

/** Whether the bar has made room: down collapses it, up or the top brings it back. */
export function useBarCollapse(tab: Tab) {
    const [collapsed, setCollapsed] = useState(false);
    // Where each page was, and how far it has gone one way since it turned.
    const pages = useRef(new WeakMap<Element, { y: number; travel: number }>());
    useEffect(() => setCollapsed(false), [tab]);

    const onScrollCapture = useCallback((e: React.UIEvent) => {
        const el = e.target as HTMLElement;
        if (!el.hasAttribute?.("data-tab-scroll")) return;
        const room = el.scrollHeight - el.clientHeight;
        // The bounce at either end isn't a direction.
        const y = Math.min(Math.max(0, el.scrollTop), room);
        const l = pages.current.get(el) ?? { y: 0, travel: 0 };
        pages.current.set(el, l);
        const d = y - l.y;
        l.y = y;
        if (!d) return;
        l.travel = d > 0 === l.travel > 0 ? l.travel + d : d;
        if (y < TRAVEL || l.travel < -TRAVEL) setCollapsed(false);
        else if (l.travel > TRAVEL && room > MIN_SCROLL) setCollapsed(true);
    }, []);

    return {
        collapsed,
        expand: useCallback(() => setCollapsed(false), []),
        onScrollCapture,
    };
}

const MOVE = "ease-ios duration-[420ms]";
const TAB_COUNT = TABS.length;

/**
 * The phone's bottom bar: the sections in a glass capsule and, where there is a list to
 * search, a field above it. Scrolling down shrinks the capsule to the open section's
 * icon and brings the field down beside it.
 */
export function BottomBar({
    tab,
    onChange,
    badges,
    collapsed,
    onExpand,
    onCompose,
}: {
    tab: Tab;
    /** Also called for the tab that is already open, which then scrolls to its top. */
    onChange: (tab: Tab) => void;
    badges: Partial<Record<Tab, number>>;
    collapsed: boolean;
    onExpand: () => void;
    onCompose: () => void;
}) {
    const index = TABS.indexOf(tab);
    // Keeps its place while it fades out on the way to a tab without search.
    const [searchTab, setSearchTab] = useState<SearchTab>("messages");
    if (isSearchTab(tab) && tab !== searchTab) setSearchTab(tab);
    const search = useTabSearch(searchTab);
    const hasSearch = isSearchTab(tab);
    const searching = hasSearch && (search.focused || search.query.length > 0);

    return (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-40 flex justify-center px-5 pb-[var(--tab-bottom)]">
            <div className="[container-type:inline-size] relative h-[62px] w-full max-w-[420px]">
                <nav
                    aria-label="Sections"
                    inert={searching}
                    className={cn(
                        "tab-bar glass absolute bottom-0 left-0 overflow-hidden rounded-full transition-[width,height,opacity]",
                        MOVE,
                        collapsed ? "h-12 w-12" : "h-[62px] w-full",
                        searching ? "opacity-0" : "pointer-events-auto opacity-100"
                    )}
                >
                    {/* As wide as the whole bar: it slides, so the open tab ends up in the circle. */}
                    <div
                        className={cn(
                            "absolute inset-y-0 left-0 grid w-[100cqw] grid-cols-5 p-1 transition-transform",
                            MOVE
                        )}
                        style={{
                            transform: collapsed
                                ? `translateX(calc(20px - ${index + 0.5} * (100cqw - 8px) / ${TAB_COUNT}))`
                                : undefined,
                        }}
                    >
                        {/* The selection slides to the new tab. */}
                        <span
                            aria-hidden
                            className={cn(
                                "bg-fill-3 ease-ios absolute top-1 bottom-1 left-1 w-[calc((100%-8px)/5)] rounded-full transition-[transform,opacity] duration-[380ms]",
                                collapsed && "opacity-0"
                            )}
                            style={{ transform: `translateX(${index * 100}%)` }}
                        />
                        {TABS.map((t) => {
                            const { label, icon } = ITEMS[t];
                            const on = t === tab;
                            const count = badges[t] ?? 0;
                            return (
                                <button
                                    key={t}
                                    type="button"
                                    inert={collapsed && !on}
                                    aria-current={on ? "page" : undefined}
                                    aria-label={
                                        collapsed
                                            ? "Show sections"
                                            : count
                                              ? `${label}, ${count} new`
                                              : label
                                    }
                                    onClick={() => (collapsed ? onExpand() : onChange(t))}
                                    className={cn(
                                        "tap relative flex h-full flex-col items-center justify-center transition-opacity duration-200 active:opacity-60",
                                        on ? "text-tint" : "text-label",
                                        collapsed && !on && "opacity-0"
                                    )}
                                >
                                    <span
                                        className={cn(
                                            "relative transition-transform [&>svg]:size-[25px]",
                                            MOVE,
                                            collapsed && "translate-y-[7px]"
                                        )}
                                    >
                                        {icon}
                                        <Badge
                                            count={count}
                                            className={cn(
                                                "-top-1 left-[calc(100%-9px)] transition-opacity duration-200",
                                                collapsed && "opacity-0"
                                            )}
                                        />
                                    </span>
                                    <span
                                        className={cn(
                                            "mt-[3px] text-[10.5px] leading-none font-semibold tracking-[0.005em] transition-opacity duration-200",
                                            collapsed && "opacity-0"
                                        )}
                                    >
                                        {label}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </nav>

                <div
                    role="search"
                    inert={!hasSearch}
                    className={cn(
                        "glass absolute flex h-12 items-center rounded-full transition-[left,right,bottom,opacity]",
                        MOVE,
                        searching
                            ? "right-[58px] bottom-0 left-0"
                            : collapsed
                              ? "right-0 bottom-0 left-[58px]"
                              : "right-0 bottom-[72px] left-0",
                        hasSearch ? "pointer-events-auto" : "opacity-0"
                    )}
                >
                    <Search
                        aria-hidden
                        strokeWidth={2.4}
                        className="text-label-2 pointer-events-none absolute left-4 size-[19px]"
                    />
                    <input
                        type="search"
                        inputMode="search"
                        enterKeyHint="search"
                        autoComplete="off"
                        autoCorrect="off"
                        spellCheck={false}
                        dir="auto"
                        aria-label={`Search ${ITEMS[searchTab].label}`}
                        placeholder="Search"
                        value={search.query}
                        onChange={(e) => search.setQuery(e.target.value)}
                        onFocus={() => search.setFocused(true)}
                        onBlur={() => search.setFocused(false)}
                        onKeyDown={(e) => {
                            // The keyboard's Search key dismisses it, like UISearchBar.
                            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                                e.preventDefault();
                                e.currentTarget.blur();
                            }
                            if (e.key === "Escape") {
                                search.setQuery("");
                                e.currentTarget.blur();
                            }
                        }}
                        className="text-body placeholder:text-label-2 h-full w-full min-w-0 rounded-full bg-transparent pr-12 pl-[44px] outline-none"
                    />
                    {search.query ? (
                        <button
                            type="button"
                            aria-label="Clear search"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => search.setQuery("")}
                            className="tap text-label-3 absolute right-0 flex size-12 items-center justify-center"
                        >
                            <ClearGlyph />
                        </button>
                    ) : tab === "messages" && !searching ? (
                        <button
                            type="button"
                            aria-label="New Message"
                            onClick={onCompose}
                            className="tap text-label absolute right-0 flex h-12 w-[52px] items-center justify-center active:opacity-50"
                        >
                            <SquarePen aria-hidden className="size-[22px]" />
                        </button>
                    ) : null}
                </div>

                <button
                    type="button"
                    aria-label="Cancel search"
                    inert={!searching}
                    // Keeps the focus where it is until the click has done its work.
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                        search.setQuery("");
                        (document.activeElement as HTMLElement | null)?.blur?.();
                    }}
                    className={cn(
                        "tap glass text-label absolute right-0 bottom-0 flex size-12 items-center justify-center rounded-full transition-[opacity,scale]",
                        MOVE,
                        searching ? "pointer-events-auto" : "scale-50 opacity-0"
                    )}
                >
                    <X aria-hidden strokeWidth={2.4} className="size-[21px]" />
                </button>
            </div>
        </div>
    );
}
