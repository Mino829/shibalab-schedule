import { Link, redirect } from "react-router";
import type { Route } from "./+types/home";
import { PublicPage } from "../components/common";
import { Form } from "../components/form";
import { requireUser } from "../lib/access.server";
import { memberships as listMemberships } from "../lib/members.server";
import { requestContext } from "../lib/request.server";

export async function loader({ context }: Route.LoaderArgs) {
  const state = context.get(requestContext);
  const actor = await requireUser(state);
  const memberships = await listMemberships(state.env.DB, actor);
  const active = memberships.filter(item => item.status === "active");
  if (active.length === 1) return redirect(`/c/${active[0].id}`);
  return { memberships };
}

export default function Home({ loaderData }: Route.ComponentProps) {
  return <PublicPage><section className="public-card">
    <h1>サークル</h1>
    {!loaderData.memberships.length && <p>管理者から受け取った招待リンクを開いてください。</p>}
    <ul className="item-list">
      {loaderData.memberships.map(item => <li key={item.id}>{item.status === "active" ? <Link to={`/c/${item.id}`}>{item.name}</Link>
        : <><strong>{item.name}</strong><span className="muted">{item.status === "pending" ? "承認待ち" : "利用停止中"}</span></>}</li>)}
    </ul>
    <Form method="post" action="/logout"><button type="submit" className="button secondary">ログアウト</button></Form>
  </section></PublicPage>;
}
