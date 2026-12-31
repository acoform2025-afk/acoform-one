/** Plain JS config, so the server does not have to install TypeScript at start-up (slow start → failed health checks). */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";

/** Changes only when the design rules / drawing reader change: saved layouts made by another version are worked out again. */
function engineStamp() {
  const h = createHash("sha256");
  for (const dir of ["lib/design-engine", "lib/floor-plans"]) for (const f of readdirSync(new URL(dir, import.meta.url)).filter((x) => x.endsWith(".ts")).sort()) h.update(f).update(readFileSync(new URL(`${dir}/${f}`, import.meta.url)));
  return h.digest("hex").slice(0, 16);
}

/** @type {import("next").NextConfig} */
const nextConfig = {
  // @react-pdf/renderer must run as a normal Node package on the server
  serverExternalPackages: ["@react-pdf/renderer"],
  poweredByHeader: false,
  // one stamp per build, baked into the server and the pages: a page from an older build can tell it is out of date
  env: { BUILD_STAMP: process.env.RENDER_GIT_COMMIT || String(Date.now()), ENGINE_STAMP: engineStamp() },
  webpack: (config, { isServer }) => {
    // the DWG reader (LibreDWG WebAssembly) runs in the browser; its Node-only branches are never used there
    if (!isServer) config.resolve.fallback = { ...(config.resolve.fallback ?? {}), module: false, fs: false, path: false, url: false, crypto: false };
    return config;
  },
};

export default nextConfig;
