/** Remote controls for the phone: what can be asked, shared by the server and the web app. */

/** Settings with a value the phone reports back in `status.controls`. */
export type ControlValues = {
    /** Volumes are 0–100. */
    ringVolume: number;
    mediaVolume: number;
    alarmVolume: number;
    notificationVolume: number;
    ringer: "normal" | "vibrate" | "silent";
    dnd: boolean;
    /** 0–100. */
    brightness: number;
    autoBrightness: boolean;
    /** Seconds before the screen turns off. */
    screenTimeout: number;
    autoRotate: boolean;
    torch: boolean;
    wifi: boolean;
    bluetooth: boolean;
};

export type ControlKey = keyof ControlValues;

export type MediaAction = "play_pause" | "next" | "previous";

export type ControlCommand =
    | { kind: "set"; key: ControlKey; value: ControlValues[ControlKey] }
    | { kind: "media"; action: MediaAction }
    | { kind: "open_url"; url: string }
    | { kind: "set_clipboard"; text: string }
    | { kind: "show_message"; text: string; speak: boolean }
    | { kind: "notification_dismiss"; key: string }
    | { kind: "notification_reply"; key: string; text: string }
    | { kind: "open_app"; app: string }
    | { kind: "dial"; number: string; sim: 0 | 1 }
    | {
          kind:
              | "get_clipboard"
              | "notifications"
              | "notifications_clear"
              | "locate"
              | "apps"
              | "lock"
              | "end_call";
      };

export type PhoneNotification = {
    key: string;
    app: string;
    title: string;
    text: string;
    at: number;
    canReply?: boolean;
    canDismiss?: boolean;
};

export type PhoneApp = { id: string; name: string };

export type PhoneLocation = {
    lat: number;
    lng: number;
    /** Metres. */
    accuracy?: number;
    at: number;
};

const PERCENT: ControlKey[] = [
    "ringVolume",
    "mediaVolume",
    "alarmVolume",
    "notificationVolume",
    "brightness",
];
const SWITCHES: ControlKey[] = [
    "dnd",
    "autoBrightness",
    "autoRotate",
    "torch",
    "wifi",
    "bluetooth",
];
export const SCREEN_TIMEOUTS = [15, 30, 60, 120, 300, 600] as const;

const PLAIN = [
    "get_clipboard",
    "notifications",
    "notifications_clear",
    "locate",
    "apps",
    "lock",
    "end_call",
];

const CONTROL_KINDS = new Set([
    ...PLAIN,
    "set",
    "media",
    "open_url",
    "set_clipboard",
    "show_message",
    "notification_dismiss",
    "notification_reply",
    "open_app",
    "dial",
]);

export function isControlKind(kind: unknown): kind is ControlCommand["kind"] {
    return typeof kind === "string" && CONTROL_KINDS.has(kind);
}

/** Answers that hold personal content; the server forgets them soon after they're read. */
export const PRIVATE_KINDS = ["get_clipboard", "notifications", "locate", "ussd"];

export type ControlCheck =
    | { ok: true; args: Record<string, unknown> }
    | { ok: false; error: string };

const bad = (error: string): ControlCheck => ({ ok: false, error });

/** A web address safe to open on the phone; adds https:// when it was left out. */
export function normalizeUrl(input: string): string | null {
    const raw = input.trim();
    if (!raw || raw.length > 2_000 || /\s/.test(raw)) return null;
    const text = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
    try {
        const url = new URL(text);
        if (url.protocol !== "https:" && url.protocol !== "http:") return null;
        if (url.username || url.password) return null;
        return url.hostname.includes(".") ? url.href : null;
    } catch {
        return null;
    }
}

/** Digits of a phone number to call, or null. Carrier codes go through ussd.ts instead. */
export function normalizeDial(input: string): string | null {
    const latin = input
        .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
        .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
    const number = latin.replace(/[\s().-]/g, "");
    return /^\+?\d{3,15}$/.test(number) ? number : null;
}

/** Checks one request and returns exactly the arguments the phone gets. */
export function checkControl(kind: ControlCommand["kind"], input: any): ControlCheck {
    const text = (v: unknown, max: number) =>
        typeof v === "string" && v.trim() && v.length <= max ? v : null;

    switch (kind) {
        case "set": {
            const { key, value } = input;
            if (PERCENT.includes(key)) {
                if (typeof value !== "number" || !(value >= 0 && value <= 100)) {
                    return bad("Choose a level from 0 to 100.");
                }
                return { ok: true, args: { key, value: Math.round(value) } };
            }
            if (SWITCHES.includes(key)) {
                if (typeof value !== "boolean") return bad("Choose on or off.");
                return { ok: true, args: { key, value } };
            }
            if (key === "ringer" && ["normal", "vibrate", "silent"].includes(value)) {
                return { ok: true, args: { key, value } };
            }
            if (key === "screenTimeout" && SCREEN_TIMEOUTS.includes(value)) {
                return { ok: true, args: { key, value } };
            }
            return bad("Unknown setting");
        }
        case "media":
            return ["play_pause", "next", "previous"].includes(input.action)
                ? { ok: true, args: { action: input.action } }
                : bad("Unknown media action");
        case "open_url": {
            const url = normalizeUrl(String(input.url ?? ""));
            return url
                ? { ok: true, args: { url } }
                : bad("That doesn't look like a web address.");
        }
        case "set_clipboard": {
            const t = text(input.text, 10_000);
            return t ? { ok: true, args: { text: t } } : bad("Enter some text first.");
        }
        case "show_message": {
            const t = text(input.text, 500);
            return t
                ? { ok: true, args: { text: t.trim(), speak: input.speak === true } }
                : bad("Enter a message of up to 500 characters.");
        }
        case "notification_dismiss": {
            const key = text(input.key, 500);
            return key ? { ok: true, args: { key } } : bad("Missing notification");
        }
        case "notification_reply": {
            const key = text(input.key, 500);
            const t = text(input.text, 2_000);
            return key && t
                ? { ok: true, args: { key, text: t.trim() } }
                : bad("Enter a reply first.");
        }
        case "open_app": {
            const app = String(input.app ?? "");
            return /^[A-Za-z][\w.]{1,200}$/.test(app)
                ? { ok: true, args: { app } }
                : bad("Unknown app");
        }
        case "dial": {
            const number = normalizeDial(String(input.number ?? ""));
            return number
                ? { ok: true, args: { number, sim: input.sim === 1 ? 1 : 0 } }
                : bad("That doesn't look like a phone number.");
        }
        default:
            return { ok: true, args: {} };
    }
}

/** What happens by itself when a call is missed. */
export type AutoReply = {
    on: boolean;
    text: string;
    sim: 0 | 1;
    /** Only people in the phone's contacts. */
    contactsOnly: boolean;
};

export const DEFAULT_AUTO_REPLY: AutoReply = {
    on: false,
    text: "Sorry I missed your call. I'll call you back soon.",
    sim: 0,
    contactsOnly: true,
};

export function normalizeAutoReply(input: unknown): AutoReply {
    const o = (input && typeof input === "object" ? input : {}) as any;
    const d = DEFAULT_AUTO_REPLY;
    return {
        on: o.on === true,
        text:
            typeof o.text === "string" && o.text.trim()
                ? o.text.trim().slice(0, 300)
                : d.text,
        sim: o.sim === 1 ? 1 : 0,
        contactsOnly: typeof o.contactsOnly === "boolean" ? o.contactsOnly : true,
    };
}
