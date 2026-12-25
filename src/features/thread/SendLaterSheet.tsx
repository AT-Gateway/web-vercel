"use client";

import { useEffect, useMemo, useState } from "react";
import { scheduleSms } from "@/lib/api";
import { formatDateTime, formatTime } from "@/lib/format";
import { newId } from "@/lib/id";
import { Button } from "@/components/ios/Button";
import { List, Row, Section } from "@/components/ios/List";
import { Sheet, SheetBody, SheetClose, SheetHeader } from "@/components/ios/Sheet";
import { useToast } from "@/components/ios/Toast";
import { useApp } from "@/features/app/AppProvider";
import { SCHEDULED_EVENT } from "@/features/thread/ScheduledBubbles";

/** Local time in the form a datetime-local field wants. */
function toField(ts: number): string {
    const d = new Date(ts - new Date(ts).getTimezoneOffset() * 60_000);
    return d.toISOString().slice(0, 16);
}

function at(daysAhead: number, hour: number): number {
    const d = new Date();
    return new Date(
        d.getFullYear(),
        d.getMonth(),
        d.getDate() + daysAhead,
        hour
    ).getTime();
}

export function SendLaterSheet({
    open,
    onOpenChange,
    text,
    onScheduled,
}: {
    open: boolean;
    onOpenChange: (o: boolean) => void;
    text: string;
    onScheduled: () => void;
}) {
    const { session, activePeer, simSlot } = useApp();
    const toast = useToast();
    const [when, setWhen] = useState("");
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        if (open) setWhen(toField(Math.ceil(Date.now() / 3_600_000 + 0.25) * 3_600_000));
    }, [open]);

    const quick = useMemo(() => {
        if (!open) return [];
        const now = Date.now();
        return [
            { label: "In 1 Hour", ts: now + 3_600_000 },
            { label: "Tonight", ts: at(0, 20) },
            { label: "Tomorrow Morning", ts: at(1, 9) },
            { label: "Tomorrow Evening", ts: at(1, 18) },
        ].filter((q) => q.ts > now + 10 * 60_000);
    }, [open]);

    const schedule = async (sendAt: number) => {
        if (!session || !activePeer || busy) return;
        if (!(sendAt > Date.now())) {
            toast({ title: "Choose a Time in the Future", tone: "error" });
            return;
        }
        setBusy(true);
        try {
            await scheduleSms(session.pairToken, {
                to: activePeer,
                body: text,
                simSlotIndex: simSlot,
                sendAt,
                clientId: newId(),
            });
            window.dispatchEvent(new Event(SCHEDULED_EVENT));
            toast({ title: "Scheduled", body: formatDateTime(sendAt), tone: "success" });
            onScheduled();
            onOpenChange(false);
        } catch (e) {
            toast({
                title: "Couldn't Schedule",
                body: e instanceof Error ? e.message : undefined,
                tone: "error",
            });
        } finally {
            setBusy(false);
        }
    };

    return (
        <Sheet
            open={open}
            onOpenChange={onOpenChange}
            detent="auto"
            description="Choose when to send this text"
        >
            <SheetHeader
                title="Send Later"
                leading={<SheetClose onClick={() => onOpenChange(false)} />}
                trailing={
                    <Button
                        size="bar"
                        loading={busy}
                        disabled={!when}
                        onClick={() => void schedule(new Date(when).getTime())}
                    >
                        Schedule
                    </Button>
                }
            />
            <SheetBody className="pt-2">
                <List>
                    <Section>
                        {quick.map((q) => (
                            <Row
                                key={q.label}
                                title={q.label}
                                value={formatTime(q.ts)}
                                disabled={busy}
                                onClick={() => void schedule(q.ts)}
                            />
                        ))}
                    </Section>
                    <Section footer="Your phone has to be on and connected at that time. If it isn't, the text goes out when it reconnects.">
                        <Row
                            as="label"
                            title="Date and Time"
                            accessory={
                                <input
                                    type="datetime-local"
                                    value={when}
                                    min={toField(Date.now())}
                                    onChange={(e) => setWhen(e.target.value)}
                                    className="text-body text-tint min-w-0 bg-transparent text-right outline-none"
                                />
                            }
                        />
                    </Section>
                </List>
            </SheetBody>
        </Sheet>
    );
}
