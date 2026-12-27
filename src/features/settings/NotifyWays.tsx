"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Globe, Send, Smartphone } from "lucide-react";
import { notifySettings, type NotifySettingsRes, saveNotifyPlan } from "@/lib/api";
import { type Channel, type NotifyPlan, WAITS } from "@/lib/notifyPlan";
import { IconTile, Row, Section } from "@/components/ios/List";
import { Switch } from "@/components/ios/Switch";
import { useToast } from "@/components/ios/Toast";

const NAMES: Record<Channel, string> = {
    app: "iPhone App",
    web: "Web App",
    telegram: "Telegram Bot",
};

function ChoiceRow({
    title,
    subtitle,
    selected,
    onClick,
}: {
    title: string;
    subtitle?: string;
    selected: boolean;
    onClick: () => void;
}) {
    return (
        <Row
            title={title}
            subtitle={subtitle}
            ariaLabel={`${title}${selected ? ", selected" : ""}`}
            accessory={
                selected ? (
                    <Check
                        aria-hidden
                        className="text-tint size-5 shrink-0"
                        strokeWidth={2.6}
                    />
                ) : undefined
            }
            onClick={onClick}
        />
    );
}

/** Which ways notify this pairing, and whether at once or one after another. */
export function NotifyWays({ token }: { token: string }) {
    const toast = useToast();
    const [info, setInfo] = useState<NotifySettingsRes | null>(null);
    const [plan, setPlan] = useState<NotifyPlan | null>(null);

    const load = useCallback(async () => {
        try {
            const r = await notifySettings(token);
            setInfo(r);
            setPlan(r.plan);
        } catch {
            // The choices stay hidden until they load.
        }
    }, [token]);

    useEffect(() => {
        void load();
    }, [load]);

    // Changes save one after another, so the last one always wins on the server.
    const saving = useRef<Promise<unknown>>(Promise.resolve());
    const update = (patch: Partial<NotifyPlan>) => {
        if (!plan) return;
        const next = { ...plan, ...patch };
        setPlan(next);
        saving.current = saving.current.then(() =>
            saveNotifyPlan(token, next).catch((e) => {
                toast({
                    title: "Couldn't Save",
                    body: e instanceof Error ? e.message : undefined,
                    tone: "error",
                });
                return load();
            })
        );
    };

    if (!plan || !info) return null;

    const ways = plan.order.filter((c) => plan.on[c]);
    const inTurn = plan.way === "first" && ways.length > 1;
    const hint: Record<Channel, string | undefined> = {
        app: undefined,
        web: info.ready.web ? undefined : "Not on in any browser",
        telegram: info.ready.telegram ? undefined : "No chat linked",
    };
    const icon: Record<Channel, React.ReactNode> = {
        app: (
            <IconTile className="bg-green">
                <Smartphone />
            </IconTile>
        ),
        web: (
            <IconTile className="bg-blue">
                <Globe />
            </IconTile>
        ),
        telegram: (
            <IconTile className="bg-[#2aabee]">
                <Send />
            </IconTile>
        ),
    };

    return (
        <>
            <Section
                header="Notify Me Through"
                footer={
                    ways.length
                        ? "These choices are for all your devices. The iPhone app hears of texts and calls straight from the phone."
                        : "Nothing will notify you. Texts and calls still arrive in the app."
                }
            >
                {(["app", "web", "telegram"] as const).map((c) => (
                    <Row
                        key={c}
                        icon={icon[c]}
                        title={NAMES[c]}
                        subtitle={plan.on[c] ? hint[c] : undefined}
                        accessory={
                            <Switch
                                label={NAMES[c]}
                                checked={plan.on[c]}
                                onChange={(on) =>
                                    update({ on: { ...plan.on, [c]: on } })
                                }
                            />
                        }
                    />
                ))}
            </Section>

            {ways.length > 1 ? (
                <Section
                    header="When Something Arrives"
                    footer={
                        inTurn
                            ? `${ways.map((c) => NAMES[c]).join(", then ")}. The next one only when the one before it didn’t reach you.`
                            : undefined
                    }
                >
                    <ChoiceRow
                        title="All at Once"
                        subtitle="Every way that is on tells you"
                        selected={plan.way === "all"}
                        onClick={() => update({ way: "all" })}
                    />
                    <ChoiceRow
                        title="One After Another"
                        subtitle="Only one, unless it fails"
                        selected={plan.way === "first"}
                        onClick={() => update({ way: "first" })}
                    />
                </Section>
            ) : null}

            {inTurn ? (
                <Section footer="A ringing call goes on after 5 seconds at most.">
                    <Row
                        as="label"
                        title="Go On After"
                        accessory={
                            <select
                                value={plan.wait}
                                onChange={(e) => update({ wait: Number(e.target.value) })}
                                className="text-body text-label-2 bg-transparent text-right outline-none"
                            >
                                {WAITS.map((s) => (
                                    <option key={s} value={s}>
                                        {s} seconds
                                    </option>
                                ))}
                            </select>
                        }
                    />
                    {plan.on.web && plan.on.telegram ? (
                        <Row
                            as="label"
                            title={plan.on.app ? "After the App" : "First"}
                            accessory={
                                <select
                                    value={plan.order.find((c) => c !== "app")}
                                    onChange={(e) =>
                                        update({
                                            order:
                                                e.target.value === "web"
                                                    ? ["app", "web", "telegram"]
                                                    : ["app", "telegram", "web"],
                                        })
                                    }
                                    className="text-body text-label-2 bg-transparent text-right outline-none"
                                >
                                    <option value="web">Web App</option>
                                    <option value="telegram">Telegram</option>
                                </select>
                            }
                        />
                    ) : null}
                    <Row
                        title="Codes Everywhere at Once"
                        accessory={
                            <Switch
                                label="Codes everywhere at once"
                                checked={plan.codesEverywhere}
                                onChange={(codesEverywhere) => update({ codesEverywhere })}
                            />
                        }
                    />
                    <Row
                        title="Calls Everywhere at Once"
                        accessory={
                            <Switch
                                label="Calls everywhere at once"
                                checked={plan.callsEverywhere}
                                onChange={(callsEverywhere) => update({ callsEverywhere })}
                            />
                        }
                    />
                </Section>
            ) : null}
        </>
    );
}
