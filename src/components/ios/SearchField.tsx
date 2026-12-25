"use client";

import { forwardRef, useState } from "react";
import { Search } from "lucide-react";
import { cn } from "@/lib/utils";

export function ClearGlyph({ className }: { className?: string }) {
    // SF Symbol "xmark.circle.fill"
    return (
        <svg viewBox="0 0 20 20" aria-hidden className={cn("size-[17px]", className)}>
            <circle cx="10" cy="10" r="10" fill="currentColor" />
            <path
                d="m6.6 6.6 6.8 6.8m0-6.8-6.8 6.8"
                stroke="var(--sys-cell, #fff)"
                strokeWidth="1.8"
                strokeLinecap="round"
            />
        </svg>
    );
}

type SearchFieldProps = {
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
    /** Shows a "Cancel" button while focused or non-empty, like UISearchBar. */
    showCancel?: boolean;
    onCancel?: () => void;
    onFocusChange?: (focused: boolean) => void;
    className?: string;
    autoFocus?: boolean;
    /** Floating 48pt glass field, for a bar at the bottom of the screen. */
    glass?: boolean;
};

export const SearchField = forwardRef<HTMLInputElement, SearchFieldProps>(
    function SearchField(
        {
            value,
            onChange,
            placeholder = "Search",
            showCancel = true,
            onCancel,
            onFocusChange,
            className,
            autoFocus,
            glass = false,
        },
        ref
    ) {
        const [focused, setFocused] = useState(false);
        const active = showCancel && (focused || value.length > 0);

        return (
            <div className={cn("flex items-center", className)}>
                <div
                    className={cn(
                        "relative flex min-w-0 flex-1 items-center rounded-full",
                        glass ? "glass h-12" : "bg-fill-3 h-9"
                    )}
                >
                    <Search
                        aria-hidden
                        className={cn(
                            "pointer-events-none absolute",
                            glass
                                ? "text-label left-4 size-[19px]"
                                : "text-label-2 left-2.5 size-[17px]"
                        )}
                        strokeWidth={2.4}
                    />
                    <input
                        ref={ref}
                        type="search"
                        inputMode="search"
                        enterKeyHint="search"
                        autoComplete="off"
                        autoCorrect="off"
                        spellCheck={false}
                        dir="auto"
                        autoFocus={autoFocus}
                        aria-label={placeholder}
                        value={value}
                        placeholder={placeholder}
                        onChange={(e) => onChange(e.target.value)}
                        onFocus={() => {
                            setFocused(true);
                            onFocusChange?.(true);
                        }}
                        onBlur={() => {
                            setFocused(false);
                            onFocusChange?.(false);
                        }}
                        onKeyDown={(e) => {
                            // The keyboard's Search key dismisses it, like UISearchBar.
                            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                                e.preventDefault();
                                e.currentTarget.blur();
                            }
                            if (e.key === "Escape") {
                                onChange("");
                                onCancel?.();
                                e.currentTarget.blur();
                            }
                        }}
                        className={cn(
                            "text-body h-full w-full min-w-0 bg-transparent outline-none",
                            glass
                                ? "placeholder:text-label-2 pr-11 pl-[44px]"
                                : "pr-9 pl-[34px]"
                        )}
                    />
                    {value ? (
                        <button
                            type="button"
                            aria-label="Clear search"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => onChange("")}
                            className={cn(
                                "tap text-label-3 absolute right-0 flex items-center justify-center before:absolute before:-inset-1 before:content-['']",
                                glass ? "size-12" : "size-9"
                            )}
                        >
                            <ClearGlyph />
                        </button>
                    ) : null}
                </div>
                <div
                    className={cn(
                        "ease-ios overflow-hidden transition-[max-width,opacity,margin] duration-300",
                        active ? "ml-3 max-w-24 opacity-100" : "ml-0 max-w-0 opacity-0"
                    )}
                >
                    <button
                        type="button"
                        tabIndex={active ? 0 : -1}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                            onChange("");
                            onCancel?.();
                            (document.activeElement as HTMLElement | null)?.blur?.();
                        }}
                        className="tap text-body text-tint -my-1 min-h-11 whitespace-nowrap active:opacity-50"
                    >
                        Cancel
                    </button>
                </div>
            </div>
        );
    }
);
