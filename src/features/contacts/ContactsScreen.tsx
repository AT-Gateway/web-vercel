"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Plus, SearchX, UsersRound, WifiOff } from "lucide-react";
import { type Contact, listContacts } from "@/lib/api";
import { normalizeDigits } from "@/lib/phone";
import { loadCachedList, saveCachedList } from "@/lib/storage";
import { Button, IconButton } from "@/components/ios/Button";
import { ContentUnavailable } from "@/components/ios/ContentUnavailable";
import { Screen } from "@/components/ios/Screen";
import { SearchField } from "@/components/ios/SearchField";
import { Spinner } from "@/components/ios/Spinner";
import { useBackDismiss } from "@/hooks/useBackDismiss";
import { blurActiveField } from "@/hooks/useDismissKeyboardOnDrag";
import { useApp } from "@/features/app/AppProvider";
import { useTabSearch } from "@/features/app/tabSearch";
import { samePerson } from "@/features/contacts/favorites";
import { type Person, PersonSheet } from "@/features/contacts/PersonSheet";

/** As many as the server gives at once. */
const LIMIT = 2_000;

type Entry = Person & { name: string };
type Letter = { id: string; people: Entry[] };

function byLetter(contacts: Contact[], query: string): Letter[] {
    const q = query.trim().toLocaleLowerCase();
    const digits = normalizeDigits(q).replace(/\D/g, "");
    const people = new Map<string, Entry>();
    for (const c of contacts) {
        const number = c.rawNumber || c.norm;
        if (
            q &&
            !c.displayName.toLocaleLowerCase().includes(q) &&
            !(digits && normalizeDigits(number).replace(/\D/g, "").includes(digits))
        )
            continue;
        const person = people.get(c.displayName);
        if (!person)
            people.set(c.displayName, { name: c.displayName, numbers: [number] });
        else if (!person.numbers.some((n) => samePerson(n, number)))
            person.numbers.push(number);
    }
    const letters = new Map<string, Entry[]>();
    for (const p of people.values()) {
        const first = Array.from(p.name.trim())[0] ?? "";
        const id = /\p{L}/u.test(first)
            ? (Array.from(first.normalize("NFD"))[0] ?? first).toLocaleUpperCase()
            : "#";
        letters.set(id, [...(letters.get(id) ?? []), p]);
    }
    return [...letters]
        .map(([id, list]) => ({
            id,
            people: list.sort((a, b) => a.name.localeCompare(b.name)),
        }))
        .sort((a, b) =>
            (a.id === "#") !== (b.id === "#")
                ? a.id === "#"
                    ? 1
                    : -1
                : a.id.localeCompare(b.id)
        );
}

/** The Contacts tab: everyone in the phone's contacts. */
export function ContactsScreen({
    active,
    onKeypad,
}: {
    active: boolean;
    onKeypad: (number?: string) => void;
}) {
    const { session, activeThreadId } = useApp();
    const token = session?.pairToken;
    const search = useTabSearch("contacts");
    const { query, setQuery } = search;
    const [contacts, setContacts] = useState<Contact[] | null>(null);
    const [error, setError] = useState(false);
    const [person, setPerson] = useState<Person | "new" | null>(null);
    const rootRef = useRef<HTMLDivElement>(null);
    const letters = useMemo(() => byLetter(contacts ?? [], query), [contacts, query]);

    const pairingId = session?.pairingId ?? "";
    const shown = useRef("");
    // What was here last time, until the answer comes.
    useEffect(() => {
        const last = loadCachedList<Contact>(pairingId, "contacts");
        if (!last) return;
        setContacts((prev) => prev ?? last);
    }, [pairingId]);

    const load = useCallback(async () => {
        if (!token) return;
        try {
            const r = await listContacts(token, undefined, LIMIT);
            const list = r.contacts ?? [];
            // The same names again shouldn't be sorted and drawn again.
            const text = JSON.stringify(list);
            if (text !== shown.current) {
                shown.current = text;
                setContacts(list);
                saveCachedList(pairingId, "contacts", list);
            }
            setError(false);
        } catch {
            setError(true);
        }
    }, [token, pairingId]);

    useEffect(() => {
        if (active) void load();
    }, [active, load]);

    // A chat opened from here (or a notification) covers this screen.
    useEffect(() => {
        if (activeThreadId || !active) setPerson(null);
    }, [activeThreadId, active]);

    // Android Back clears the search first.
    useBackDismiss(active && query.length > 0, () => {
        setQuery("");
        blurActiveField();
    });

    const jump = useCallback((id: string) => {
        const root = rootRef.current;
        const scroller = root?.querySelector<HTMLElement>("[data-tab-scroll]");
        const target = root?.querySelector<HTMLElement>(
            `[data-letter="${CSS.escape(id)}"]`
        );
        if (!scroller || !target) return;
        const top =
            target.getBoundingClientRect().top -
            scroller.getBoundingClientRect().top -
            (parseFloat(getComputedStyle(scroller).paddingTop) || 0);
        scroller.scrollTop += top;
    }, []);

    return (
        <div
            ref={rootRef}
            className="relative h-full"
            style={{ "--tab-pad": "var(--tab-pad-search)" } as React.CSSProperties}
        >
            <Screen
                title="Contacts"
                trailing={
                    <IconButton
                        label="Add Contact"
                        icon={<Plus strokeWidth={2.2} />}
                        onClick={() => setPerson("new")}
                    />
                }
            >
                {search.inBar ? null : (
                    <SearchField
                        className="px-4 pt-1 pb-3"
                        value={query}
                        onChange={setQuery}
                        placeholder="Search"
                    />
                )}
                {contacts === null ? (
                    error ? (
                        <ContentUnavailable
                            className="pt-16"
                            icon={<WifiOff />}
                            title="Can't Load Contacts"
                            description="Check your connection."
                            actions={
                                <Button variant="gray" onClick={() => void load()}>
                                    Try Again
                                </Button>
                            }
                        />
                    ) : (
                        <div className="flex justify-center py-16">
                            <Spinner size={26} />
                        </div>
                    )
                ) : letters.length === 0 ? (
                    <ContentUnavailable
                        className="pt-16"
                        icon={query ? <SearchX /> : <UsersRound />}
                        title={query ? "No Results" : "No Contacts"}
                        description={
                            query
                                ? "Try a different name or number."
                                : "Contacts sync from your Android phone. You can also add names here."
                        }
                    />
                ) : (
                    letters.map((l) => (
                        <section key={l.id} data-letter={l.id} aria-label={l.id}>
                            <h2 className="text-subhead text-label-2 px-4 pt-4 pb-1.5 font-semibold">
                                {l.id}
                            </h2>
                            <ul className="mr-5 ml-4">
                                {l.people.map((p) => (
                                    <li
                                        key={p.name}
                                        // Offscreen rows skip layout and paint.
                                        className="[contain-intrinsic-size:auto_48px] [content-visibility:auto]"
                                    >
                                        <button
                                            type="button"
                                            dir="auto"
                                            onClick={() => setPerson(p)}
                                            className="tap text-body border-separator block h-12 w-full truncate border-b-[0.5px] text-start font-medium active:opacity-50"
                                        >
                                            {p.name}
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    ))
                )}
            </Screen>
            {!query && letters.length > 5 ? (
                <LetterIndex ids={letters.map((l) => l.id)} onPick={jump} />
            ) : null}
            <PersonSheet
                person={person}
                onClose={() => setPerson(null)}
                onCall={onKeypad}
                onSaved={() => void load()}
            />
        </div>
    );
}

/** The letters down the right edge: slide a finger along them to jump. */
function LetterIndex({ ids, onPick }: { ids: string[]; onPick: (id: string) => void }) {
    const last = useRef<string | null>(null);
    const pick = (e: React.PointerEvent<HTMLDivElement>) => {
        const box = e.currentTarget.getBoundingClientRect();
        const i = Math.floor(((e.clientY - box.top) / box.height) * ids.length);
        const id = ids[Math.min(ids.length - 1, Math.max(0, i))];
        if (id === last.current) return;
        last.current = id;
        onPick(id);
    };
    return (
        <div
            // A shortcut for the eye and finger; the sections have headings for the rest.
            aria-hidden
            onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                last.current = null;
                pick(e);
            }}
            onPointerMove={(e) => e.buttons && pick(e)}
            className="text-tint absolute top-1/2 right-0 z-10 flex w-6 -translate-y-1/2 cursor-pointer touch-none flex-col items-center text-[11px] leading-none font-semibold select-none"
        >
            {ids.map((id) => (
                <span key={id} className="flex h-[min(17px,2vh)] items-center">
                    {id}
                </span>
            ))}
        </div>
    );
}
