"use client";

import React, { useEffect, useRef, useState } from "react";
import { LogoMark } from "@/components/ios/LogoLoader";

/** Pulled this far (after the resistance), the page reloads. */
const TRIGGER = 96;
/** Where the page rests meanwhile. */
const REST = 60;
const MARK_W = 60;
const MARK_H = (MARK_W * 54) / 96;
/** The line gets drawn to its end even when the answer is there at once. */
const SHORTEST_MS = 900;

/** A slider or another thing that is itself dragged up and down. */
function isDragged(target: EventTarget | null, page: Element) {
    for (let at = target as Element | null; at && at !== page; at = at.parentElement)
        if (
            getComputedStyle(at).touchAction === "none" ||
            at.matches("input[type=range]")
        )
            return true;
    return false;
}

const wait = (ms: number) => new Promise((done) => window.setTimeout(done, ms));

/**
 * Pull a page down to reload it: the finger draws the logo, and it goes on by itself until
 * the new things are here. For touch only; put it right before the page's scroller.
 */
export function PullToRefresh({
    scroller,
    onRefresh,
}: {
    scroller: React.RefObject<HTMLDivElement | null>;
    /** Leave it out while pulling makes no sense, as during a search. */
    onRefresh?: () => Promise<unknown>;
}) {
    const box = useRef<HTMLDivElement>(null);
    const [busy, setBusy] = useState(false);
    const reload = useRef(onRefresh);
    reload.current = onRefresh;
    const enabled = Boolean(onRefresh);

    useEffect(() => {
        const el = scroller.current;
        const mark = box.current;
        if (!el || !mark || !enabled) return;
        let start: { x: number; y: number } | null = null;
        let pulling = false;
        let working = false;
        let gone = false;

        /** Moves the page and draws the line. The finger is followed at once, letting go is not. */
        const show = (far: number, ms = 0) => {
            const ease = ms ? `${ms}ms cubic-bezier(0.22, 1, 0.36, 1)` : "";
            el.style.transition = ms ? `translate ${ease}` : "none";
            el.style.translate = far ? `0 ${far}px` : "";
            mark.style.transition = ms ? `translate ${ease}, opacity ${ease}` : "none";
            mark.style.translate = `0 ${Math.min(far, REST) / 2 - MARK_H / 2}px`;
            mark.style.opacity = String(Math.min(1, Math.max(0, (far - 16) / 26)));
            if (!working && !ms)
                mark.style.setProperty(
                    "--drawn",
                    String(Math.min(1, Math.max(0, (far - 14) / (TRIGGER - 20))))
                );
        };
        const run = async () => {
            working = true;
            setBusy(true);
            await Promise.all([
                Promise.resolve(reload.current?.()).catch(() => {}),
                wait(SHORTEST_MS),
            ]);
            if (gone) return;
            working = false;
            // Still held: the page goes back when the finger lets go.
            start = null;
            pulling = false;
            show(0, 420);
            window.setTimeout(() => !gone && setBusy(false), 300);
        };

        const onStart = (e: TouchEvent) => {
            pulling = false;
            start =
                !working &&
                e.touches.length === 1 &&
                el.scrollTop <= 0 &&
                !isDragged(e.target, el)
                    ? { x: e.touches[0].clientX, y: e.touches[0].clientY }
                    : null;
        };
        const onMove = (e: TouchEvent) => {
            if (!start) return;
            const dy = e.touches[0].clientY - start.y;
            const dx = e.touches[0].clientX - start.x;
            if (!pulling) {
                // Up, sideways (a swipe on a row) or already scrolling: not ours.
                if (
                    dy <= 0 ||
                    Math.abs(dx) > dy ||
                    e.touches.length > 1 ||
                    !e.cancelable ||
                    el.scrollTop > 0
                ) {
                    if (dy !== 0 || dx !== 0) start = null;
                    return;
                }
                pulling = true;
                // The row below the finger isn't being pressed any more.
                el.dataset.pulling = "";
            }
            if (e.cancelable) e.preventDefault();
            // iOS's own resistance: the farther, the harder.
            const h = el.clientHeight || 700;
            const far = dy <= 0 ? 0 : (1 - 1 / ((dy * 0.55) / h + 1)) * h;
            show(working ? Math.max(REST, far) : far);
            if (!working && far >= TRIGGER) void run();
        };
        const onEnd = () => {
            if (pulling) show(working ? REST : 0, 380);
            delete el.dataset.pulling;
            start = null;
            pulling = false;
        };

        el.addEventListener("touchstart", onStart, { passive: true });
        el.addEventListener("touchmove", onMove, { passive: false });
        el.addEventListener("touchend", onEnd);
        el.addEventListener("touchcancel", onEnd);
        return () => {
            gone = true;
            setBusy(false);
            el.removeEventListener("touchstart", onStart);
            el.removeEventListener("touchmove", onMove);
            el.removeEventListener("touchend", onEnd);
            el.removeEventListener("touchcancel", onEnd);
            el.style.translate = "";
            el.style.transition = "";
            delete el.dataset.pulling;
            mark.style.opacity = "0";
        };
    }, [scroller, enabled]);

    return (
        <div
            ref={box}
            role="status"
            className="pointer-events-none absolute inset-x-0 top-[calc(60px+var(--safe-top))] flex justify-center opacity-0"
        >
            <LogoMark
                mode={busy ? "draws" : "pulled"}
                style={{ width: MARK_W, height: MARK_H }}
            />
            {busy ? <span className="sr-only">Refreshing</span> : null}
        </div>
    );
}
