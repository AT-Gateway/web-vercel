"use client";

import { useEffect, useState } from "react";
import {
    ArrowDownLeft,
    ArrowUpRight,
    Check,
    Hand,
    MessageCircle,
    Pencil,
    Phone,
    UserPlus,
} from "lucide-react";
import { type Call, listCalls } from "@/lib/api";
import { formatListDate, formatTime } from "@/lib/format";
import { threadIdForPeer } from "@/lib/phone";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ios/Avatar";
import { Button } from "@/components/ios/Button";
import { useConfirm } from "@/components/ios/ConfirmDialog";
import { List, Row, Section } from "@/components/ios/List";
import { Sheet, SheetBody, SheetClose, SheetHeader } from "@/components/ios/Sheet";
import { useToast } from "@/components/ios/Toast";
import { useApp } from "@/features/app/AppProvider";
import { CALL_LABEL } from "@/features/calls/calls";
import { ContactForm } from "@/features/contacts/ContactForm";
import { samePerson, toggleFavorite, useFavorites } from "@/features/contacts/favorites";
import { showNumber } from "@/lib/phoneNumber";

/** Someone in Contacts or Calls; "new" opens an empty form. */
export type Person = { name: string | null; numbers: string[] };

function Action({
    icon,
    label,
    onClick,
}: {
    icon: React.ReactNode;
    label: string;
    onClick: () => void;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            className="tap flex w-[76px] flex-col items-center gap-1.5 active:opacity-60"
        >
            <span
                aria-hidden
                className="bg-fill-2 flex size-[52px] items-center justify-center rounded-full [&_svg]:size-[22px]"
            >
                {icon}
            </span>
            <span className="text-caption-1 font-medium">{label}</span>
        </button>
    );
}

/** A person's page: from Contacts, or from a name in Calls. */
export function PersonSheet({
    person,
    onClose,
    onCall,
    onSaved,
}: {
    person: Person | "new" | null;
    onClose: () => void;
    onCall: (number: string) => void;
    onSaved?: () => void;
}) {
    // The sheet keeps its content while it slides away.
    const [shown, setShown] = useState(person);
    if (person && person !== shown) setShown(person);
    return (
        <Sheet
            open={person !== null}
            onOpenChange={(o) => !o && onClose()}
            description="Contact details"
        >
            {shown === "new" ? (
                <Editor onDone={onClose} onCancel={onClose} onSaved={onSaved} />
            ) : shown ? (
                <Page
                    key={shown.numbers[0]}
                    person={shown}
                    onClose={onClose}
                    onCall={onCall}
                    onSaved={onSaved}
                />
            ) : null}
        </Sheet>
    );
}

function Editor({
    name: startName = "",
    number: startNumber = "",
    onDone,
    onCancel,
    onSaved,
}: {
    name?: string;
    number?: string;
    onDone: (name: string) => void;
    onCancel: () => void;
    onSaved?: () => void;
}) {
    const { saveContact } = useApp();
    const [name, setName] = useState(startName);
    const [number, setNumber] = useState(startNumber);
    const [saving, setSaving] = useState(false);
    const [confirmNode, confirm] = useConfirm();
    const valid = name.trim().length > 0 && number.trim().length > 0;

    const cancel = async () => {
        if (name !== startName || number !== startNumber) {
            const ok = await confirm({
                title: "Discard Changes?",
                confirmLabel: "Discard Changes",
            });
            if (!ok) return;
        }
        onCancel();
    };

    const save = async () => {
        if (!valid || saving) return;
        setSaving(true);
        const saved = await saveContact(name.trim(), number.trim());
        setSaving(false);
        if (!saved) return;
        onSaved?.();
        onDone(name.trim());
    };

    return (
        <>
            <SheetHeader
                title={startName ? "Edit Contact" : "New Contact"}
                leading={<SheetClose label="Cancel" onClick={() => void cancel()} />}
                trailing={
                    <Button
                        size="bar"
                        className="w-11 !px-0"
                        aria-label="Done"
                        icon={<Check className="size-[22px]" strokeWidth={2.6} />}
                        disabled={!valid}
                        loading={saving}
                        onClick={save}
                    />
                }
            />
            <SheetBody className="pt-4">
                <div className="mb-6 flex justify-center">
                    <Avatar name={name || null} size={88} />
                </div>
                <ContactForm
                    name={name}
                    number={number}
                    onName={setName}
                    onNumber={setNumber}
                    onSubmit={save}
                    lockNumber={Boolean(startNumber)}
                />
            </SheetBody>
            {confirmNode}
        </>
    );
}

function Page({
    person,
    onClose,
    onCall,
    onSaved,
}: {
    person: Person;
    onClose: () => void;
    onCall: (number: string) => void;
    onSaved?: () => void;
}) {
    const { session, openThread, conversations, blockThread, unblockThread } = useApp();
    const toast = useToast();
    const favorites = useFavorites();
    const [confirmNode, confirm] = useConfirm();
    const [editing, setEditing] = useState(false);
    const [name, setName] = useState(person.name);
    const [calls, setCalls] = useState<Call[]>([]);
    const [blocking, setBlocking] = useState(false);
    const token = session?.pairToken;
    const { numbers } = person;
    const number = numbers[0];
    const title = name || showNumber(number);
    const favorite = favorites.some((f) => samePerson(f.number, number));
    const conversation = conversations.find((c) =>
        numbers.some((n) => threadIdForPeer(n) === c.threadId)
    );
    const blocked = Boolean(conversation?.blocked);

    useEffect(() => {
        if (!token) return;
        let stale = false;
        listCalls(token, { limit: 100 })
            .then((r) => {
                if (stale) return;
                setCalls(
                    r.calls
                        .filter(
                            (c) => c.peer && numbers.some((n) => samePerson(n, c.peer))
                        )
                        .slice(0, 5)
                );
            })
            .catch(() => {});
        return () => {
            stale = true;
        };
    }, [token, numbers]);

    if (editing) {
        return (
            <Editor
                name={name ?? ""}
                number={number}
                onCancel={() => setEditing(false)}
                onSaved={onSaved}
                onDone={(saved) => {
                    setName(saved);
                    setEditing(false);
                }}
            />
        );
    }

    const message = () => {
        onClose();
        openThread({
            threadId: conversation?.threadId,
            peer: conversation?.peer ?? number,
            name,
        });
    };

    const copy = async (n: string) => {
        try {
            await navigator.clipboard.writeText(n);
            toast({ title: "Number Copied", tone: "success" });
        } catch {
            toast({ title: "Couldn't Copy", tone: "error" });
        }
    };

    const toggleBlock = async () => {
        const tid = conversation?.threadId || threadIdForPeer(number);
        if (!blocked) {
            const ok = await confirm({
                title: `Block ${title}?`,
                message: "New messages from this number won't be saved or forwarded.",
                confirmLabel: "Block Contact",
            });
            if (!ok) return;
        }
        setBlocking(true);
        await (blocked ? unblockThread(tid) : blockThread(tid, number));
        setBlocking(false);
    };

    return (
        <>
            <div
                aria-hidden
                className="pointer-events-none absolute inset-x-0 top-0 h-[340px] rounded-t-[inherit] opacity-80"
                style={{
                    backgroundImage:
                        "linear-gradient(to bottom, var(--avatar-bottom), color-mix(in srgb, var(--avatar-bottom) 30%, transparent) 55%, transparent)",
                }}
            />
            <SheetHeader
                title={<span className="sr-only">{title}</span>}
                trailing={<SheetClose onClick={onClose} />}
            />
            <SheetBody>
                <div className="relative flex flex-col items-center px-6 pb-7 text-center">
                    <Avatar name={name} size={120} />
                    <h2
                        dir="auto"
                        className="text-title-1 mt-3 font-bold text-balance wrap-anywhere"
                    >
                        {title}
                    </h2>
                    {blocked ? (
                        <span className="bg-red/12 text-footnote text-red mt-2 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-semibold">
                            <Hand className="size-3.5" strokeWidth={2.5} /> Blocked
                        </span>
                    ) : null}
                    <div className="mt-4 flex justify-center gap-3">
                        <Action
                            icon={<MessageCircle fill="currentColor" />}
                            label="Message"
                            onClick={message}
                        />
                        <Action
                            icon={<Phone fill="currentColor" strokeWidth={1} />}
                            label="Call"
                            onClick={() => {
                                onClose();
                                onCall(number);
                            }}
                        />
                        <Action
                            icon={name ? <Pencil /> : <UserPlus />}
                            label={name ? "Edit" : "Add"}
                            onClick={() => setEditing(true)}
                        />
                    </div>
                </div>

                <List className="relative">
                    <Section>
                        {numbers.map((n) => (
                            <Row
                                key={n}
                                title={<span className="text-subhead">phone</span>}
                                subtitle={
                                    <span className="text-body text-tint">{showNumber(n)}</span>
                                }
                                ariaLabel={`Call ${showNumber(n)}`}
                                onClick={() => {
                                    onClose();
                                    onCall(n);
                                }}
                            />
                        ))}
                    </Section>

                    {calls.length ? (
                        <Section header="Recent Calls">
                            {calls.map((c) => {
                                const day = formatListDate(c.startedAt);
                                const time = formatTime(c.startedAt);
                                const Arrow =
                                    c.state === "outgoing" ? ArrowUpRight : ArrowDownLeft;
                                return (
                                    <Row
                                        key={c.id}
                                        icon={
                                            <Arrow
                                                aria-hidden
                                                className={cn(
                                                    "size-[18px]",
                                                    c.state === "missed"
                                                        ? "text-red"
                                                        : "text-label-2"
                                                )}
                                            />
                                        }
                                        title={
                                            <span
                                                className={cn(
                                                    c.state === "missed" && "text-red"
                                                )}
                                            >
                                                {CALL_LABEL[c.state]}
                                            </span>
                                        }
                                        value={day === time ? time : `${day} ${time}`}
                                    />
                                );
                            })}
                        </Section>
                    ) : null}

                    <Section
                        footer={
                            blocked
                                ? "Messages from this number are discarded and never saved."
                                : undefined
                        }
                    >
                        {name ? (
                            <Row
                                title={
                                    favorite
                                        ? "Remove from Favorites"
                                        : "Add to Favorites"
                                }
                                tone="tint"
                                onClick={() => toggleFavorite({ name, number })}
                            />
                        ) : null}
                        <Row
                            title="Copy Number"
                            tone="tint"
                            onClick={() => void copy(number)}
                        />
                        <Row
                            title={blocked ? "Unblock Texts" : "Block Texts"}
                            tone={blocked ? "tint" : "red"}
                            disabled={blocking}
                            onClick={() => void toggleBlock()}
                        />
                    </Section>
                </List>
            </SheetBody>
            {confirmNode}
        </>
    );
}
