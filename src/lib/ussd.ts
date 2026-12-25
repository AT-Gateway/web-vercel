/**
 * Service codes that redirect or bar calls, or change the SIM's PIN. Remote use is refused:
 * the phone must always keep receiving its calls, whoever holds a paired device.
 */
const REFUSED = new Set([
    // Call forwarding.
    "21",
    "61",
    "62",
    "67",
    "002",
    "004",
    // Call barring.
    "33",
    "35",
    "330",
    "331",
    "332",
    "333",
    "351",
    "353",
    // Barring password and SIM PIN/PUK changes.
    "03",
    "04",
    "042",
    "05",
    "052",
]);

export type UssdCheck = { ok: true; code: string } | { ok: false; error: string };

/** Accepts `*140#`, `*100*1#` and the like. Mirrored on the phone in UssdRunner.kt. */
export function checkUssd(input: string): UssdCheck {
    const code = input
        .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
        .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
        .replace(/[\s\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, "");
    if (!/^[*#]{1,2}\d[\d*#]{0,58}#$/.test(code)) {
        return { ok: false, error: "Enter a code like *140#." };
    }
    const service = code.replace(/^[*#]+/, "").match(/^\d+/)?.[0] ?? "";
    if (REFUSED.has(service)) {
        return {
            ok: false,
            error: "Codes that forward or block calls, or change a PIN, can only be dialed on the phone itself.",
        };
    }
    return { ok: true, code };
}
