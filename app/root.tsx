import { Links, Meta, Outlet, Scripts, ScrollRestoration, isRouteErrorResponse, useRouteLoaderData } from "react-router";
import type { ReactNode } from "react";
import type { Route } from "./+types/root";
import { csrfForDocument, requestContext } from "./lib/request.server";
import "./styles.css";

export async function loader({ context }: Route.LoaderArgs) {
  const state = context.get(requestContext);
  return { nonce: state.nonce, csrf: await csrfForDocument(state) };
}

export function shouldRevalidate() { return false; }

export function meta() {
  return [
    { title: "ShibaLab Schedule" },
    { property: "og:title", content: "ShibaLab Schedule" },
    { property: "og:site_name", content: "ShibaLab Schedule" },
    { name: "twitter:card", content: "summary" },
  ];
}

export function Layout({ children }: { children: ReactNode }) {
  const root = useRouteLoaderData<typeof loader>("root");
  return <html lang="ja">
    <head>
      <meta charSet="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
      <meta name="color-scheme" content="light dark" />
      <meta name="theme-color" content="#f7f7f8" media="(prefers-color-scheme: light)" />
      <meta name="theme-color" content="#0b0b0d" media="(prefers-color-scheme: dark)" />
      <link rel="icon" type="image/svg+xml" href="/icon.svg" />
      <link rel="manifest" href="/manifest.webmanifest" />
      <Meta /><Links />
    </head>
    <body>
      <a className="skip-link" href="#main">本文へ移動</a>
      {children}
      <ScrollRestoration nonce={root?.nonce} /><Scripts nonce={root?.nonce} />
    </body>
  </html>;
}

export default function App() { return <Outlet />; }

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const status = isRouteErrorResponse(error) ? error.status : 500;
  return <main id="main" className="public-main">
    <div className="public-card">
      <h1>{status === 404 ? "ページが見つかりません" : "ページを表示できません"}</h1>
      <p>{status === 404 ? "リンクの有効期限やアドレスを確認してください。" : "時間をおいてもう一度お試しください。"}</p>
      <a className="button secondary" href="/">最初のページへ</a>
    </div>
  </main>;
}
