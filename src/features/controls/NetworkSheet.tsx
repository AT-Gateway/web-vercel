"use client";

import { ChevronsUpDown } from "lucide-react";
import type { PhoneSim } from "@/lib/api";
import { NETWORK_MODES, type NetworkMode } from "@/lib/controls";
import { simLabel } from "@/lib/sim";
import { cn } from "@/lib/utils";
import { useConfirm } from "@/components/ios/ConfirmDialog";
import { List, Row, Section } from "@/components/ios/List";
import { Menu } from "@/components/ios/Menu";
import { Sheet, SheetBody, SheetClose, SheetHeader } from "@/components/ios/Sheet";
import { Spinner } from "@/components/ios/Spinner";
import { Switch } from "@/components/ios/Switch";
import { HELPER_NOTE, type Phone } from "@/features/controls/usePhone";

const MODE: Record<NetworkMode, string> = {
    auto: "4G, 3G and 2G",
    "4g_3g": "4G and 3G",
    "3g_2g": "3G and 2G",
    "3g": "3G Only",
    "2g": "2G Only",
};

/** The gateway app is new enough to report its network switches. */
export const hasNetworkControls = (phone: Phone) =>
    phone.status?.can?.mobileData !== undefined;

/**
 * The switches that can cost the phone its connection, each asked about first.
 * Everything here goes through the server, so the phone refuses what would cut it off.
 */
export function useNetworkSwitches(phone: Phone) {
    const { values: v, set, allowed } = phone;
    const [confirmNode, confirm] = useConfirm();

    const setData = async (on: boolean) => {
        if (!allowed("mobileData")) return;
        if (!on) {
            const ok = await confirm({
                title: "Turn Off Mobile Data?",
                message: v.wifi
                    ? "The phone stays online over Wi-Fi. Without Wi-Fi, you can't reach it from here."
                    : "The phone needs Wi-Fi to stay online, so it will refuse this while Wi-Fi is off.",
                confirmLabel: "Turn Off",
                destructive: false,
            });
            if (!ok) return;
        }
        void set("mobileData", on);
    };

    const setHotspot = async (on: boolean) => {
        if (!allowed("hotspot")) return;
        const ok = await confirm({
            title: on ? "Turn On the Hotspot?" : "Turn Off the Hotspot?",
            message: on
                ? "The phone leaves its Wi-Fi network and shares its mobile data, which has to be on."
                : "Devices that use it lose their connection.",
            confirmLabel: on ? "Turn On" : "Turn Off",
            destructive: false,
        });
        if (ok) void set("hotspot", on);
    };

    return { setData, setHotspot, confirmNode };
}

/** Mobile data, the hotspot and the network each SIM uses. */
export function NetworkSheet({
    phone,
    open,
    onOpenChange,
}: {
    phone: Phone;
    open: boolean;
    onOpenChange: (o: boolean) => void;
}) {
    const { status, values: v, online } = phone;
    const { setData, setHotspot, confirmNode } = useNetworkSwitches(phone);
    const helper = status?.can?.mobileData === true;
    const sims = status?.sims ?? [];

    return (
        <Sheet
            open={open}
            onOpenChange={onOpenChange}
            description="Mobile data, hotspot and network type"
        >
            <SheetHeader
                title="Mobile Network"
                trailing={<SheetClose onClick={() => onOpenChange(false)} />}
            />
            <SheetBody className="pt-3">
                <div
                    inert={!online}
                    className={cn("transition-opacity", !online && "opacity-40")}
                >
                    <List>
                        <Section footer={helper ? undefined : HELPER_NOTE}>
                            <Row
                                title="Mobile Data"
                                accessory={
                                    <Switch
                                        label="Mobile data"
                                        disabled={!helper}
                                        checked={Boolean(v.mobileData)}
                                        onChange={(on) => void setData(on)}
                                    />
                                }
                            />
                            <Row
                                title="Hotspot"
                                accessory={
                                    <Switch
                                        label="Hotspot"
                                        checked={Boolean(v.hotspot)}
                                        onChange={(on) => void setHotspot(on)}
                                    />
                                }
                            />
                        </Section>
                        {sims.map((sim, i) => (
                            <SimSection
                                key={sim.slot}
                                sim={sim}
                                phone={phone}
                                locked={!helper}
                                last={i === sims.length - 1}
                            />
                        ))}
                    </List>
                </div>
            </SheetBody>
            {confirmNode}
        </Sheet>
    );
}

function SimSection({
    sim,
    phone,
    locked,
    last,
}: {
    sim: PhoneSim;
    phone: Phone;
    locked: boolean;
    last: boolean;
}) {
    const key = sim.slot === 1 ? "networkMode1" : "networkMode0";
    // Only there while a change is on its way; after that the SIM itself says.
    const wanted = phone.values[key];
    const mode = wanted ?? sim.mode ?? null;
    const label = simLabel(sim.slot, [sim]) ?? `SIM ${sim.slot + 1}`;
    return (
        <Section
            header={label}
            footer={
                last
                    ? "After a change, the SIM has no service for a few seconds. If your carrier has switched off 3G or 2G, choosing only that one stops its calls and texts."
                    : undefined
            }
        >
            <Row
                title="Voice & Data"
                accessory={
                    <Menu
                        label={`Network for ${label}`}
                        align="end"
                        sections={[
                            NETWORK_MODES.map((m) => ({
                                label: MODE[m],
                                checked: mode === m,
                                onSelect: () => {
                                    if (m !== mode && phone.allowed("networkMode"))
                                        void phone.set(key, m);
                                },
                            })),
                        ]}
                        trigger={
                            <button
                                type="button"
                                disabled={locked || wanted !== undefined}
                                className="tap text-body text-label-2 -my-2 flex min-h-11 items-center gap-1 active:opacity-50 disabled:opacity-40"
                            >
                                {mode ? MODE[mode] : "Other"}
                                <ChevronsUpDown aria-hidden className="size-4" />
                            </button>
                        }
                    />
                }
            />
            <Row
                title="Connected To"
                value={wanted === undefined ? sim.type || "No Service" : undefined}
                accessory={wanted === undefined ? undefined : <Spinner size={18} />}
            />
        </Section>
    );
}
