"use client";

import { useState } from "react";
import { Phone, PhoneOff, Volume2 } from "lucide-react";
import { type Call, runPhoneCommand, sendSms } from "@/lib/api";
import { newId } from "@/lib/id";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ios/Avatar";
import { Button } from "@/components/ios/Button";
import { useToast } from "@/components/ios/Toast";
import { useApp } from "@/features/app/AppProvider";
import { simLabel } from "@/lib/sim";
import { callerName } from "@/features/calls/calls";

const REPLIES = ["I'll call you back soon.", "Can't talk now. Please text me."];

/** A call ringing on the phone right now: decline it from here, with or without a text. */
export function RingingCard({
    call,
    onDone,
    className,
}: {
    call: Call;
    onDone: () => void;
    className?: string;
}) {
    const { session, simSlot, phoneSims, refreshConversations } = useApp();
    const toast = useToast();
    const [busy, setBusy] = useState<string | null>(null);

    const decline = async (reply?: string) => {
        if (!session) return;
        setBusy(reply ?? "decline");
        let declined = false;
        try {
            await runPhoneCommand(session.pairToken, {
                kind: "decline_call",
                callId: call.id,
            });
            declined = true;
        } catch (e) {
            toast({
                title: "Couldn't Decline",
                body: e instanceof Error ? e.message : undefined,
                tone: "error",
            });
        }
        // Only after a real decline: the call may just have been answered on the phone.
        if (declined && reply) {
            try {
                await sendSms(session.pairToken, {
                    to: call.peer,
                    body: reply,
                    // From the number that was called.
                    simSlotIndex:
                        call.simSlotIndex === 1
                            ? 1
                            : call.simSlotIndex === 0
                              ? 0
                              : simSlot,
                    clientId: newId(),
                });
                toast({ title: "Declined and Texted", tone: "success" });
            } catch {
                toast({ title: "Declined, but the Text Wasn't Sent", tone: "error" });
            }
        } else if (declined) {
            toast({ title: "Call Declined", tone: "success" });
        }
        setBusy(null);
        void refreshConversations({ background: true });
        onDone();
    };

    const answer = async (speaker: boolean) => {
        if (!session) return;
        setBusy(speaker ? "speaker" : "answer");
        try {
            await runPhoneCommand(session.pairToken, {
                kind: "answer_call",
                callId: call.id,
                speaker,
            });
            toast({
                title: speaker ? "Answered on Speaker" : "Answered",
                body: "The call is on your phone.",
                tone: "success",
            });
        } catch (e) {
            toast({
                title: "Couldn't Answer",
                body: e instanceof Error ? e.message : undefined,
                tone: "error",
            });
        }
        setBusy(null);
        onDone();
    };

    const sim = phoneSims.length > 1 ? simLabel(call.simSlotIndex, phoneSims) : null;

    return (
        <section
            aria-label="Incoming call"
            className={cn("bg-cell mb-4 rounded-[26px] p-4", className)}
        >
            <div className="flex items-center gap-3">
                <Avatar name={call.peerName} size={48} />
                <div className="flex min-w-0 flex-1 flex-col">
                    <span className="text-headline truncate" dir="auto">
                        {callerName(call)}
                    </span>
                    <span className="text-subhead text-green truncate">
                        Ringing now{sim ? ` · ${sim}` : ""}
                    </span>
                </div>
            </div>
            <div className="mt-3 flex gap-2 [&_button]:px-3">
                <Button
                    className="flex-1"
                    tone="red"
                    icon={<PhoneOff className="size-[18px]" />}
                    loading={busy === "decline"}
                    disabled={busy !== null}
                    onClick={() => void decline()}
                >
                    Decline
                </Button>
                <Button
                    className="flex-1"
                    tone="green"
                    icon={<Phone fill="currentColor" className="size-[18px]" />}
                    loading={busy === "answer"}
                    disabled={busy !== null}
                    onClick={() => void answer(false)}
                >
                    Answer
                </Button>
                <Button
                    className="flex-1"
                    aria-label="Answer on speaker"
                    variant="gray"
                    tone="label"
                    icon={<Volume2 className="size-[18px]" />}
                    loading={busy === "speaker"}
                    disabled={busy !== null}
                    onClick={() => void answer(true)}
                >
                    Speaker
                </Button>
            </div>
            {call.peer ? (
                <div className="mt-2 flex flex-wrap gap-2">
                    {REPLIES.map((r) => (
                        <Button
                            key={r}
                            size="sm"
                            variant="gray"
                            tone="label"
                            loading={busy === r}
                            disabled={busy !== null}
                            aria-label={`Decline and text: ${r}`}
                            onClick={() => void decline(r)}
                        >
                            {r}
                        </Button>
                    ))}
                </div>
            ) : null}
        </section>
    );
}
