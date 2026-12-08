import { redirect } from "react-router";
import type { Route } from "./+types/logout";
import { readForm, requestContext } from "../lib/request.server";
import { endSession } from "../lib/session.server";

export async function action({ context }: Route.ActionArgs) {
  const state = context.get(requestContext);
  await readForm(state);
  await endSession(state);
  return redirect("/login", { status: 303 });
}
