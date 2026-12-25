"use client";

import { useSyncExternalStore } from "react";
import { threadIdForPeer } from "@/lib/phone";
import { type Favorite, loadFavorites, saveFavorites } from "@/lib/storage";

/** The people at the top of Calls. Kept on this device. */
const NONE: Favorite[] = [];
let list: Favorite[] | null = null;
const listeners = new Set<() => void>();

const current = () => (list ??= loadFavorites());
const changed = () => listeners.forEach((l) => l());

function subscribe(onChange: () => void) {
    const reload = () => {
        list = null;
        changed();
    };
    listeners.add(onChange);
    window.addEventListener("storage", reload);
    window.addEventListener("app:favorites", reload);
    return () => {
        listeners.delete(onChange);
        window.removeEventListener("storage", reload);
        window.removeEventListener("app:favorites", reload);
    };
}

export function samePerson(a: string, b: string): boolean {
    return Boolean(a) && threadIdForPeer(a) === threadIdForPeer(b);
}

export function toggleFavorite(person: Favorite) {
    const rest = current().filter((f) => !samePerson(f.number, person.number));
    list = rest.length < current().length ? rest : [...rest, person];
    saveFavorites(list);
    changed();
}

export function useFavorites(): Favorite[] {
    return useSyncExternalStore(subscribe, current, () => NONE);
}
