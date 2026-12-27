"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarClock } from "lucide-react";
import {
    cancelScheduled,
    getAutoReply,
    listScheduled,
    saveAutoReply,
    type ScheduledText,
} from "@/lib/api";
import { type AutoReply, DEFAULT_AUTO_REPLY } from "@/lib/controls";
import { formatDateTime } from "@/lib/format";
import { Button } from "@/components/ios/Button";
import { ContentUnavailable } from "@/components/ios/ContentUnavailable";
import { List, Row, Section } from "@/components/ios/List";
import { SegmentedControl } from "@/components/ios/SegmentedControl";
import { Sheet, SheetBody, SheetClose, SheetHeader } from "@/components/ios/Sheet";
import { Spinner } from "@/components/ios/Spinner";
import { Switch } from "@/components/ios/Switch";
import { useToast } from "@/components/ios/Toast";
import { useApp } from "@/features/app/AppProvider";
import { showNumber } from "@/lib/phoneNumber";

type SheetProps = { open: boolean; onOpenChange: (o: boolean) => void };

export function AutoReplySheet({
    open,
    onOpenChange,
    onSaved,
}: SheetProps & { onSaved: (a: AutoReply) => void }) {
    const { session } = useApp();
    const token = session?.pairToken;
    const toast = useToast();
    const [draft, setDraft] = useState<AutoReply | null>(null);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (!open || !token) return;
        let stale = false;
        setDraft(null);
        getAutoReply(token)
            .then((r) => !stale && setDraft(r.autoReply))
            .catch(() => {
                if (stale) return;
                toast({ title: "Can't Load Auto-Reply", tone: "error" });
                onOpenChange(false);
            });
        return () => {
            stale = true;
        };
    }, [open, token, toast, onOpenChange]);

    const save = async () => {
        if (!draft || !token) return;
        setSaving(true);
        try {
            const r = await saveAutoReply(token, draft);
            onSaved(r.autoReply);
            onOpenChange(false);
        } catch (e) {
            toast({
                title: "Couldn't Save",
                body: e instanceof Error ? e.message : undefined,
                tone: "error",
            });
        } finally {
            setSaving(false);
        }
    };

    return (
        <Sheet
            open={open}
            onOpenChange={onOpenChange}
            description="Missed call auto-reply"
        >
            <SheetHeader
                title="Missed Call Reply"
                leading={<SheetClose onClick={() => onOpenChange(false)} />}
                trailing={
                    <Button
                        size="bar"
                        loading={saving}
                        disabled={!draft || !draft.text.trim()}
                        onClick={() => void save()}
                    >
                        Save
                    </Button>
                }
            />
            <SheetBody className="pt-2">
                {!draft ? (
                    <div className="flex justify-center py-12">
                        <Spinner />
                    </div>
                ) : (
                    <List>
                        <Section footer="Texts people who called and weren't answered, at most once every 6 hours each. Your carrier charges for each text as usual.">
                            <Row
                                title="Reply to Missed Calls"
                                accessory={
                                    <Switch
                                        label="Reply to missed calls"
                                        checked={draft.on}
                                        onChange={(on) => setDraft({ ...draft, on })}
                                    />
                                }
                            />
                            <Row
                                title="Only My Contacts"
                                accessory={
                                    <Switch
                                        label="Only my contacts"
                                        checked={draft.contactsOnly}
                                        onChange={(contactsOnly) =>
                                            setDraft({ ...draft, contactsOnly })
                                        }
                                    />
                                }
                            />
                        </Section>
                        <Section header="Message">
                            <textarea
                                value={draft.text}
                                onChange={(e) =>
                                    setDraft({ ...draft, text: e.target.value })
                                }
                                rows={3}
                                dir="auto"
                                maxLength={300}
                                aria-label="Reply text"
                                placeholder={DEFAULT_AUTO_REPLY.text}
                                className="text-body block w-full resize-none bg-transparent px-4 py-3 outline-none"
                            />
                        </Section>
                        <Section header="Send From">
                            <div className="p-3">
                                <SegmentedControl
                                    label="SIM card"
                                    value={String(draft.sim) as "0" | "1"}
                                    onChange={(s) =>
                                        setDraft({ ...draft, sim: s === "1" ? 1 : 0 })
                                    }
                                    segments={[
                                        { value: "0", label: "SIM 1" },
                                        { value: "1", label: "SIM 2" },
                                    ]}
                                />
                            </div>
                        </Section>
                    </List>
                )}
            </SheetBody>
        </Sheet>
    );
}

export function ScheduledSheet({
    open,
    onOpenChange,
    onCount,
}: SheetProps & { onCount: (n: number) => void }) {
    const { session, openThread } = useApp();
    const token = session?.pairToken;
    const toast = useToast();
    const [items, setItems] = useState<ScheduledText[] | null>(null);
    const [failed, setFailed] = useState(false);

    const load = useCallback(async () => {
        if (!token) return;
        try {
            const r = await listScheduled(token);
            setItems(r.scheduled);
            setFailed(false);
            onCount(r.scheduled.length);
        } catch {
            setFailed(true);
        }
    }, [token, onCount]);

    useEffect(() => {
        if (open) void load();
    }, [open, load]);

    const cancel = async (id: string) => {
        if (!token) return;
        try {
            await cancelScheduled(token, id);
        } catch (e) {
            toast({
                title: "Couldn't Cancel",
                body: e instanceof Error ? e.message : undefined,
                tone: "error",
            });
        }
        void load();
    };

    return (
        <Sheet open={open} onOpenChange={onOpenChange} description="Texts to send later">
            <SheetHeader
                title="Scheduled Texts"
                trailing={<SheetClose onClick={() => onOpenChange(false)} />}
            />
            <SheetBody className="pt-2">
                {items === null ? (
                    failed ? (
                        <ContentUnavailable
                            title="Can't Load Scheduled Texts"
                            actions={
                                <Button variant="gray" onClick={() => void load()}>
                                    Try Again
                                </Button>
                            }
                        />
                    ) : (
                        <div className="flex justify-center py-12">
                            <Spinner />
                        </div>
                    )
                ) : items.length === 0 ? (
                    <ContentUnavailable
                        icon={<CalendarClock />}
                        title="Nothing Scheduled"
                        description="In a conversation, write a text, then hold the send button to choose a time."
                    />
                ) : (
                    <ul className="flex flex-col gap-3 px-4 pb-8">
                        {items.map((s) => (
                            <li key={s.id} className="bg-cell rounded-[24px] p-4">
                                <p dir="auto" className="text-headline truncate">
                                    {s.peerName || showNumber(s.peer)}
                                </p>
                                <p className="text-footnote text-label-2">
                                    {formatDateTime(s.sendAt)} · SIM {s.simSlotIndex + 1}
                                </p>
                                <p
                                    dir="auto"
                                    className="text-callout mt-2 line-clamp-4 whitespace-pre-wrap"
                                >
                                    {s.body}
                                </p>
                                <div className="mt-3 flex gap-2">
                                    <Button
                                        size="sm"
                                        variant="gray"
                                        onClick={() =>
                                            openThread({
                                                threadId: s.threadId,
                                                peer: s.peer,
                                                name: s.peerName,
                                            })
                                        }
                                    >
                                        Open Chat
                                    </Button>
                                    <Button
                                        size="sm"
                                        variant="tinted"
                                        tone="red"
                                        onClick={() => void cancel(s.id)}
                                    >
                                        Cancel Text
                                    </Button>
                                </div>
                            </li>
                        ))}
                    </ul>
                )}
            </SheetBody>
        </Sheet>
    );
}
