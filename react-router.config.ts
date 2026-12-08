import type { Config } from "@react-router/dev/config";

const deployment = process.env.CLOUDFLARE_ENV;
const output = deployment === "production" || deployment === "staging" ? deployment : "local";

export default {
  ssr: true,
  buildDirectory: `build/${output}`,
  // Referrer-Policy: no-referrer gives native form posts an opaque origin.
  // The Worker validates the CSRF token and Fetch Metadata before routing POSTs.
  allowedActionOrigins: ["null"],
} satisfies Config;
