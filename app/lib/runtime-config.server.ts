const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
const hostedDomain = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/i;

function bareOrigin(value: string | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return url;
  } catch {
    return null;
  }
}

export function configuredDomains(value?: string) {
  return [...new Set(value?.split(",").map(domain => domain.trim().toLowerCase()).filter(Boolean))];
}

export function isTurnstileTestKey(value: string) {
  return value.includes("000000000000000000");
}

type RuntimeConfig = Pick<Env, "APP_ENV" | "APP_ORIGIN" | "ALLOWED_GOOGLE_HOSTED_DOMAINS" | "GOOGLE_CLIENT_ID"
  | "GOOGLE_CLIENT_SECRET" | "TURNSTILE_SITE_KEY" | "TURNSTILE_SECRET_KEY"> & { DB?: Pick<D1Database, "prepare"> };

export function resolveRuntimeConfig(requestUrl: string, env: RuntimeConfig) {
  const incoming = new URL(requestUrl);
  const configured = bareOrigin(env.APP_ORIGIN);
  if (env.APP_ENV === "development") {
    const local = configured ?? incoming;
    if ((env.APP_ORIGIN && !configured) || !loopback.has(local.hostname) || incoming.origin !== local.origin) {
      return { issue: "origin_mismatch", status: 421 } as const;
    }
    return { origin: local.origin, production: false } as const;
  }
  if (env.APP_ENV !== "production" && env.APP_ENV !== "staging") return { issue: "environment_missing", status: 503 } as const;
  if (!configured || configured.protocol !== "https:" || configured.port || loopback.has(configured.hostname)) {
    return { issue: "public_origin_invalid", status: 503 } as const;
  }
  if (incoming.origin !== configured.origin) return { issue: "origin_mismatch", status: 421 } as const;

  if (typeof env.DB?.prepare !== "function") {
    return { issue: "database_config_invalid", status: 503 } as const;
  }
  const domains = configuredDomains(env.ALLOWED_GOOGLE_HOSTED_DOMAINS);
  if (!domains.length || domains.some(domain => !hostedDomain.test(domain)) || !env.GOOGLE_CLIENT_ID?.endsWith(".apps.googleusercontent.com")
    || !env.GOOGLE_CLIENT_SECRET?.trim()) {
    return { issue: "oauth_config_invalid", status: 503 } as const;
  }
  if (!env.TURNSTILE_SITE_KEY?.trim() || !env.TURNSTILE_SECRET_KEY?.trim()
    || isTurnstileTestKey(env.TURNSTILE_SITE_KEY) || isTurnstileTestKey(env.TURNSTILE_SECRET_KEY)) {
    return { issue: "turnstile_config_invalid", status: 503 } as const;
  }
  return { origin: configured.origin, production: env.APP_ENV === "production" } as const;
}
