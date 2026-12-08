import { redirect } from "react-router";
import type { Route } from "./+types/callback";
import { DatabaseError } from "../lib/db.server";
import { completeGoogle, peekGoogleNext } from "../lib/google.server";
import { requestContext } from "../lib/request.server";

export async function loader({ context }: Route.LoaderArgs) {
  const state = context.get(requestContext);
  const next = peekGoogleNext(state);
  try {
    return redirect(await completeGoogle(state), { status: 303 });
  } catch (error) {
    if (error instanceof DatabaseError && error.status === 503) throw new Response(null, { status: 503 });
    const params = new URLSearchParams({ failed: "1" });
    if (next !== "/") params.set("next", next);
    return redirect(`/login?${params}`, { status: 303 });
  }
}
