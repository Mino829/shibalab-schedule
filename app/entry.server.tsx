import { renderToReadableStream } from "react-dom/server";
import { ServerRouter } from "react-router";
import type { EntryContext, RouterContextProvider } from "react-router";
import { requestContext } from "./lib/request.server";

export default async function handleRequest(request: Request, status: number, headers: Headers, router: EntryContext, context: RouterContextProvider) {
  const { nonce, id } = context.get(requestContext);
  const body = await renderToReadableStream(<ServerRouter context={router} url={request.url} nonce={nonce} />, {
    nonce,
    signal: request.signal,
    onError: () => console.error(JSON.stringify({ requestId: id, event: "render_error" })),
  });
  headers.set("Content-Type", "text/html; charset=utf-8");
  return new Response(body, { status, headers });
}

export function handleError(_error: unknown, { context }: { context: RouterContextProvider }) {
  console.error(JSON.stringify({ requestId: context.get(requestContext).id, event: "route_error" }));
}
