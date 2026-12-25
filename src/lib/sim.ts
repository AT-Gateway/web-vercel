type Sim = { slot: number; name?: string; carrier?: string };

/** "SIM 1 · IR-MCI", or just "SIM 1" while the phone hasn't said which SIMs it holds. */
export function simLabel(slot: number | null | undefined, sims?: unknown): string | null {
    if (slot !== 0 && slot !== 1) return null;
    // The phone's own report: checked, not trusted.
    const sim = Array.isArray(sims)
        ? (sims as Array<Sim | null>).find((s) => s?.slot === slot)
        : undefined;
    const carrier = String(sim?.carrier || sim?.name || "").trim();
    return carrier && !/^sim ?\d$/i.test(carrier)
        ? `SIM ${slot + 1} · ${carrier}`
        : `SIM ${slot + 1}`;
}
