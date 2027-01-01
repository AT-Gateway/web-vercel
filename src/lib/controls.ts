/** Remote controls for the phone: what can be asked, shared by the server and the web app. */

/** Settings with a value the phone reports back in `status.controls`. */
export type ControlValues = {
    /** Volumes are 0–100. */
    ringVolume: number;
    mediaVolume: number;
    alarmVolume: number;
    notificationVolume: number;
    callVolume: number;
    /** During a call only. */
    speaker: boolean;
    vibrateOnRing: boolean;
    touchSounds: boolean;
    touchVibration: boolean;
    /** Apps may fetch mail, contacts and the like by themselves. */
    autoSync: boolean;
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
    mobileData: boolean;
    hotspot: boolean;
    /** Which networks each SIM may use. */
    networkMode0: NetworkMode;
    networkMode1: NetworkMode;
};

export const NETWORK_MODES = ["auto", "4g_3g", "3g_2g", "3g", "2g"] as const;
export type NetworkMode = (typeof NETWORK_MODES)[number];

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
    | { kind: "answer_call"; callId: string; speaker: boolean }
    | { kind: "dnd_for"; minutes: number }
    | { kind: "set_alarm"; hour: number; minute: number; label?: string }
    | { kind: "set_timer"; seconds: number; label?: string }
    /** Links this device for connecting without the server. `key` is its public key. */
    | { kind: "direct_pair"; key: string }
    /** Brings a linked device and the phone together on the internet. Only these two can open `box`. */
    | { kind: "direct_meet"; device: string; box: string }
    | {
          kind:
              | "get_clipboard"
              | "notifications"
              | "notifications_clear"
              | "locate"
              | "apps"
              | "lock"
              | "wake"
              | "vibrate"
              | "end_call"
              | "gateway_health"
              | "gateway_restart"
              | "catch_up";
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
    "callVolume",
    "brightness",
];
const SWITCHES: ControlKey[] = [
    "dnd",
    "autoBrightness",
    "autoRotate",
    "torch",
    "wifi",
    "bluetooth",
    "mobileData",
    "hotspot",
    "speaker",
    "vibrateOnRing",
    "touchSounds",
    "touchVibration",
    "autoSync",
];
export const SCREEN_TIMEOUTS = [15, 30, 60, 120, 300, 600] as const;

const PLAIN = [
    "get_clipboard",
    "notifications",
    "notifications_clear",
    "locate",
    "apps",
    "lock",
    "wake",
    "vibrate",
    "end_call",
    // The gateway app itself, not the phone.
    "gateway_health",
    "gateway_restart",
    "catch_up",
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
    "answer_call",
    "dnd_for",
    "set_alarm",
    "set_timer",
    "direct_pair",
    "direct_meet",
]);

export function isControlKind(kind: unknown): kind is ControlCommand["kind"] {
    return typeof kind === "string" && CONTROL_KINDS.has(kind);
}

/** Answers that hold personal content; the server forgets them soon after they're read. */
export const PRIVATE_KINDS = ["get_clipboard", "notifications", "locate", "ussd", "direct_meet"];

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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const whole = (v: unknown, min: number, max: number) =>
    Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const label = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 60) : "");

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
            if (/^networkMode[01]$/.test(String(key)) && NETWORK_MODES.includes(value)) {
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
        case "answer_call": {
            const callId = String(input.callId ?? "")
                .trim()
                .toLowerCase();
            return UUID.test(callId)
                ? { ok: true, args: { callId, speaker: input.speaker === true } }
                : bad("Missing callId");
        }
        case "dnd_for":
            return whole(input.minutes, 1, 24 * 60)
                ? { ok: true, args: { minutes: input.minutes } }
                : bad("Choose a time of up to 24 hours.");
        case "set_alarm":
            return whole(input.hour, 0, 23) && whole(input.minute, 0, 59)
                ? {
                      ok: true,
                      args: {
                          hour: input.hour,
                          minute: input.minute,
                          label: label(input.label),
                      },
                  }
                : bad("That isn't a time of day.");
        case "set_timer":
            return whole(input.seconds, 1, 24 * 3600)
                ? {
                      ok: true,
                      args: { seconds: input.seconds, label: label(input.label) },
                  }
                : bad("Choose a time of up to 24 hours.");
        case "direct_pair":
            // An uncompressed P-256 public key: 65 bytes, always starting with 4.
            return typeof input.key === "string" &&
                /^B[A-Za-z0-9+/]{86}=$/.test(input.key)
                ? { ok: true, args: { key: input.key } }
                : bad("Missing key");
        case "direct_meet":
            return typeof input.device === "string" &&
                /^[0-9a-f]{16}$/.test(input.device) &&
                typeof input.box === "string" &&
                /^[A-Za-z0-9+/]{67}=$/.test(input.box)
                ? { ok: true, args: { device: input.device, box: input.box } }
                : bad("Missing device or box");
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
