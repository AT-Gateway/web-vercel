/**
 * Generates every app icon asset from one drawing (scripts/build-mark.py).
 *
 * Mark: an endless ribbon — two loops, the Android phone and the device in your
 * hand, on one line that never breaks.
 *
 * Follows the iOS 26/27 app icon rules:
 * - 1024×1024, square, full-bleed and opaque; the system applies the rounded mask.
 * - Glyph kept inside the central safe area (it also fits the 80% maskable circle).
 * - Separate background / foreground layers for Icon Composer (Liquid Glass).
 * - Default (light), Dark and Tinted (grayscale) appearances.
 *
 * Also writes the iPhone app's icon set and, when that folder is here, the Android
 * launcher and status bar icons.
 *
 * Run: yarn icons
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { Resvg } from "@resvg/resvg-js";
import sharp from "sharp"; // comes with Next.js

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const SRC_DIR = path.join(ROOT, "assets/icon");
const PUBLIC_DIR = path.join(ROOT, "public");

const S = 1024;
// iOS app icon corner radius ≈ 22.37% of the edge (used only for previews/favicons).
const R = Math.round(S * 0.2237);

// ---- The mark: drawn on a 100 grid, 92 wide ----
const inner = async (name) =>
    (await readFile(path.join(SRC_DIR, `${name}.svg`), "utf8")).replace(/^<svg[^>]*>|<\/svg>\s*$/g, "");
const MARK = { color: await inner("mark"), tinted: await inner("mark-tinted"), plain: await inner("mark-plain") };
const PLAIN_PATH = MARK.plain.match(/ d="([^"]+)"/)[1];
/** The mark in the middle of a 1024 square, `width` wide. */
const place = (body, width) => {
    const scale = width / 92;
    return `<g transform="translate(${512 - 50 * scale} ${512 - 50 * scale}) scale(${scale})">${body}</g>`;
};

// ---- Appearances ----
const APPEARANCES = {
    light: { bg: ["#FFFFFF", "#E8EEF6"], mark: MARK.color },
    dark: { bg: ["#23262E", "#0C0E13"], mark: MARK.color },
    // Tinted icons are grayscale; iOS colors them with the user's tint.
    tinted: { bg: ["#000000", "#000000"], mark: MARK.tinted },
};

function background(a) {
    return `
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${a.bg[0]}"/>
      <stop offset="1" stop-color="${a.bg[1]}"/>
    </linearGradient>
  </defs>
  <rect width="${S}" height="${S}" fill="url(#bg)"/>`;
}

const foreground = (a) => place(a.mark, 744);

const svg = (body, { rounded = false } = {}) => {
    const clip = rounded
        ? `<defs><clipPath id="sq"><rect width="${S}" height="${S}" rx="${R}"/></clipPath></defs>`
        : "";
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}">
${clip}<g${rounded ? ' clip-path="url(#sq)"' : ""}>${body}
</g></svg>
`;
};

const full = (a, opts) => svg(background(a) + foreground(a), opts);

/** Monochrome white glyph on transparent — Android notification badge. */
const badge = () => svg(place(MARK.plain, 960));

// ---- One logo for each kind of notification (assets/notices, drawn on a 100 grid) ----
const NOTICES = ["text", "code", "missed", "ringing", "trouble", "paused", "status", "vpn", "ending"];
const noticeLogo = Object.fromEntries(
    await Promise.all(
        NOTICES.map(async (name) => {
            const text = await readFile(path.join(ROOT, "assets/notices", `${name}.svg`), "utf8");
            return [name, text.replace(/^<svg[^>]*>|<\/svg>\s*$/g, "")];
        })
    )
);
/** That logo alone, `share` of the square's edge large. */
const notice = (name, size, share = 1) => {
    const pad = (100 / share - 100) / 2;
    return png(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-pad} ${-pad} ${100 + 2 * pad} ${100 + 2 * pad}">${noticeLogo[name]}</svg>`,
        size
    );
};
/** iOS has one picture for all notifications of an app: the bell. */
const bell = (a) =>
    svg(`${background(a)}<g transform="translate(512 512) scale(7.6) translate(-50 -50)">${noticeLogo.status}</g>`);

/** Drawn three times as large and then reduced: the mark is many small pieces, whose edges would look rough. */
async function png(svgText, size) {
    const big = new Resvg(svgText, { fitTo: { mode: "width", value: size * 3 } }).render().asPng();
    return sharp(big).resize({ width: size, kernel: "lanczos3" }).png({ compressionLevel: 9 }).toBuffer();
}

async function out(file, data) {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, data);
    console.log("  ✓", path.relative(ROOT, file));
}

const { light, dark, tinted } = APPEARANCES;

// Icon Composer / Xcode sources
await out(path.join(SRC_DIR, "background.svg"), svg(background(light)));
await out(path.join(SRC_DIR, "foreground.svg"), svg(foreground(light)));
await out(path.join(SRC_DIR, "AppIcon.svg"), full(light));
await out(path.join(SRC_DIR, "AppIcon-1024.png"), await png(full(light), 1024));
await out(path.join(SRC_DIR, "AppIcon-1024-dark.png"), await png(full(dark), 1024));
await out(path.join(SRC_DIR, "AppIcon-1024-tinted.png"), await png(full(tinted), 1024));

// Web / PWA
// The drawing itself is 200 KB of tiny pieces, so these two hold a picture of it.
const picture = async (opts) => {
    const data = (await png(full(light, opts), 384)).toString("base64");
    return svg(`<image width="${S}" height="${S}" href="data:image/png;base64,${data}"/>`);
};
await out(path.join(PUBLIC_DIR, "icon.svg"), await picture());
await out(path.join(PUBLIC_DIR, "favicon.svg"), await picture({ rounded: true }));
await out(
    path.join(PUBLIC_DIR, "favicon-32.png"),
    await png(full(light, { rounded: true }), 32)
);
// iOS applies its own mask to touch icons, so this one stays square and opaque.
await out(path.join(PUBLIC_DIR, "apple-touch-icon.png"), await png(full(light), 180));
await out(
    path.join(PUBLIC_DIR, "icon-192.png"),
    await png(full(light, { rounded: true }), 192)
);
await out(
    path.join(PUBLIC_DIR, "icon-512.png"),
    await png(full(light, { rounded: true }), 512)
);
await out(path.join(PUBLIC_DIR, "icon-maskable-512.png"), await png(full(light), 512));
await out(path.join(PUBLIC_DIR, "badge-96.png"), await png(badge(), 96));
// One for each kind of web notification: sw.js.
for (const name of ["text", "code", "missed", "status"])
    await out(path.join(PUBLIC_DIR, `notice-${name}.png`), await notice(name, 192, 0.94));

// iPhone app
const IOS_ICONS = path.join(ROOT, "ios-app/ATGateway/Assets.xcassets/AppIcon.appiconset");
// Every size by itself, because the ones for notifications (38 and 20 points) show the bell.
{
    const looks = [
        ["", light],
        ["dark", dark],
        ["tinted", tinted],
    ];
    const images = [];
    const add = async (points, scale, [look, a]) => {
        const isNotice = points === 38 || points === 20;
        const px = Math.round(points * scale);
        const file = `${isNotice ? "Notice" : "AppIcon"}-${px}${look && `-${look}`}.png`;
        const picture = await png(isNotice ? bell(a) : full(a), px);
        await out(
            path.join(IOS_ICONS, file),
            isNotice && look === "tinted" ? await sharp(picture).grayscale().png().toBuffer() : picture
        );
        images.push({
            ...(look && { appearances: [{ appearance: "luminosity", value: look }] }),
            filename: file,
            idiom: "universal",
            platform: "ios",
            ...(points !== 1024 && { scale: `${scale}x` }),
            size: `${points}x${points}`,
        });
    };
    for (const points of [20, 29, 38, 40, 60, 64, 68, 76, 83.5, 1024])
        for (const scale of points === 1024 ? [1] : points > 64 ? [2] : [2, 3])
            for (const look of looks) await add(points, scale, look);
    await out(
        path.join(IOS_ICONS, "Contents.json"),
        JSON.stringify({ images, info: { author: "xcode", version: 1 } }, null, 2) + "\n"
    );
}
// The kind, on the right side of a notification. iOS shows this picture again across the opened one, so it is
// a low strip there, and only the middle of it is cut out for the small one (NoticeSign.swift).
for (const name of NOTICES)
    await out(
        path.join(ROOT, "ios-app/ATGateway/Notices", `Notice-${name}.png`),
        await sharp({ create: { width: 1440, height: 180, channels: 4, background: "#0000" } })
            .composite([{ input: await notice(name, 168), left: 636, top: 6 }])
            .png({ compressionLevel: 9 })
            .toBuffer()
    );

// Its code page shows the mark by itself, at 132 points.
const alone = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="2 23 96 54">${MARK.color}</svg>`;
const IOS_ASSETS = path.join(ROOT, "ios-app/ATGateway/Assets.xcassets");
for (const n of [2, 3]) await out(path.join(IOS_ASSETS, "Logo.imageset", `Logo@${n}x.png`), await png(alone, 132 * n));
// iOS shows this one while the app starts: a picture only, as big as the one that then draws itself (LogoLoader).
for (const n of [2, 3]) await out(path.join(IOS_ASSETS, "LaunchLogo.imageset", `LaunchLogo@${n}x.png`), await png(alone, 104 * n));
// In three layers for LogoLoader.swift, which draws it while something loads.
for (const part of ["under", "shade", "over"]) {
    const name = `Logo${part[0].toUpperCase()}${part.slice(1)}`;
    const layer = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="2 23 96 54">${await inner(`mark-${part}`)}</svg>`;
    for (const n of [2, 3]) await out(path.join(IOS_ASSETS, `${name}.imageset`, `${name}@${n}x.png`), await png(layer, 132 * n));
    const images = [{ idiom: "universal", scale: "1x" }, ...[2, 3].map((n) => ({ filename: `${name}@${n}x.png`, idiom: "universal", scale: `${n}x` }))];
    await out(path.join(IOS_ASSETS, `${name}.imageset`, "Contents.json"), JSON.stringify({ images, info: { author: "xcode", version: 1 } }, null, 2) + "\n");
}

// Android gateway app: its own repository, so it may not be here.
const ANDROID_RES = path.join(ROOT, "android-app/app/src/main/res");
const vector = (size, width, note = "") => `<?xml version="1.0" encoding="utf-8"?>
<!-- Made by scripts/build-icons.mjs in the web project.${note} -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="${size}dp" android:height="${size}dp"
    android:viewportWidth="100" android:viewportHeight="100">
    <group android:pivotX="50" android:pivotY="50" android:scaleX="${width / 92}" android:scaleY="${width / 92}">
        <path android:fillColor="#FFFFFFFF" android:pathData="${PLAIN_PATH}" />
    </group>
</vector>
`;
if (existsSync(ANDROID_RES)) {
    // 72 of an adaptive icon's 108 units show; the rest is room for the launcher's effects.
    // Its colours follow the line, which Android's own drawings can't do: a picture.
    await rm(path.join(ANDROID_RES, "drawable/ic_launcher_foreground.xml"), { force: true });
    await out(
        path.join(ANDROID_RES, "drawable-xxxhdpi/ic_launcher_foreground.webp"),
        await sharp(await png(svg(place(MARK.color, 744 * (72 / 108))), 432)).webp({ lossless: true }).toBuffer()
    );
    await out(path.join(ANDROID_RES, "drawable/ic_launcher_plain.xml"), vector(108, 50));
    await out(
        path.join(ANDROID_RES, "drawable/ic_launcher_background.xml"),
        `<?xml version="1.0" encoding="utf-8"?>
<!-- Made by scripts/build-icons.mjs in the web project. -->
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <gradient android:angle="270" android:startColor="${light.bg[0]}" android:endColor="${light.bg[1]}" />
</shape>
`
    );
    await out(
        path.join(ANDROID_RES, "drawable/ic_gateway.xml"),
        vector(
            24,
            94,
            " Still, for the status bar; Android's own upload icon keeps moving."
        )
    );
    // Its own notifications: the logo of the kind, large.
    for (const name of ["text", "ringing", "status"])
        await out(
            path.join(ANDROID_RES, `drawable-xxxhdpi/notice_${name}.webp`),
            await sharp(await notice(name, 256, 0.94)).webp({ lossless: true }).toBuffer()
        );
    // Android 7 has no adaptive icons.
    const round = svg(
        `<defs><clipPath id="c"><circle cx="512" cy="512" r="512"/></clipPath></defs><g clip-path="url(#c)">${background(light)}${foreground(light)}</g>`
    );
    for (const [density, size] of [
        ["mdpi", 48],
        ["hdpi", 72],
        ["xhdpi", 96],
        ["xxhdpi", 144],
        ["xxxhdpi", 192],
    ]) {
        const dir = path.join(ANDROID_RES, `mipmap-${density}`);
        const webp = async (text) => sharp(await png(text, size)).webp({ lossless: true }).toBuffer();
        await out(
            path.join(dir, "ic_launcher.webp"),
            await webp(full(light, { rounded: true }))
        );
        await out(path.join(dir, "ic_launcher_round.webp"), await webp(round));
    }
}

// ---- The mark drawing itself, while something loads ----
// The finished picture comes in three layers, and the line uncovers them: what lies below,
// the shadow at the crossing, and the piece that crosses on top (the iPhone app does the same,
// LogoLoader.swift). Once as a file of its own for the launch splash, and once in parts for
// src/components/ios/LogoLoader.tsx.
const LINE = JSON.parse(await readFile(path.join(SRC_DIR, "mark-line.json"), "utf8"));
const steps = LINE.points.map((p, i, all) => (i ? Math.hypot(p[0] - all[i - 1][0], p[1] - all[i - 1][1]) : 0));
const along = steps.map(((sum) => (d) => (sum += d))(0));
const LENGTH = along.at(-1);
/** A piece of the line, and how far along it begins. */
const piece = (from, to) => {
    const kept = LINE.points.map((p, i) => [p, along[i]]).filter(([, at]) => at >= from * LENGTH && at <= to * LENGTH);
    return { d: "M" + kept.map(([p]) => p.join(" ")).join("L"), at: +kept[0][1].toFixed(2) };
};
const LOGO = {
    width: LINE.width + 0.5,
    track: piece(0, 1).d,
    // Not along the crossing itself: the lower layer would peep out beside the upper one.
    under: [piece(0, 0.38), piece(0.62, 1)],
    over: piece(0.36, 0.64),
};
const L = LENGTH.toFixed(2);
const GAP = (LENGTH * 2).toFixed(2);
// 2.7 s around: whole for a moment, taken up from where it began, drawn again.
const LOGO_CSS = `/* Made by scripts/build-icons.mjs. */
.logo-line {
    fill: none;
    stroke-width: ${LOGO.width};
    stroke-linecap: round;
    stroke-linejoin: round;
    stroke-dasharray: ${L}px ${GAP}px;
    stroke-dashoffset: calc(var(--at, 0) * 1px);
}
.logo-draws .logo-line { animation: logo-line 2.7s var(--logo-delay, 0s) infinite; }
.logo-draws .logo-shade { animation: logo-shade 2.7s var(--logo-delay, 0s) infinite; }
.logo-pulled .logo-line { stroke-dasharray: calc(var(--drawn, 0) * ${L}px) ${GAP}px; }
.logo-pulled .logo-shade { opacity: clamp(0, (var(--drawn, 0) - 0.46) / 0.08, 1); }
@keyframes logo-line {
    0% { stroke-dasharray: ${L}px ${GAP}px; stroke-dashoffset: calc(var(--at, 0) * 1px); }
    9.26% { stroke-dasharray: ${L}px ${GAP}px; stroke-dashoffset: calc(var(--at, 0) * 1px); animation-timing-function: cubic-bezier(0.47, 0, 0.53, 1); }
    50% { stroke-dasharray: 0px ${GAP}px; stroke-dashoffset: calc(var(--at, 0) * 1px - ${L}px); animation-timing-function: step-end; }
    50.01% { stroke-dasharray: 0px ${GAP}px; stroke-dashoffset: calc(var(--at, 0) * 1px); animation-timing-function: cubic-bezier(0.47, 0, 0.53, 1); }
    100% { stroke-dasharray: ${L}px ${GAP}px; stroke-dashoffset: calc(var(--at, 0) * 1px); }
}
@keyframes logo-shade {
    0%, 28.8% { opacity: 1; }
    30.4%, 74% { opacity: 0; }
    76%, 100% { opacity: 1; }
}
@media (prefers-reduced-motion: reduce) {
    .logo-draws .logo-line, .logo-draws .logo-shade { animation: none; }
}
`;
await out(path.join(ROOT, "src/generated/logo.css"), LOGO_CSS);
await out(path.join(ROOT, "src/generated/logo.json"), JSON.stringify(LOGO) + "\n");
const LAYERS = {};
for (const part of ["under", "shade", "over"]) {
    const layer = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="2 23 96 54">${await inner(`mark-${part}`)}</svg>`;
    LAYERS[part] = await sharp(await png(layer, 420)).webp({ quality: 90, alphaQuality: 100, effort: 6 }).toBuffer();
    await out(path.join(PUBLIC_DIR, `loading-${part}.webp`), LAYERS[part]);
}
const layerImage = (part, attrs = "") =>
    `<image x="2" y="23" width="96" height="54" href="data:image/webp;base64,${LAYERS[part].toString("base64")}"${attrs}/>`;
const line = (p) => `<path class="logo-line" d="${p.d}" style="--at:${p.at}" stroke="#fff"/>`;
await out(
    path.join(PUBLIC_DIR, "loading.svg"),
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="2 23 96 54" width="96" height="54" class="logo-draws" style="--logo-delay:.6s"><style>${LOGO_CSS}</style><defs><mask id="u" maskUnits="userSpaceOnUse" x="0" y="20" width="100" height="60">${LOGO.under.map(line).join("")}</mask><mask id="o" maskUnits="userSpaceOnUse" x="0" y="20" width="100" height="60">${line(LOGO.over)}</mask></defs><path d="${LOGO.track}" fill="none" stroke="#787880" stroke-opacity=".14" stroke-width="${LOGO.width}" stroke-linecap="round" stroke-linejoin="round"/><g mask="url(#u)">${layerImage("under")}${layerImage("shade", ' class="logo-shade"')}</g><g mask="url(#o)">${layerImage("over")}</g></svg>\n`
);

// ---- iOS launch screens (apple-touch-startup-image) ----
// iOS shows these while a Home Screen web app starts. One per portrait screen
// size, in light and dark, matching the in-page splash (src/app/layout.tsx).
const SPLASH_DEVICES = [
    // [css width, css height, pixel ratio]
    [440, 956, 3], // iPhone 16/17 Pro Max
    [402, 874, 3], // iPhone 16/17 Pro
    [430, 932, 3], // iPhone 14 Pro Max, 15/16 Plus, 15 Pro Max
    [393, 852, 3], // iPhone 14 Pro, 15, 15 Pro, 16
    [428, 926, 3], // iPhone 12/13 Pro Max, 14 Plus
    [390, 844, 3], // iPhone 12, 13, 14, 12/13 Pro
    [375, 812, 3], // iPhone X, XS, 11 Pro, 12/13 mini
    [414, 896, 3], // iPhone XS Max, 11 Pro Max
    [414, 896, 2], // iPhone XR, 11
    [375, 667, 2], // iPhone SE (2nd/3rd gen), 8
    [1024, 1366, 2], // iPad Pro 12.9"
    [834, 1194, 2], // iPad Pro 11"
    [820, 1180, 2], // iPad Air
    [810, 1080, 2], // iPad 10.2"
    [744, 1133, 2], // iPad mini
];

const SPLASH_THEMES = {
    light: { bg: "#FFFFFF", title: "#000000", subtitle: "rgba(60,60,67,0.6)" },
    dark: { bg: "#000000", title: "#FFFFFF", subtitle: "rgba(235,235,245,0.6)" },
};
// Keep in sync with the launch splash in globals.css.
const SPLASH_TITLE = "AT Gateway";
const SPLASH_SUBTITLE = "Your phone, on every device";
const SPLASH_FONT =
    "SF Pro Display, SF Pro Text, Helvetica Neue, Helvetica, Arial, sans-serif";
const markPngB64 = (await png(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="2 23 96 54">${MARK.color}</svg>`, 528)).toString("base64");

/** Mirrors the in-page splash, in CSS px scaled by the device pixel ratio. */
function splash(cw, ch, dpr, theme) {
    const w = cw * dpr;
    const h = ch * dpr;
    const markW = Math.min(136, Math.max(96, Math.min(cw, ch) * 0.26)); // clamp(96px, 26vmin, 136px)
    const icon = (markW * 54) / 96;
    // Group: mark, 18 gap, 28 title line, 4 gap, 20 subtitle line — vertically centered.
    const groupH = icon + 18 + 28 + 4 + 20;
    const top = (ch - groupH) / 2;
    const iconX = (cw - markW) / 2;
    const titleBaseline = top + icon + 18 + 21;
    const subtitleBaseline = top + icon + 18 + 28 + 4 + 15;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${cw} ${ch}">
  <rect width="${cw}" height="${ch}" fill="${theme.bg}"/>
  <image href="data:image/png;base64,${markPngB64}" x="${iconX}" y="${top}" width="${markW}" height="${icon}"/>
  <text x="${cw / 2}" y="${titleBaseline}" text-anchor="middle" font-family="${SPLASH_FONT}" font-size="22" font-weight="600" letter-spacing="-0.44" fill="${theme.title}">${SPLASH_TITLE}</text>
  <text x="${cw / 2}" y="${subtitleBaseline}" text-anchor="middle" font-family="${SPLASH_FONT}" font-size="15" fill="${theme.subtitle}">${SPLASH_SUBTITLE}</text>
</svg>`;
}

const splashLinks = [];
for (const [cw, ch, dpr] of SPLASH_DEVICES) {
    const w = cw * dpr;
    const h = ch * dpr;
    for (const [theme, colors] of Object.entries(SPLASH_THEMES)) {
        const file = `splash/launch-${w}x${h}-${theme}.png`;
        const svgText = splash(cw, ch, dpr, colors);
        const rendered = new Resvg(svgText, {
            fitTo: { mode: "width", value: w },
            font: { loadSystemFonts: true, defaultFontFamily: "Helvetica Neue" },
        }).render();
        await out(path.join(PUBLIC_DIR, file), rendered.asPng());
        splashLinks.push({
            url: `/${file}`,
            media: `(device-width: ${cw}px) and (device-height: ${ch}px) and (-webkit-device-pixel-ratio: ${dpr}) and (orientation: portrait) and (prefers-color-scheme: ${theme})`,
        });
    }
}
// Consumed by src/app/layout.tsx (appleWebApp.startupImage).
await out(
    path.join(ROOT, "src/generated/splash-screens.json"),
    JSON.stringify(splashLinks, null, 4) + "\n"
);
