import React, { useId } from "react";
import { cn } from "@/lib/utils";
import LOGO from "@/generated/logo.json";

/** The mark in three layers, uncovered by the line. `mode` says who draws it (generated/logo.css). */
export function LogoMark({
    mode,
    className,
    style,
    ref,
}: {
    /** whole: just the logo. draws: by itself, over and over. pulled: as far as --drawn says, from 0 to 1. */
    mode: "whole" | "draws" | "pulled";
    className?: string;
    style?: React.CSSProperties;
    ref?: React.Ref<SVGSVGElement>;
}) {
    const id = useId();
    const line = (p: { d: string; at: number }) => (
        <path
            key={p.at}
            className="logo-line"
            d={p.d}
            stroke="#fff"
            style={{ "--at": p.at } as React.CSSProperties}
        />
    );
    const layer = (part: string, extra?: string) => (
        <image
            href={`/loading-${part}.webp`}
            x="2"
            y="23"
            width="96"
            height="54"
            className={extra}
        />
    );
    const area = {
        maskUnits: "userSpaceOnUse",
        x: 0,
        y: 20,
        width: 100,
        height: 60,
    } as const;
    return (
        <svg
            ref={ref}
            aria-hidden
            viewBox="2 23 96 54"
            className={cn(
                { whole: "", draws: "logo-draws", pulled: "logo-pulled" }[mode],
                className
            )}
            style={style}
        >
            <defs>
                <mask id={`${id}u`} {...area}>
                    {LOGO.under.map(line)}
                </mask>
                <mask id={`${id}o`} {...area}>
                    {line(LOGO.over)}
                </mask>
            </defs>
            <path
                d={LOGO.track}
                fill="none"
                stroke="#787880"
                strokeOpacity=".14"
                strokeWidth={LOGO.width}
                strokeLinecap="round"
                strokeLinejoin="round"
            />
            <g mask={`url(#${id}u)`}>
                {layer("under")}
                {layer("shade", "logo-shade")}
            </g>
            <g mask={`url(#${id}o)`}>{layer("over")}</g>
        </svg>
    );
}

/**
 * The logo drawing itself, for a page that has nothing to show yet. It comes after a
 * moment only: most pages are there at once, and a flash of it would look slower.
 */
export function LogoLoader({
    label,
    className,
    size = 104,
}: {
    /** Shown below; without it only screen readers hear "Loading". */
    label?: string;
    className?: string;
    size?: number;
}) {
    return (
        <div
            role="status"
            className={cn("logo-appears flex flex-col items-center gap-4", className)}
        >
            <LogoMark
                mode="draws"
                style={
                    {
                        width: size,
                        height: (size * 54) / 96,
                        // It begins to draw when it appears.
                        "--logo-delay": "-1s",
                    } as React.CSSProperties
                }
            />
            {label ? (
                <p className="text-subhead text-label-2">{label}</p>
            ) : (
                <span className="sr-only">Loading</span>
            )}
        </div>
    );
}
