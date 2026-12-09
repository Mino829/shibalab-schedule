import type { Route } from "./+types/settings";
import { PageTitle } from "../components/common";
import { Form } from "../components/form";
import { membership } from "../lib/access.server";

export async function loader({ context, params }: Route.LoaderArgs) {
  return (await membership(context, params.circleId)).circle;
}

export default function Settings({ loaderData }: Route.ComponentProps) {
  return <div className="workspace-page stack narrow-page"><PageTitle title="設定" />
    <section className="panel form-panel stack"><h2>アカウント情報</h2>
      <dl className="detail-list"><div><dt>表示名</dt><dd>{loaderData.display_name}</dd></div>
        <div><dt>サークル</dt><dd>{loaderData.name}</dd></div><div><dt>タイムゾーン</dt><dd>日本時間（Asia/Tokyo）</dd></div></dl>
      <div className="settings-actions">
        <Form method="post" action="/logout"><button type="submit" className="button secondary logout-button">ログアウト</button></Form>
      </div>
    </section>
  </div>;
}
