// Only when the API lives on another address; normally it is this very site.
const api = process.env.NEXT_PUBLIC_API_BASE_URL;
const apiOrigin = api && /^https?:\/\//.test(api) ? new URL(api).origin : "";

/**
 * What a page of this site may load and who it may talk to. Should a hole ever let foreign code in,
 * it can't be fetched from elsewhere, and can't fetch() anything out of here.
 *
 * 'unsafe-inline' for scripts: Next writes its own into the page, and that page is built once for everybody.
 */
const contentSecurityPolicy = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self' ${apiOrigin}`.trim(),
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
].join("; ");

const securityHeaders = [
    // The dev server needs eval and a websocket of its own.
    ...(process.env.NODE_ENV === "production"
        ? [{ key: "Content-Security-Policy", value: contentSecurityPolicy }]
        : []),
    { key: "X-Frame-Options", value: "DENY" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    // Conversations are named in the address: links out of here don't say where they came from.
    { key: "Referrer-Policy", value: "same-origin" },
    {
        key: "Permissions-Policy",
        value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
    reactStrictMode: true,
    poweredByHeader: false,
    serverExternalPackages: ["pg", "fastify", "@fastify/cors", "web-push", "undici"],
    typescript: {
        ignoreBuildErrors: true,
    },
    env: {
        // Identifies the deployed build so the client can notice a newer one.
        NEXT_PUBLIC_BUILD_ID: process.env.VERCEL_GIT_COMMIT_SHA ?? "dev",
    },
    async headers() {
        return [{ source: "/:path*", headers: securityHeaders }];
    },
};

export default nextConfig;
