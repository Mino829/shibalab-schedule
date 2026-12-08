import type { Route } from "./+types/ics";
import { membership } from "../lib/access.server";
import { getActivity } from "../lib/activities.server";
import { activityCalendar } from "../lib/schedule";

export async function loader({ context, params }: Route.LoaderArgs) {
  const { state, circle, actor } = await membership(context, params.circleId);
  const item = await getActivity(state.env.DB, actor, circle.id, params.activityId);
  if (!item) throw new Response(null, { status: 404 });
  return new Response(activityCalendar(item, new URL(state.origin).hostname), { headers: {
    "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": 'attachment; filename="shibalab-event.ics"',
  } });
}
