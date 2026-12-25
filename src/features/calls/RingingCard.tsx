"use client";

import { useState } from "react";
import { PhoneOff } from "lucide-react";
import { type Call, runPhoneCommand, sendSms } from "@/lib/api";
import { newId } from "@/lib/id";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ios/Avatar";
import { Button } from "@/components/ios/Button";
import { useToast } from "@/components/ios/Toast";
import { useApp } from "@/features/app/AppProvider";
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
    const { session, simSlot, refreshConversations } = useApp();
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
                    simSlotIndex: simSlot,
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
                    <span className="text-subhead text-green">Ringing now</span>
                </div>
                <Button
                    tone="red"
                    icon={<PhoneOff className="size-[18px]" />}
                    loading={busy === "decline"}
                    disabled={busy !== null}
                    onClick={() => void decline()}
                >
                    Decline
                </Button>
            </div>
            {call.peer ? (
                <div className="mt-3 flex flex-wrap gap-2">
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
