import { cn } from "@/lib/utils";
import { initialsFor } from "@/lib/format";

/** The circle iOS draws for people without a photo: initials, or a person glyph. */
export function Avatar({
    name,
    size = 40,
    className,
}: {
    name?: string | null;
    size?: number;
    className?: string;
}) {
    const initials = initialsFor(name);
    return (
        <span
            aria-hidden
            className={cn(
                "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full text-white select-none",
                className
            )}
            style={{
                width: size,
                height: size,
                backgroundImage:
                    "linear-gradient(to bottom, var(--avatar-top), var(--avatar-bottom))",
            }}
        >
            {initials ? (
                <span
                    className="font-semibold tracking-tight"
                    style={{
                        fontSize: size * (initials.length > 1 ? 0.44 : 0.5),
                        fontFamily: "ui-rounded, -apple-system, system-ui, sans-serif",
                        lineHeight: 1,
                    }}
                >
                    {initials}
                </span>
            ) : (
                <svg viewBox="0 0 100 100" width={size} height={size} fill="currentColor">
                    <ellipse cx="50" cy="38.5" rx="18" ry="19" />
                    <path
                        d="M20.5 77.5C27 70.5 38 67.5 50 67.5S73 70.5 79.5 77.5C71.5 86.5 61.5 91.5 50 91.5S28.5 86.5 20.5 77.5Z"
                        stroke="currentColor"
                        strokeWidth="3"
                        strokeLinejoin="round"
                    />
                </svg>
            )}
        </span>
    );
}
