import { toAsciiDigits } from "./otp";
import data from "./phoneFormats.json";

/** [pattern, shape, leading digits, national shape of the first group, shape abroad]; 0 when there is none. */
type Format = [string, string, (string | 0)?, (string | 0)?, (string | 0)?];

const formats = data.formats as unknown as Record<string, Format[]>;
const codes = new Set([...Object.keys(formats), ...data.codes]);
const home = data.home;
const homeValid = new RegExp(`^(?:${home.valid})$`);

const compiled = new Map<string, RegExp>();
function regex(source: string): RegExp {
    let r = compiled.get(source);
    if (!r) compiled.set(source, (r = new RegExp(source)));
    return r;
}

function shape(code: string, digits: string, national: boolean): string | null {
    for (const [pattern, plain, lead, trunk, abroad] of formats[code] ?? []) {
        if (lead && !regex(`^(?:${lead})`).test(digits)) continue;
        const whole = regex(`^(?:${pattern})$`);
        if (!whole.test(digits)) continue;
        const to = national && trunk ? plain.replace("$1", () => trunk) : (!national && abroad) || plain;
        return digits.replace(whole, to);
    }
    return null;
}

function callingCode(digits: string): string | null {
    for (const n of [1, 2, 3]) if (codes.has(digits.slice(0, n))) return digits.slice(0, n);
    return null;
}

const shown = new Map<string, string>();

/**
 * A phone number the way its own country writes it: "+98 912 111 2233", "0912 111 2233", "+1 (213) 373-4253".
 * For showing only. Names of senders, short numbers and codes stay as they are. The spaces don't break, so a
 * number stays in one piece and in order, also inside a right-to-left line. Keep in step with PhoneNumber.swift.
 */
export function showNumber(raw: string): string {
    const known = shown.get(raw);
    if (known !== undefined) return known;
    if (shown.size > 5_000) shown.clear();
    const out = format(raw);
    shown.set(raw, out);
    return out;
}

function format(raw: string): string {
    const plain = toAsciiDigits(raw).replace(/[\s\u200e\u200f\u202a-\u202e\u2066-\u2069().\-\u2010-\u2015/]/g, "");
    const m = /^(\+|00)?(\d{5,15})$/.exec(plain);
    if (!m) return raw;
    let digits = m[2];
    let isAbroad = Boolean(m[1]);
    if (!isAbroad && digits.startsWith(home.code) && digits.length > 10 && homeValid.test(digits.slice(home.code.length))) isAbroad = true;
    let out: string | null = null;
    if (isAbroad) {
        const code = callingCode(digits);
        if (!code) return raw;
        digits = digits.slice(code.length);
        // Unknown to its country: at least the country stands apart.
        out = `+${code} ${shape(code, digits, false) ?? digits}`;
    } else {
        const hasTrunk = digits.startsWith(home.trunk);
        if (hasTrunk) digits = digits.slice(home.trunk.length);
        // "9990" or "10008888" is a short number, not half of a long one.
        if (homeValid.test(digits) && (hasTrunk || digits.length > 8)) out = shape(home.code, digits, true);
    }
    return out ? out.replace(/ /g, "\u00a0") : raw;
}
