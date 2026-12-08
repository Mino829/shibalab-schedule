import { Plus } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { data, Link, redirect } from "react-router";
import { z } from "zod";
import type { Route } from "./+types/polls";
import { Feedback, PageTitle, ShareLink, StatusMessage } from "../components/common";
import { DateField, DateTimeFields, TimeField } from "../components/date-time";
import { Form } from "../components/form";
import { VotingFields } from "../components/voting";
import { membership } from "../lib/access.server";
import { listEvents } from "../lib/events.server";
import { calendarBack, date, dateTimeFormValue, ids, requiredInstant, text, time, title } from "../lib/forms";
import { listPolls, pollDetail } from "../lib/poll-read.server";
import { managePoll, savePoll } from "../lib/poll-write.server";
import { actionError, randomToken, readForm, tokenHash } from "../lib/request.server";
import { formatInstant, formatSlot, generateSlots, localInputToUtc, normalizeTimeInput, readVotes, timeInput, weekdays } from "../lib/schedule";
import type { CalendarEvent, PollDetail, SlotInput, Votes } from "../lib/schedule";
import { memberVote } from "../lib/vote.server";

const pollFields = z.object({ title, description: text(800), deadline: requiredInstant,
  event_id: z.literal("").transform(() => null).or(ids) });
const conditions = z.object({ first: date, last: date, from: time, to: time,
  duration: z.coerce.number().int().min(1).max(1440), step: z.coerce.number().int().min(1).max(1440),
  weekdays: z.array(z.coerce.number().int().min(1).max(7)).max(7),
  excluded: z.array(date).max(90), limit: z.coerce.number().int().min(1).max(30) });
const states = { draft: "下書き", open: "受付中", closed: "受付終了", finalized: "確定", cancelled: "中止" } as const;
type PollAction = { error?: string; link?: string; revision?: string; generating?: boolean; rows?: SlotInput[]; values?: Record<string, string>; days?: string[]; votes?: Votes; saved?: boolean };

function readCandidateCount(value: string) {
  const count = Number(value);
  return Number.isInteger(count) && count >= 1 && count <= 30 ? count : null;
}

function candidateFields(form: URLSearchParams, values: Record<string, string>) {
  if (values.candidate_count !== undefined) {
    const count = readCandidateCount(values.candidate_count);
    if (count === null) throw new Error("Invalid candidate count");
    return Array.from({ length: count }, (_, index) => {
      const prefix = `slot_${index}`;
      return [dateTimeFormValue(values, `${prefix}_start`), dateTimeFormValue(values, `${prefix}_end`, values[`${prefix}_start_date`])];
    });
  }
  const starts = form.getAll("slot_start");
  const ends = form.getAll("slot_end");
  if (starts.length !== ends.length || starts.length > 30) throw new Error("Invalid candidate count");
  return starts.map((start, index) => [start, ends[index]]);
}

export async function loader({ context, params, request }: Route.LoaderArgs) {
  const { state, circle, actor } = await membership(context, params.circleId);
  const base = `/c/${circle.id}`;
  const query = new URL(request.url).searchParams;
  const back = query.has("back") ? calendarBack(query.get("back"), base) : `${base}/polls`;
  const pollId = params.pollId;
  const creating = pollId === "new";
  const listing = pollId === undefined;
  const parsed = ids.safeParse(pollId);
  if (!listing && !creating && !parsed.success) throw new Response(null, { status: 404 });
  const poll = parsed.success ? await pollDetail(state.env.DB, actor, circle.id, parsed.data) : null;
  if (parsed.success && !poll) throw new Response(null, { status: 404 });
  const editing = creating || (poll?.can_manage === true && query.get("edit") === "1");
  const now = Date.now();
  const snapshot = editing ? { events: await listEvents(state.env.DB, actor, circle.id), polls: [] }
    : listing ? { events: [], polls: (await listPolls(state.env.DB, actor, circle.id)).map(item => ({
      ...item, statusLabel: item.state === "open" && Date.parse(item.deadline) <= now ? "受付終了" : states[item.state],
    })) } : null;
  return { base, poll, editing, snapshot, back, event: query.get("event") ?? "",
    accepting: poll?.state === "open" && Date.parse(poll.deadline) > now };
}

export async function action({ context, params }: Route.ActionArgs) {
  const { state, circle, actor } = await membership(context, params.circleId);
  const parsed = ids.safeParse(params.pollId);
  if (params.pollId !== "new" && !parsed.success) throw new Response(null, { status: 404 });
  const pollId = parsed.success ? parsed.data : null;
  const form = await readForm(state);
  const values = Object.fromEntries(form);
  const days = form.getAll("weekdays");
  const intent = form.get("intent");
  const editorState = { values, days, revision: state.id };
  const deadlineInput = dateTimeFormValue(values, "deadline");
  let votes: Votes | undefined;
  try {
    if (intent === "generate") {
      const formConditions = conditions.safeParse({ ...values, from: normalizeTimeInput(values.from ?? ""), to: normalizeTimeInput(values.to ?? ""),
        weekdays: days, excluded: (values.excluded ?? "").split(/[\s,、]+/).filter(Boolean) });
      const eventId = pollFields.shape.event_id.safeParse(values.event_id ?? "");
      if (!formConditions.success || !eventId.success) return data<PollAction>({ ...editorState, generating: true, error: "候補の期間と時間帯を確認してください。" }, { status: 400 });
      const [event] = eventId.data ? await listEvents(state.env.DB, actor, circle.id, eventId.data) : [];
      if (eventId.data && !event) return data<PollAction>({ ...editorState, generating: true, error: "関連イベントを確認してください。" }, { status: 400 });
      const deadline = localInputToUtc(deadlineInput);
      const earliest = new Date(Math.max(Date.now(), deadline ? Date.parse(deadline) : 0)).toISOString();
      const rows = generateSlots(formConditions.data, event, earliest);
      return data<PollAction>({ ...editorState, rows, generating: true,
        error: rows.length ? undefined : "候補が見つかりません。期間・時間帯と、設定済みの場合は回答締切を確認してください。" });
    }
    if (intent === "save" || intent === "draft") {
      const pairs = candidateFields(form, values).filter(([start, end]) => start || end);
      const slots = pairs.flatMap(([start, end]) => {
        const starts_at = localInputToUtc(start);
        const ends_at = localInputToUtc(end);
        return starts_at && ends_at && starts_at < ends_at ? [{ starts_at, ends_at }] : [];
      });
      if (!slots.length || slots.length !== pairs.length) {
        return data<PollAction>({ ...editorState, error: "候補の日付と、開始・終了の時刻を確認してください。" }, { status: 400 });
      }
      const fields = pollFields.safeParse({ ...values, deadline: deadlineInput });
      if (!fields.success) return data<PollAction>({ ...editorState, error: "タイトルと回答締切の日付・時刻を確認してください。" }, { status: 400 });
      const result = await savePoll(state.env.DB, actor, circle.id, pollId,
        pollId ? z.coerce.number().int().positive().parse(form.get("version")) : null,
        { ...fields.data, initial_state: intent === "draft" ? "draft" : "open" }, slots);
      return redirect(`/c/${circle.id}/polls/${result}`, { status: 303 });
    }
    if (!pollId) throw new Response(null, { status: 404 });
    if (intent === "vote") {
      votes = readVotes(form);
      if (!Object.keys(votes).length) return data<PollAction>({ error: "候補を1件以上選んでください。", votes }, { status: 400 });
      await memberVote(state.env.DB, actor, circle.id, pollId, votes);
      return data<PollAction>({ saved: true });
    }
    const operation = z.enum(["open", "finalize", "share", "unshare", "close", "cancel", "invalidate_guest"]).parse(intent);
    const token = operation === "share" ? randomToken() : null;
    const value = token ? await tokenHash(token) : operation === "finalize" || operation === "invalidate_guest" ? ids.parse(form.get("value")) : null;
    const result = await managePoll(state.env.DB, actor, circle.id, pollId, operation, value);
    if (operation === "finalize" && result) return redirect(`/c/${circle.id}/activities/${result}`, { status: 303 });
    return data<PollAction>({ link: token ? `${state.origin}/p/${token}` : undefined });
  } catch (error) {
    const response = actionError(error);
    if (intent === "vote") return data<PollAction>({ ...response.data, votes }, response.init ?? undefined);
    if (intent === "save" || intent === "draft" || intent === "generate") {
      return data<PollAction>({ ...editorState, ...response.data, generating: intent === "generate" }, response.init ?? undefined);
    }
    return response;
  }
}

const confirmations = {
  finalize: { label: "この候補で確定", prompt: "この候補で日程を確定しますか？", confirm: "確定する", style: "secondary" },
  unshare: { label: "公開停止", prompt: "ゲスト用リンクの公開を停止しますか？", confirm: "公開停止する", style: "secondary" },
  cancel: { label: "調整を中止", prompt: "この日程調整を中止しますか？", confirm: "中止する", style: "text-button" },
  invalidate_guest: { label: "ゲスト回答を無効にする", prompt: "このゲスト回答を無効にしますか？", confirm: "無効にする", style: "text-button" },
  share: { label: "リンクを再発行", prompt: "ゲスト用リンクを再発行しますか？", confirm: "再発行する", style: "secondary" },
} as const;

function ConfirmPollAction({ intent, value, description }: { intent: keyof typeof confirmations; value?: string; description?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const { label, prompt, confirm, style } = confirmations[intent];

  return <Form method="post" onSubmit={() => { dialog.current?.close?.(); }}>
    {value && <input type="hidden" name="value" value={value} />}
    <button className={`button ${style}`} type="submit" name="intent" value={intent} onClick={event => {
      const modal = dialog.current;
      if (typeof modal?.showModal !== "function") return;
      event.preventDefault();
      modal.hidden = false;
      modal.showModal();
    }}>{label}</button>
    <dialog ref={dialog} hidden className="confirm-dialog" aria-labelledby={id}
      aria-describedby={description ? `${id}-description` : undefined} onClose={event => { event.currentTarget.hidden = true; }}>
      <div className="stack compact">
        <h2 id={id}>{prompt}</h2>
        {description && <p id={`${id}-description`}>{description}</p>}
        <div className="actions">
          <button type="button" className="button secondary" onClick={() => dialog.current?.close()}>キャンセル</button>
          <button type="submit" className="button primary" name="intent" value={intent}>{confirm}</button>
        </div>
      </div>
    </dialog>
  </Form>;
}

type CandidateRow = { key: number; day: string; start: string; end: string; endDay: string };
const blankCandidate = (key: number): CandidateRow => ({ key, day: "", start: "", end: "", endDay: "" });

function Editor({ poll, events, event, base, result }: {
  poll: PollDetail | null; events: CalendarEvent[]; event: string; base: string; result?: PollAction;
}) {
  const previous = result?.rows?.length ? result.rows : poll?.slots ?? [];
  const get = (name: string, fallback: string = "") => result?.values?.[name] ?? fallback;
  const [rows, setRows] = useState(() => {
    const count = readCandidateCount(get("candidate_count"));
    if (!result?.rows?.length && count !== null) return Array.from({ length: count }, (_, key) => ({
      key, day: get(`slot_${key}_start_date`), start: get(`slot_${key}_start_time`),
      end: get(`slot_${key}_end_time`), endDay: get(`slot_${key}_end_date`),
    }));
    if (!previous.length) return [blankCandidate(0)];
    return previous.map((row, key) => {
      const [day, start] = timeInput(row.starts_at).split("T");
      const [endDay, end] = timeInput(row.ends_at).split("T");
      return { key, day, start, end, endDay: endDay === day ? "" : endDay };
    });
  });
  const nextKey = useRef(rows.length);
  const generated = useRef<HTMLParagraphElement>(null);
  const deadlineHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { generated.current?.focus(); }, []);
  const description = get("description", poll?.description);
  const eventId = get("event_id", poll?.event_id ?? event);
  const deadline = poll ? timeInput(poll.deadline) : "";
  const deadlineValue = result?.values?.deadline_date !== undefined
    ? `${get("deadline_date")}T${get("deadline_time")}` : get("deadline", deadline);
  return <div className="workspace-page stack narrow-page">
    <PageTitle title={poll ? "日程調整を編集" : "日程調整を作成"}><Link className="button secondary" to={`${base}/polls${poll ? `/${poll.id}` : ""}`}>戻る</Link></PageTitle>
    <Form method="post" className="panel stack form-panel">
      <Feedback message={result?.error} />
      {poll && <input type="hidden" name="version" value={poll.version} />}
      <input type="hidden" name="candidate_count" value={rows.length} />
      <label>タイトル<input name="title" required maxLength={120} defaultValue={get("title", poll?.title ?? events.find(e => e.id === event)?.title)} /></label>
      <section className="stack compact poll-editor-section" aria-labelledby="candidate-heading">
        <div className="section-heading"><h2 id="candidate-heading">候補日</h2><p className="muted">日本時間・24時間表記</p></div>
        {result?.generating && !!result.rows?.length && <div className="section-heading">
          <p role="status" ref={generated} tabIndex={-1} className="feedback success">{result.rows.length}件の候補を作成しました。</p>
          <a className="button secondary" href="#deadline-heading" onClick={event => {
            event.preventDefault();
            deadlineHeading.current?.focus();
          }}>回答締切を入力する</a>
        </div>}
        {rows.map((row, index) => {
          const prefix = `slot_${index}`;
          return <fieldset key={row.key} className="candidate-row">
            <legend>候補 {index + 1}</legend>
            <div className="candidate-fields">
              <DateField name={`${prefix}_start_date`} label="日付" defaultValue={row.day} />
              <TimeField name={`${prefix}_start_time`} label="開始時刻" defaultValue={row.start} />
              <TimeField name={`${prefix}_end_time`} label="終了時刻" defaultValue={row.end} />
            </div>
            <div className="actions candidate-options">
              <details className="candidate-end-day" open={!!row.endDay || undefined}>
                <summary>終了日を変更</summary>
                <DateField name={`${prefix}_end_date`} label="終了日" defaultValue={row.endDay} />
              </details>
              {rows.length > 1 && <button aria-label={`候補 ${index + 1}を削除`} className="button text-button" type="button"
                onClick={() => setRows(current => current.filter(entry => entry.key !== row.key))}>削除</button>}
            </div>
          </fieldset>;
        })}
        {rows.length < 30 && <div><button type="button" className="button secondary" onClick={() => {
          const row = blankCandidate(nextKey.current++);
          setRows(current => [...current, row]);
        }}><Plus aria-hidden="true" size={16} />候補日を追加</button></div>}
        <details open={!!(result?.generating && result.error) || undefined} className="generator">
        <summary>候補日をまとめて作る</summary>
        <div className="stack">
          <div className="form-columns"><DateField name="first" label="期間の開始" defaultValue={get("first")} />
            <DateField name="last" label="期間の最終日" defaultValue={get("last")} /></div>
          <div className="form-columns"><TimeField name="from" label="時間帯の開始" defaultValue={get("from", "10:00")} />
            <TimeField name="to" label="時間帯の終了" defaultValue={get("to", "18:00")} /></div>
          <fieldset className="inline-fieldset"><legend>曜日</legend>{weekdays.map((day, index) => <label key={day}>
            <input type="checkbox" name="weekdays" value={index + 1} defaultChecked={result?.days?.includes(String(index + 1))} />{day}
          </label>)}</fieldset>
          <div className="form-columns three"><label>所要時間（分）<input name="duration" type="number" min={1} max={1440} defaultValue={get("duration", "60")} /></label>
            <label>刻み幅（分）<input name="step" type="number" min={1} max={1440} defaultValue={get("step", "60")} /></label>
            <label>候補数の上限<input name="limit" type="number" min={1} max={30} defaultValue={get("limit", "10")} /></label></div>
          <label>除外日（YYYY-MM-DD、空白区切り）<input name="excluded" defaultValue={get("excluded")} /></label>
          <div><button className="button secondary" type="submit" name="intent" value="generate" formNoValidate>候補一覧を作る</button></div>
        </div>
        </details>
      </section>
      <section className="stack compact poll-editor-section" aria-labelledby="deadline-heading">
        <div className="section-heading"><h2 ref={deadlineHeading} id="deadline-heading" tabIndex={-1}>回答締切</h2><p className="muted">日本時間・24時間表記</p></div>
        <DateTimeFields name="deadline" label="回答締切の日時（日本時間）" defaultValue={deadlineValue} required hideLegend />
      </section>
      <details className="generator" open={Boolean(description || eventId) || undefined}>
        <summary>任意の設定</summary>
        <div className="stack compact">
          <label>説明<textarea name="description" rows={2} maxLength={800} defaultValue={description} /></label>
          <label>関連イベント<select name="event_id" defaultValue={eventId}>
            <option value="">関連イベントなし</option>{events.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
        </div>
      </details>
      <div className="actions"><button type="submit" className="button primary" name="intent" value="save">{poll ? "変更を保存" : "調整を作成"}</button>
        {!poll && <button type="submit" className="button secondary" name="intent" value="draft">下書きに保存</button>}</div>
    </Form>
  </div>;
}

export default function Polls({ loaderData, actionData }: Route.ComponentProps) {
  const { base, poll, editing, snapshot, event, back, accepting } = loaderData;
  const result = actionData as PollAction | undefined;
  if (editing) return <Editor key={result?.revision ?? poll?.id ?? "new"} base={base} poll={poll} events={snapshot?.events ?? []} event={event} result={result} />;
  if (!poll) return <div className="workspace-page stack">
    <PageTitle title="日程調整"><Link className="button primary" to={`${base}/polls/new`}><Plus size={17} aria-hidden="true" />日程調整を作成</Link></PageTitle>
    <section className="panel"><ul className="item-list full-list">
      {snapshot?.polls.map(item => <li key={item.id}><Link to={`${base}/polls/${item.id}`}>
        <span className={`tag cal-${item.state === "finalized" ? "activity" : "candidate"}`}>{item.statusLabel}</span>
        <strong>{item.title}</strong><span className="muted">締切 {formatInstant(item.deadline)}</span>
      </Link></li>)}
    </ul>{!snapshot?.polls.length && <p className="empty">日程調整はありません。</p>}</section>
  </div>;
  const canFinalize = poll.can_manage && ["open", "closed"].includes(poll.state);
  const isDraft = poll.state === "draft";
  const canShare = poll.can_manage && accepting;
  return <div className="workspace-page stack">
    <PageTitle title={poll.title}><Link className="button secondary" to={back}>戻る</Link>
      {poll.can_manage && (poll.state === "draft" || poll.state === "open") && <Link className="button secondary" to="?edit=1">候補を編集</Link>}
      {poll.activity_id && <Link className="button primary" to={`${base}/activities/${poll.activity_id}`}>確定予定を表示</Link>}
    </PageTitle>
    <Feedback message={result?.error} />
    <section className="panel form-panel stack compact">
      <div className="actions"><span className="tag cal-candidate">{poll.state === "open" && !accepting ? "受付終了" : states[poll.state]}</span>
        <span className="muted">回答締切 <time dateTime={poll.deadline}>{formatInstant(poll.deadline)}</time>（日本時間）</span></div>
      {poll.description && <p className="prose-text">{poll.description}</p>}
      <div className="actions"><span>メンバー回答 <strong>{poll.member_answered} / {poll.member_total}</strong></span><span>ゲスト回答 <strong>{poll.guest_count}人</strong></span></div>
      {poll.can_manage && isDraft && <Form method="post">
        <button type="submit" className="button primary" name="intent" value="open">回答受付を開始</button>
      </Form>}
      {canShare && result?.link && <ShareLink label="ゲスト用の回答リンク" url={result.link} primaryCopy />}
      {canShare && !result?.link && (poll.has_share
        ? <ConfirmPollAction intent="share" description="以前のリンクは使えなくなります。既存のゲストは同じブラウザからも回答を編集できなくなるため、重複回答に注意してください。" />
        : <Form method="post" className="stack compact">
          <p className="muted">タイトル・説明・回答締切・候補日時は、リンクを開いた人にそのまま表示されます。</p>
          <div><button className="button primary" type="submit" name="intent" value="share">ゲスト用リンクを作る</button></div>
        </Form>)}
      {canFinalize && !accepting && <div><a className="button primary" href="#poll-results">候補を選んで確定</a></div>}
    </section>
    <section id="poll-results" className="panel form-panel stack compact" tabIndex={-1}>
      <h2>候補別の集計</h2>
      <ul className="item-list result-list">{poll.slots.map(slot => <li key={slot.id}>
        <div><strong>{formatSlot(slot)}</strong><span className="summary-counts">参加可 {slot.yes} · 未定 {slot.maybe} · 参加不可 {slot.no} · メンバー未回答 {slot.unanswered}</span></div>
        {canFinalize && <ConfirmPollAction intent="finalize" value={slot.id} description={formatSlot(slot)} />}
      </li>)}</ul>
    </section>
    {!result?.link && <StatusMessage message={result?.saved ? "回答を保存しました。" : undefined} />}
    {accepting && <section className="panel form-panel stack compact">
      <h2>自分の回答</h2>
      <Form method="post" className="stack"><VotingFields slots={[...poll.slots].sort((a, b) => a.starts_at.localeCompare(b.starts_at))} votes={result?.votes ?? poll.my_votes} />
        <div><button className="button primary" type="submit" name="intent" value="vote">回答を保存</button></div>
      </Form>
    </section>}
    {poll.can_manage && (poll.has_share || poll.guest_respondents.length > 0 || isDraft || canFinalize) && <details className="panel generator">
      <summary>調整の管理</summary>
      <div className="stack compact">
      {poll.has_share && <ConfirmPollAction intent="unshare" />}
      {poll.guest_respondents.length > 0 && <ul className="item-list result-list">{poll.guest_respondents.map(guest => <li key={guest.id}>
        <span>{guest.name}</span><ConfirmPollAction intent="invalidate_guest" value={guest.id} description={guest.name} />
      </li>)}</ul>}
      {(isDraft || canFinalize) && <div className="actions">
        {accepting && <Form method="post"><button type="submit" className="button secondary" name="intent" value="close">回答を締め切る</button></Form>}
        <ConfirmPollAction intent="cancel" />
      </div>}
      </div>
    </details>}
  </div>;
}
