/** How a text or call reaches people, for the whole pairing. Shared by the server and the web app. */
export type Channel = "app" | "web" | "telegram";

export type NotifyPlan = {
    on: Record<Channel, boolean>;
    /** "all": everything that is on, at once. "first": the next one only when the one before it failed. */
    way: "all" | "first";
    /** The app is always first when it is on: the phone tells it directly, before the server even knows. */
    order: Channel[];
    /** Seconds each one gets before the next takes over. */
    wait: number;
    /** With "first": verification codes still go everywhere at once. */
    codesEverywhere: boolean;
    /** With "first": calls still go everywhere at once. */
    callsEverywhere: boolean;
};

export const CHANNELS: Channel[] = ["app", "web", "telegram"];
export const WAITS = [5, 8, 15, 30];

export const DEFAULT_PLAN: NotifyPlan = {
    on: { app: true, web: true, telegram: true },
    way: "all",
    order: CHANNELS,
    wait: 8,
    codesEverywhere: false,
    callsEverywhere: false,
};

/** Fills gaps and drops anything malformed, so stored or posted JSON is always safe to use. */
export function normalizePlan(input: unknown): NotifyPlan {
    const o = (input && typeof input === "object" ? input : {}) as any;
    const on = (o.on && typeof o.on === "object" ? o.on : {}) as any;
    const bool = (v: unknown, fallback: boolean) =>
        typeof v === "boolean" ? v : fallback;
    const given: Channel[] = Array.isArray(o.order)
        ? o.order.filter((c: unknown) => c === "web" || c === "telegram")
        : [];
    return {
        on: {
            app: bool(on.app, true),
            web: bool(on.web, true),
            telegram: bool(on.telegram, true),
        },
        way: o.way === "first" ? "first" : "all",
        order: [...new Set<Channel>(["app", ...given, ...CHANNELS])],
        wait: WAITS.includes(o.wait) ? o.wait : DEFAULT_PLAN.wait,
        codesEverywhere: bool(o.codesEverywhere, false),
        callsEverywhere: bool(o.callsEverywhere, false),
    };
}
