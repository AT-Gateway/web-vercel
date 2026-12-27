"use client";

import { memo } from "react";
import { PinOff } from "lucide-react";
import type { Conversation } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ios/Avatar";
import { useContextMenu } from "@/components/ios/Menu";
import { showNumber } from "@/lib/phoneNumber";

type Props = {
    chats: Conversation[];
    activeThreadId: string | null;
    onOpen: (c: Conversation) => void;
    onUnpin: (c: Conversation) => void;
};

/** Pinned chats as large round avatars, three to a row. */
export const PinnedGrid = memo(function PinnedGrid({ chats, ...rest }: Props) {
    return (
        <ul
            aria-label="Pinned conversations"
            className="grid grid-cols-3 gap-x-2 gap-y-4 px-5 pt-1 pb-4"
        >
            {chats.map((c) => (
                <li key={c.threadId} className="flex justify-center">
                    <PinnedChat chat={c} {...rest} />
                </li>
            ))}
        </ul>
    );
});

function PinnedChat({
    chat: c,
    activeThreadId,
    onOpen,
    onUnpin,
}: Omit<Props, "chats"> & { chat: Conversation }) {
    const name = c.peerName || showNumber(c.peer);
    const unread = c.unreadCount > 0;
    const menu = useContextMenu({
        label: `Actions for ${name}`,
        title: <bdi className="block truncate">{name}</bdi>,
        renderPreview: () => (
            <div className="flex h-full items-center justify-center">
                <Avatar name={c.peerName} size={84} />
            </div>
        ),
        sections: [[{ label: "Unpin", icon: <PinOff />, onSelect: () => onUnpin(c) }]],
    });
    return (
        <>
            <button
                type="button"
                {...menu.triggerProps}
                onClick={() => onOpen(c)}
                data-thread-id={c.threadId}
                aria-label={[name, unread ? `${c.unreadCount} unread` : null, "pinned"]
                    .filter(Boolean)
                    .join(", ")}
                className={cn(
                    "tap flex w-[104px] flex-col items-center gap-1.5 rounded-[22px] py-1.5 [-webkit-touch-callout:none] active:opacity-60",
                    activeThreadId === c.threadId && "split:bg-fill-3",
                    menu.isOpen && "opacity-0"
                )}
            >
                <Avatar name={c.peerName} size={84} />
                <span className="flex max-w-full items-center gap-1.5">
                    {unread ? (
                        <span
                            aria-hidden
                            className="bg-tint size-[9px] shrink-0 rounded-full"
                        />
                    ) : null}
                    <span
                        dir="auto"
                        className={cn(
                            "text-footnote truncate",
                            unread ? "text-label font-semibold" : "text-label-2"
                        )}
                    >
                        {name}
                    </span>
                </span>
            </button>
            {menu.node}
        </>
    );
}
