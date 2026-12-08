import { redirect } from "react-router";
import type { Route } from "./+types/callback";
import { DatabaseError } from "../lib/db.server";
import { completeGoogle } from "../lib/google.server";
import { requestContext } from "../lib/request.server";

export async function loader({ context }: Route.LoaderArgs) {
  try {
    return redirect(await completeGoogle(context.get(requestContext)), { status: 303 });
  } catch (error) {
    if (error instanceof DatabaseError && error.status === 503) throw new Response(null, { status: 503 });
    return redirect("/login?failed=1", { status: 303 });
  }
}
