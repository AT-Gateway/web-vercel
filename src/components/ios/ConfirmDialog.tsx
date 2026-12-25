"use client";

import React from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { cn } from "@/lib/utils";
import { useBackDismiss } from "@/hooks/useBackDismiss";

export type ConfirmOptions = {
    title: string;
    message?: string;
    confirmLabel: string;
    destructive?: boolean;
};

/**
 * Confirmation: a centered glass alert with capsule buttons, as iOS 26 and later show it.
 */
export function ConfirmDialog({
    open,
    onOpenChange,
    title,
    message,
    confirmLabel,
    destructive = true,
    onConfirm,
}: ConfirmOptions & {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onConfirm: () => void;
}) {
    useBackDismiss(open, () => onOpenChange(false));

    const confirm = () => {
        // Confirm first: useConfirm resolves on the first call it receives.
        onConfirm();
        onOpenChange(false);
    };

    return (
        <Dialog.Root open={open} onOpenChange={onOpenChange}>
            <Dialog.Portal>
                <Dialog.Overlay className="data-[state=closed]:animate-fade-out data-[state=open]:animate-fade-in fixed inset-0 z-[70] bg-[var(--scrim)]" />
                <Dialog.Content
                    className={cn(
                        "glass-strong fixed top-1/2 left-1/2 z-[70] w-[300px] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-[34px] outline-none",
                        "data-[state=closed]:animate-pop-out data-[state=open]:animate-pop-in"
                    )}
                >
                    <div className="px-6 pt-5 pb-5 text-start">
                        <Dialog.Title className="text-headline">{title}</Dialog.Title>
                        {message ? (
                            <Dialog.Description className="text-subhead text-label-2 mt-1.5">
                                {message}
                            </Dialog.Description>
                        ) : (
                            <Dialog.Description className="sr-only">
                                {title}
                            </Dialog.Description>
                        )}
                    </div>
                    <div className="flex gap-2 px-3.5 pb-3.5">
                        <Dialog.Close asChild>
                            <button
                                type="button"
                                autoFocus
                                className="tap bg-fill-3 text-body min-h-12 flex-1 rounded-full font-semibold active:brightness-90"
                            >
                                Cancel
                            </button>
                        </Dialog.Close>
                        <button
                            type="button"
                            onClick={confirm}
                            className={cn(
                                "tap text-body min-h-12 flex-1 rounded-full font-semibold text-white active:brightness-90",
                                destructive ? "bg-red" : "bg-tint"
                            )}
                        >
                            {confirmLabel}
                        </button>
                    </div>
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    );
}

type PendingConfirm = ConfirmOptions & { resolve: (v: boolean) => void };

/**
 * Imperative helper: `const [dialog, confirm, cancel] = useConfirm(); await confirm({...})`.
 *
 * `cancel()` resolves a pending confirm as `false` and removes the dialog
 * (call it when the owning screen closes). Each promise resolves exactly once;
 * asking again while one is pending resolves the old one as `false`.
 */
export function useConfirm(): [
    React.ReactNode,
    (opts: ConfirmOptions) => Promise<boolean>,
    () => void,
] {
    const [state, setState] = React.useState<PendingConfirm | null>(null);
    const [open, setOpen] = React.useState(false);
    // Mirrors `state`, updated synchronously so ask/cancel never see a stale one.
    const stateRef = React.useRef<PendingConfirm | null>(null);

    const ask = React.useCallback(
        (opts: ConfirmOptions) =>
            new Promise<boolean>((settle) => {
                stateRef.current?.resolve(false);
                let done = false;
                const resolve = (v: boolean) => {
                    if (done) return;
                    done = true;
                    settle(v);
                };
                const next = { ...opts, resolve };
                stateRef.current = next;
                setState(next);
                setOpen(true);
            }),
        []
    );

    const cancel = React.useCallback(() => {
        stateRef.current?.resolve(false);
        stateRef.current = null;
        setOpen(false);
        setState(null);
    }, []);

    const node = state ? (
        <ConfirmDialog
            open={open}
            onOpenChange={(o) => {
                setOpen(o);
                if (!o) state.resolve(false);
            }}
            title={state.title}
            message={state.message}
            confirmLabel={state.confirmLabel}
            destructive={state.destructive}
            onConfirm={() => state.resolve(true)}
        />
    ) : null;

    return [node, ask, cancel];
}
