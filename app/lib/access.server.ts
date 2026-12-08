import { redirect } from "react-router";
import type { RouterContextProvider } from "react-router";
import { DatabaseError } from "./db.server";
import { safeNext } from "./google.server";
import { activeMembership } from "./members.server";
import { requestContext } from "./request.server";
import type { RequestState } from "./request.server";
import { sessionUser } from "./session.server";

const users = new WeakMap<RequestState, ReturnType<typeof sessionUser>>();

export async function verifiedUser(state: RequestState) {
  try {
    const lookup = users.get(state) ?? sessionUser(state);
    users.set(state, lookup);
    return await lookup;
  } catch (error) {
    if (error instanceof DatabaseError && error.status === 503) {
      throw new Response("現在ログイン情報に接続できません。", { status: 503 });
    }
    throw error;
  }
}

export async function requireUser(state: RequestState, returnTo?: string) {
  const user = await verifiedUser(state);
  if (user) return user;
  const suffix = returnTo ? `?${new URLSearchParams({ next: returnTo })}` : "";
  throw redirect(`/login${suffix}`);
}

/** The page to return to after login. Client data requests (`/path.data`) map back to the page URL. */
export function returnPath(state: RequestState) {
  const url = new URL(state.request.url);
  url.pathname = url.pathname.replace(/\/_\.data$/, "/").replace(/\.data$/, "");
  for (const internal of ["_routes", "index"]) if (url.searchParams.has(internal)) url.searchParams.delete(internal);
  const next = safeNext(`${url.pathname}${url.search}`);
  return next === "/" ? undefined : next;
}

export async function membership(context: Readonly<RouterContextProvider>, circleId: string) {
  const state = context.get(requestContext);
  const actor = await requireUser(state, returnPath(state));
  const circle = await activeMembership(state.env.DB, actor, circleId);
  if (!circle) throw new Response("このサークルは表示できません。", { status: 404 });
  return { state, circle, actor };
}
