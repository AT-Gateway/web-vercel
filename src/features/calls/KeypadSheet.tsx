"use client";

import { useEffect, useRef, useState } from "react";
import { Delete, Phone } from "lucide-react";
import { type PhoneCommand, runPhoneCommand } from "@/lib/api";
import { normalizeDial } from "@/lib/controls";
import { checkUssd } from "@/lib/ussd";
import { cn } from "@/lib/utils";
import { SegmentedControl } from "@/components/ios/SegmentedControl";
import { Sheet, SheetBody, SheetClose, SheetHeader } from "@/components/ios/Sheet";
import { Spinner } from "@/components/ios/Spinner";
import { useToast } from "@/components/ios/Toast";
import { useApp } from "@/features/app/AppProvider";
import { showNumber } from "@/lib/phoneNumber";

const KEYS: Array<[string, string]> = [
    ["1", ""],
    ["2", "ABC"],
    ["3", "DEF"],
    ["4", "GHI"],
    ["5", "JKL"],
    ["6", "MNO"],
    ["7", "PQRS"],
    ["8", "TUV"],
    ["9", "WXYZ"],
    ["*", ""],
    ["0", "+"],
    ["#", ""],
];

/** Dials from the phone: a number starts a call there, a code like *140# is answered here. */
export function KeypadSheet({
    open,
    onOpenChange,
    initial = "",
}: {
    open: boolean;
    onOpenChange: (o: boolean) => void;
    initial?: string;
}) {
    const { session, phoneSims, simSlot, setSimSlot } = useApp();
    const toast = useToast();
    const [value, setValue] = useState(initial);
    const [busy, setBusy] = useState(false);
    const [answer, setAnswer] = useState<{ text: string; error?: boolean } | null>(null);
    const hold = useRef<number | null>(null);
    const held = useRef(false);

    useEffect(() => {
        if (!open) return;
        setValue(initial);
        setAnswer(null);
    }, [open, initial]);

    const type = (k: string) => {
        setAnswer(null);
        setValue((v) => (v + k).slice(0, 40));
    };
    const isCode = /^[*#]/.test(value);

    const dial = async () => {
        if (!session || busy) return;
        let command: PhoneCommand;
        if (isCode) {
            const check = checkUssd(value);
            if (!check.ok) return setAnswer({ text: check.error, error: true });
            command = { kind: "ussd", code: check.code, sim: simSlot };
        } else {
            const number = normalizeDial(value);
            if (!number) return setAnswer({ text: "Enter a phone number.", error: true });
            command = { kind: "dial", number, sim: simSlot };
        }
        setBusy(true);
        setAnswer(null);
        try {
            const result = await runPhoneCommand(session.pairToken, command);
            if (isCode) {
                setAnswer({ text: result || "The carrier sent no text back." });
            } else {
                toast({
                    title: "Calling on Your Phone",
                    body: "Pick up the phone to talk.",
                    tone: "success",
                });
                onOpenChange(false);
            }
        } catch (e) {
            setAnswer({
                text: e instanceof Error ? e.message : "The phone couldn't do that.",
                error: true,
            });
        } finally {
            setBusy(false);
        }
    };

    return (
        <Sheet open={open} onOpenChange={onOpenChange} description="Dial a number">
            <SheetHeader
                title="Keypad"
                trailing={<SheetClose onClick={() => onOpenChange(false)} />}
            />
            <SheetBody className="flex flex-col items-center px-6 pb-8">
                <input
                    value={showNumber(value)}
                    onChange={(e) => {
                        setAnswer(null);
                        setValue(e.target.value.replace(/[^\d+*#۰-۹٠-٩]/g, ""));
                    }}
                    onKeyDown={(e) => {
                        if (e.key === "Enter") void dial();
                    }}
                    aria-label="Number or code"
                    // The keys below are the keyboard.
                    inputMode="none"
                    autoComplete="off"
                    dir="ltr"
                    maxLength={40}
                    className="mt-2 min-h-14 w-full bg-transparent text-center text-[2.1rem] leading-tight tracking-tight tabular-nums outline-none"
                />
                <p
                    role="status"
                    dir="auto"
                    className={cn(
                        "text-subhead mb-3 min-h-10 max-w-[320px] text-center whitespace-pre-wrap select-text",
                        answer?.error
                            ? "text-red"
                            : answer
                              ? "text-label"
                              : "text-label-2"
                    )}
                >
                    {answer?.text ??
                        (busy && isCode
                            ? "Waiting for the carrier…"
                            : "Calls start on your phone. Codes like *140# are answered here.")}
                </p>
                <div className="grid grid-cols-3 gap-x-6 gap-y-3.5">
                    {KEYS.map(([k, letters]) => (
                        <button
                            key={k}
                            type="button"
                            aria-label={k === "*" ? "Star" : k === "#" ? "Pound" : k}
                            onPointerDown={() => {
                                held.current = false;
                                if (k !== "0") return;
                                hold.current = window.setTimeout(() => {
                                    held.current = true;
                                    type("+");
                                }, 450);
                            }}
                            onPointerUp={() => {
                                if (hold.current) window.clearTimeout(hold.current);
                            }}
                            onPointerCancel={() => {
                                if (hold.current) window.clearTimeout(hold.current);
                            }}
                            onClick={() => {
                                if (!held.current) type(k);
                                held.current = false;
                            }}
                            className="tap bg-fill-3 active:bg-fill flex size-[76px] flex-col items-center justify-center rounded-full"
                        >
                            <span className="text-[2rem] leading-none">{k}</span>
                            {letters ? (
                                <span className="mt-0.5 text-[10px] leading-none font-bold tracking-[0.12em]">
                                    {letters}
                                </span>
                            ) : null}
                        </button>
                    ))}
                    <span />
                    <button
                        type="button"
                        aria-label={isCode ? "Dial code" : "Call"}
                        disabled={!value || busy}
                        onClick={() => void dial()}
                        className="tap bg-green flex size-[76px] items-center justify-center rounded-full text-white active:brightness-90 disabled:opacity-40"
                    >
                        {busy ? (
                            <Spinner size={26} className="text-white" />
                        ) : (
                            <Phone
                                className="size-8"
                                fill="currentColor"
                                strokeWidth={0}
                            />
                        )}
                    </button>
                    <button
                        type="button"
                        aria-label="Delete"
                        disabled={!value}
                        onClick={() => {
                            setAnswer(null);
                            setValue((v) => v.slice(0, -1));
                        }}
                        className="tap text-label-2 flex size-[76px] items-center justify-center rounded-full active:opacity-50 disabled:opacity-0"
                    >
                        <Delete className="size-7" />
                    </button>
                </div>
                {phoneSims.length !== 1 ? (
                    <SegmentedControl
                        className="mt-6 w-full max-w-[276px]"
                        label="SIM card"
                        value={String(simSlot) as "0" | "1"}
                        onChange={(s) => setSimSlot(s === "1" ? 1 : 0)}
                        segments={([0, 1] as const).map((s) => {
                            const card = phoneSims.find((c) => c.slot === s);
                            return {
                                value: String(s) as "0" | "1",
                                label: card?.carrier || `SIM ${s + 1}`,
                            };
                        })}
                    />
                ) : null}
            </SheetBody>
        </Sheet>
    );
}
