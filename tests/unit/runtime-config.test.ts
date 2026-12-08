import { describe, expect, it } from "vitest";
import { createRequestState, csrfForDocument, readForm } from "../../app/lib/request.server";
import { resolveRuntimeConfig } from "../../app/lib/runtime-config.server";

const production = {
  APP_ENV: "production", APP_ORIGIN: "https://schedule.example.test",
  DB: { prepare() { throw new Error("Health check should not access D1"); } },
  ALLOWED_GOOGLE_HOSTED_DOMAINS: "university.example.test", GOOGLE_CLIENT_ID: "fixture.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "fixture", TURNSTILE_SITE_KEY: "fixture-site", TURNSTILE_SECRET_KEY: "fixture-secret",
} as const;

describe("deployment configuration", () => {
  it("accepts the canonical HTTPS production URL and rejects aliases and plaintext requests", () => {
    expect(resolveRuntimeConfig(`${production.APP_ORIGIN}/healthz`, production)).toEqual({ origin: production.APP_ORIGIN, production: true });
    expect(resolveRuntimeConfig("https://unexpected.example.test/login", production)).toMatchObject({ status: 421 });
    expect(resolveRuntimeConfig("http://schedule.example.test/login", production)).toMatchObject({ status: 421 });
  });

  it("rejects invalid hosted settings before serving app requests", () => {
    expect(resolveRuntimeConfig(production.APP_ORIGIN, { ...production, TURNSTILE_SITE_KEY: "1x00000000000000000000AA" }))
      .toMatchObject({ issue: "turnstile_config_invalid", status: 503 });
    expect(resolveRuntimeConfig(production.APP_ORIGIN, { ...production, DB: undefined }))
      .toMatchObject({ issue: "database_config_invalid", status: 503 });
    expect(resolveRuntimeConfig(production.APP_ORIGIN, { ...production, GOOGLE_CLIENT_SECRET: undefined }))
      .toMatchObject({ issue: "oauth_config_invalid", status: 503 });
  });

  it("keeps development configuration restricted to loopback", () => {
    const local = { APP_ENV: "development" } as const;
    expect(resolveRuntimeConfig("http://127.0.0.1:5173/login", local)).toEqual({ origin: "http://127.0.0.1:5173", production: false });
    expect(resolveRuntimeConfig(production.APP_ORIGIN, local)).toMatchObject({ status: 421 });
  });
});

describe("HTML form requests", () => {
  const { APP_ORIGIN: origin } = production;
  const requestId = "fixture-request-id";
  const stateFor = (init?: RequestInit) => createRequestState(new Request(`${origin}/login`, init), {} as Env, origin, requestId);

  it.each([
    { headers: new Headers({ Origin: "https://untrusted.example" }), body: new URLSearchParams(), status: 403, code: "form_origin_forbidden" },
    { headers: new Headers(), body: new URLSearchParams(), status: 403, code: "form_csrf_invalid" },
    { headers: new Headers({ "Content-Type": "application/json" }), body: "{}", status: 415, code: "form_type_unsupported" },
    { headers: new Headers(), body: new URLSearchParams({ description: "a".repeat(24_576) }), status: 413, code: "form_too_large" },
  ])("includes a request ID and error code in $code responses", async ({ headers, body, status, code }) => {
    const state = stateFor({ method: "POST", headers, body });
    const response: unknown = await readForm(state).catch(error => error);
    if (!(response instanceof Response)) throw new Error("Expected a form rejection response");
    expect(response.status).toBe(status);
    expect(response.headers.get("X-Error-Code")).toBe(code);
    expect(response.headers.get("X-Request-ID")).toBe(requestId);
    const message = await response.text();
    expect(message).toContain(code);
    expect(message).toContain(requestId);
  });

  it("reuses the validated form and strips its CSRF token before returning values", async () => {
    const document = stateFor();
    const csrf = await csrfForDocument(document);
    const cookie = document.headers.getSetCookie()[0].split(";", 1)[0];
    const state = stateFor({ method: "POST", headers: { Cookie: cookie, Origin: origin, "Sec-Fetch-Site": "same-origin" },
      body: new URLSearchParams({ csrf, name: "ゲスト" }) });
    const form = readForm(state);
    expect(readForm(state)).toBe(form);
    expect(Object.fromEntries(await form)).toEqual({ name: "ゲスト" });
  });
});
