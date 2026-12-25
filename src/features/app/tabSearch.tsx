"use client";

import React, { createContext, useCallback, useContext, useMemo, useState } from "react";

/** The tabs with a list to search. */
export type SearchTab = "messages" | "contacts";

export function isSearchTab(tab: string): tab is SearchTab {
    return tab === "messages" || tab === "contacts";
}

type State = {
    /** Phones: the field sits in the bottom bar. Split layout: each list has its own. */
    inBar: boolean;
    queries: Record<SearchTab, string>;
    focused: SearchTab | null;
    setQuery: (tab: SearchTab, value: string) => void;
    setFocused: (tab: SearchTab, on: boolean) => void;
    reset: () => void;
};

const NONE = { messages: "", contacts: "" };

const TabSearchContext = createContext<State>({
    inBar: false,
    queries: NONE,
    focused: null,
    setQuery: () => {},
    setFocused: () => {},
    reset: () => {},
});

export const TabSearchProvider = TabSearchContext.Provider;

/** What is typed in the search fields, shared by the bottom bar and the lists. */
export function useTabSearchState(inBar: boolean): State {
    const [queries, setQueries] = useState<Record<SearchTab, string>>(NONE);
    const [focused, setFocusedTab] = useState<SearchTab | null>(null);
    const setQuery = useCallback(
        (tab: SearchTab, value: string) => setQueries((q) => ({ ...q, [tab]: value })),
        []
    );
    const setFocused = useCallback(
        (tab: SearchTab, on: boolean) =>
            setFocusedTab((f) => (on ? tab : f === tab ? null : f)),
        []
    );
    const reset = useCallback(() => {
        setQueries(NONE);
        setFocusedTab(null);
    }, []);
    return useMemo(
        () => ({ inBar, queries, focused, setQuery, setFocused, reset }),
        [inBar, queries, focused, setQuery, setFocused, reset]
    );
}

export function useTabSearch(tab: SearchTab) {
    const s = useContext(TabSearchContext);
    const { setQuery, setFocused } = s;
    return {
        inBar: s.inBar,
        query: s.queries[tab],
        focused: s.focused === tab,
        setQuery: useCallback((v: string) => setQuery(tab, v), [setQuery, tab]),
        setFocused: useCallback((on: boolean) => setFocused(tab, on), [setFocused, tab]),
    };
}
