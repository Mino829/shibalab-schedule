import { data } from "react-router";
import { z } from "zod";
import type { Route } from "./+types/members";
import { ConfirmDialog, Feedback, PageTitle, ShareLink, StatusMessage } from "../components/common";
import { Form } from "../components/form";
import { membership } from "../lib/access.server";
import { ids } from "../lib/forms";
import { createInvite, listMembers, revokeInvite, updateMember } from "../lib/members.server";
import { actionError, randomToken, readForm, tokenHash } from "../lib/request.server";
import { formatInstant } from "../lib/schedule";

const roles = { owner: "オーナー", admin: "管理者", member: "メンバー" } as const;
const statuses = { pending: "承認待ち", active: "有効", suspended: "利用停止中" } as const;

export async function loader({ context, params }: Route.LoaderArgs) {
  const { state, circle, actor } = await membership(context, params.circleId);
  if (circle.role === "member") throw new Response(null, { status: 403 });
  const result = await listMembers(state.env.DB, actor, circle.id);
  return { result, role: circle.role };
}

const savedMessages = { revoke: "招待リンクを失効しました。", active: "メンバーを更新しました。", suspended: "利用を停止しました。" } as const;

export async function action({ context, params }: Route.ActionArgs) {
  const { state, circle, actor } = await membership(context, params.circleId);
  if (circle.role === "member") throw new Response(null, { status: 403 });
  const form = await readForm(state);
  try {
    const intent = z.enum(["invite", "revoke", "active", "suspended"]).parse(form.get("intent"));
    if (intent === "invite") {
      const token = randomToken();
      await createInvite(state.env.DB, actor, circle.id, await tokenHash(token),
        z.coerce.number().int().min(1).max(30).parse(form.get("days")),
        z.coerce.number().int().min(1).max(100).parse(form.get("uses")));
      return data({ invite: `${state.origin}/invite/${token}`, saved: undefined, error: undefined });
    }
    if (intent === "revoke") await revokeInvite(state.env.DB, actor, circle.id, z.string().regex(/^[a-f\d]{12}$/).parse(form.get("code")));
    else await updateMember(state.env.DB, actor, circle.id, ids.parse(form.get("user")), intent, z.enum(["admin", "member"]).parse(form.get("role")));
    return data({ invite: undefined, saved: savedMessages[intent], error: undefined });
  } catch (error) { return actionError(error); }
}

export default function Members({ loaderData: { result, role }, actionData }: Route.ComponentProps) {
  const orderedMembers = [...result.members].sort((a, b) => {
    const rank = (status: string) => status === "pending" ? 0 : status === "active" ? 1 : 2;
    return rank(a.status) - rank(b.status);
  });
  return <div className="workspace-page stack narrow-page">
    <PageTitle title="メンバー" />
    <Feedback message={actionData?.error} />
    <StatusMessage message={actionData && "saved" in actionData ? actionData.saved : undefined} />
    <section className="panel form-panel stack"><h2>招待リンク</h2>
      <Form method="post" className="stack compact">
        <div className="form-columns compact-pair">
          <label className="field-label"><span className="label-text">有効日数</span><input name="days" type="number" min={1} max={30} defaultValue={7} required /></label>
          <label className="field-label"><span className="label-text">利用上限</span><input name="uses" type="number" min={1} max={100} defaultValue={1} required /></label>
        </div><div><button type="submit" className="button primary" name="intent" value="invite">招待リンクを発行</button></div>
      </Form>
      {actionData && "invite" in actionData && actionData.invite && <ShareLink
        label="招待リンク"
        url={actionData.invite}
        primaryCopy
        hint="このリンクはこの画面でのみ表示されます。閉じた後は再表示できません。"
      />}
      {!!result.invites.length && <ul className="item-list result-list">{result.invites.map(invite => <li key={invite.code}>
        <span>期限 {formatInstant(invite.expires_at)} · 使用 {invite.uses} / {invite.max_uses}件</span>
        <Form method="post"><input type="hidden" name="code" value={invite.code} />
          <button type="submit" className="button secondary compact-button" name="intent" value="revoke">失効</button></Form>
      </li>)}</ul>}
    </section>
    <section className="panel form-panel stack compact"><h2>メンバー一覧</h2>
      <ul className="item-list result-list">{orderedMembers.map(member => <li key={member.user_id}>
        <div><strong>{member.display_name}</strong><span className="muted">{roles[member.role]} · {statuses[member.status]}</span></div>
        {member.role !== "owner" && (role === "owner" || member.role === "member") && <div className="actions">
          <Form method="post" className="actions">
            <input type="hidden" name="user" value={member.user_id} />
            {role === "owner" ? <label className="short-label">ロール<select name="role" defaultValue={member.role}><option value="member">メンバー</option><option value="admin">管理者</option></select></label>
              : <input type="hidden" name="role" value="member" />}
            <button type="submit" className="button secondary compact-button" name="intent" value="active">{member.status === "pending" ? "承認" : member.status === "suspended" ? "再開" : "保存"}</button>
          </Form>
          {member.status !== "suspended" && <ConfirmDialog trigger="利用停止" title={`${member.display_name}さんの利用を停止しますか？`}
            confirm="利用停止する" triggerClassName="button text-button danger-text" confirmClassName="button danger">
            <input type="hidden" name="user" value={member.user_id} />
            <input type="hidden" name="role" value={role === "owner" ? member.role : "member"} />
            <input type="hidden" name="intent" value="suspended" />
          </ConfirmDialog>}
        </div>}
      </li>)}</ul>
    </section>
  </div>;
}
