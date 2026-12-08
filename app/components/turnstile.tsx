import { useEffect, useRef, useState } from "react";

const scriptSource = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=shibalabTurnstileLoaded";

type TurnstileApi = {
  render: (element: HTMLElement, config: {
    sitekey: string; action: string; size: "flexible"; language: "ja";
    "response-field": boolean; callback: (token: string) => void;
    "expired-callback": () => void; "error-callback": () => void;
  }) => string;
  remove: (widgetId: string) => void;
};

let turnstileLoading: Promise<TurnstileApi> | undefined;

function loadTurnstile() {
  turnstileLoading ??= new Promise<TurnstileApi>((resolve, reject) => {
    const browser = window as Window & { turnstile?: TurnstileApi; shibalabTurnstileLoaded?: () => void };
    const script = document.createElement("script");
    const cleanup = () => {
      window.clearTimeout(timeout);
      script.removeEventListener("error", fail);
      delete browser.shibalabTurnstileLoaded;
    };
    const fail = () => {
      cleanup();
      script.remove();
      reject(new Error("Turnstile did not load"));
    };
    const timeout = window.setTimeout(fail, 15_000);
    browser.shibalabTurnstileLoaded = () => {
      if (!browser.turnstile) return fail();
      cleanup();
      resolve(browser.turnstile);
    };
    script.addEventListener("error", fail, { once: true });
    script.async = true;
    script.src = scriptSource;
    document.head.appendChild(script);
  }).catch(error => {
    turnstileLoading = undefined;
    throw error;
  });
  return turnstileLoading;
}

export function Turnstile({ sitekey }: { sitekey: string }) {
  const container = useRef<HTMLDivElement>(null);
  const [token, setToken] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    let widget: string | undefined;
    let api: TurnstileApi | undefined;
    const fail = () => { if (active) { setToken(""); setUnavailable(true); } };
    void loadTurnstile().then(client => {
      if (!active || !container.current) return;
      api = client;
      widget = client.render(container.current, { sitekey, action: "guest_vote", size: "flexible", language: "ja",
        "response-field": false,
        callback: value => { if (active) { setToken(value); setUnavailable(false); } },
        "expired-callback": () => { if (active) setToken(""); }, "error-callback": fail,
      });
    }).catch(fail);

    return () => {
      active = false;
      if (widget) api?.remove(widget);
    };
  }, [sitekey, attempt]);

  return <div>
    <div ref={container} tabIndex={-1} />
    <input type="hidden" name="cf-turnstile-response" value={token} readOnly />
    <p aria-live="polite" className={unavailable ? "feedback" : "sr-only"}>{unavailable ? "本人確認を読み込めませんでした。" : ""}</p>
    {unavailable && <button type="button" className="button secondary" onClick={() => {
      setUnavailable(false);
      setAttempt(current => current + 1);
      container.current?.focus();
    }}>再読み込み</button>}
  </div>;
}
