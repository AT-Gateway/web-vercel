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
const badge = () =>
    svg(place(MARK.plain, 960));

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

// iPhone app
const IOS_ICONS = path.join(ROOT, "ios-app/ATGateway/Assets.xcassets/AppIcon.appiconset");
await out(path.join(IOS_ICONS, "AppIcon-1024.png"), await png(full(light), 1024));
await out(path.join(IOS_ICONS, "AppIcon-1024-dark.png"), await png(full(dark), 1024));
await out(path.join(IOS_ICONS, "AppIcon-1024-tinted.png"), await png(full(tinted), 1024));

// Its code page shows the mark by itself, at 132 points.
const alone = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="2 23 96 54">${MARK.color}</svg>`;
const IOS_LOGO = path.join(ROOT, "ios-app/ATGateway/Assets.xcassets/Logo.imageset");
for (const n of [2, 3]) await out(path.join(IOS_LOGO, `Logo@${n}x.png`), await png(alone, 132 * n));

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
// Keep in sync with src/app/splash.ts and the .app-splash styles in globals.css.
const SPLASH_TITLE = "AT Gateway";
const SPLASH_SUBTITLE = "Your phone, on every device";
const SPLASH_FONT =
    "SF Pro Display, SF Pro Text, Helvetica Neue, Helvetica, Arial, sans-serif";
const iconPngB64 = (await png(full(light), 512)).toString("base64");

/** Mirrors the in-page splash, in CSS px scaled by the device pixel ratio. */
function splash(cw, ch, dpr, theme) {
    const w = cw * dpr;
    const h = ch * dpr;
    const icon = Math.min(112, Math.max(64, Math.min(cw, ch) * 0.2)); // clamp(64px, 20vmin, 112px)
    // Group: icon, 18 gap, 28 title line, 4 gap, 20 subtitle line — vertically centered.
    const groupH = icon + 18 + 28 + 4 + 20;
    const top = (ch - groupH) / 2;
    const iconX = (cw - icon) / 2;
    const titleBaseline = top + icon + 18 + 21;
    const subtitleBaseline = top + icon + 18 + 28 + 4 + 15;
    const r = icon * 0.2237;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${cw} ${ch}">
  <rect width="${cw}" height="${ch}" fill="${theme.bg}"/>
  <defs>
    <clipPath id="i"><rect x="${iconX}" y="${top}" width="${icon}" height="${icon}" rx="${r}"/></clipPath>
    <filter id="s" x="-40%" y="-40%" width="180%" height="180%">
      <feDropShadow dx="0" dy="6" stdDeviation="10" flood-opacity="0.16"/>
    </filter>
  </defs>
  <rect x="${iconX}" y="${top}" width="${icon}" height="${icon}" rx="${r}" fill="${theme.bg}" filter="url(#s)"/>
  <image href="data:image/png;base64,${iconPngB64}" x="${iconX}" y="${top}" width="${icon}" height="${icon}" clip-path="url(#i)"/>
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
