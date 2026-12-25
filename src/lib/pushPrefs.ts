/** Per-device notification settings, shared by the server and the web app. */
export type PushPrefs = {
    /** Which texts notify: all, only saved contacts, only verification codes, or none. */
    messages: "all" | "known" | "codes" | "off";
    calls: boolean;
    /** A text you sent couldn't be delivered. */
    failures: boolean;
    /** Low battery, and the phone coming back online. */
    phone: boolean;
    /** Show the text (and code) in the notification. */
    preview: boolean;
    quiet: {
        on: boolean;
        /** "HH:MM", local to `tz`. */
        from: string;
        to: string;
        /** Verification codes still come through. */
        codes: boolean;
        /** Calls still come through. */
        calls: boolean;
    };
    /** IANA time zone the quiet hours are in. */
    tz: string;
};

export const DEFAULT_PUSH_PREFS: PushPrefs = {
    messages: "all",
    calls: true,
    failures: true,
    phone: true,
    preview: true,
    quiet: { on: false, from: "23:00", to: "07:00", codes: true, calls: true },
    tz: "UTC",
};

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

function validTimeZone(tz: unknown): tz is string {
    if (typeof tz !== "string" || !tz || tz.length > 64) return false;
    try {
        new Intl.DateTimeFormat("en-US", { timeZone: tz });
        return true;
    } catch {
        return false;
    }
}

/** Fills gaps and drops anything malformed, so stored or posted JSON is always safe to use. */
export function normalizePushPrefs(input: unknown): PushPrefs {
    const o = (input && typeof input === "object" ? input : {}) as any;
    const d = DEFAULT_PUSH_PREFS;
    const q = (o.quiet && typeof o.quiet === "object" ? o.quiet : {}) as any;
    const bool = (v: unknown, fallback: boolean) =>
        typeof v === "boolean" ? v : fallback;
    const time = (v: unknown, fallback: string) =>
        typeof v === "string" && HHMM.test(v) ? v : fallback;
    return {
        messages: ["all", "known", "codes", "off"].includes(o.messages)
            ? o.messages
            : d.messages,
        calls: bool(o.calls, d.calls),
        failures: bool(o.failures, d.failures),
        phone: bool(o.phone, d.phone),
        preview: bool(o.preview, d.preview),
        quiet: {
            on: bool(q.on, d.quiet.on),
            from: time(q.from, d.quiet.from),
            to: time(q.to, d.quiet.to),
            codes: bool(q.codes, d.quiet.codes),
            calls: bool(q.calls, d.quiet.calls),
        },
        tz: validTimeZone(o.tz) ? o.tz : d.tz,
    };
}

/** Whether `at` falls inside the quiet hours (which may cross midnight). */
export function inQuietHours(prefs: PushPrefs, at: number): boolean {
    const { on, from, to } = prefs.quiet;
    if (!on || from === to) return false;
    const now = new Intl.DateTimeFormat("en-GB", {
        timeZone: prefs.tz,
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
    }).format(at);
    return from < to ? now >= from && now < to : now >= from || now < to;
}
