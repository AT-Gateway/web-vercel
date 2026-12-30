import type { createRepo } from '../db/repo';

type Repo = ReturnType<typeof createRepo>;

/** The SIM slots the phone says it holds; empty while it hasn't said. */
export async function simsIn(repo: Repo, gatewayDeviceId: string): Promise<Array<0 | 1>> {
  const phone = await repo.getPhoneStatus(gatewayDeviceId).catch(() => null);
  const sims = (phone?.status as { sims?: unknown } | null | undefined)?.sims;
  if (!Array.isArray(sims)) return [];
  return sims.map((s) => (s as { slot?: unknown } | null)?.slot).filter((s): s is 0 | 1 => s === 0 || s === 1);
}

/** The wanted SIM, or the only other one while the wanted one isn't in the phone. */
export function simToUse(wanted: number | null | undefined, sims: Array<0 | 1>): 0 | 1 {
  const slot = wanted === 1 ? 1 : 0;
  return sims.length === 0 || sims.includes(slot) ? slot : sims[0];
}
