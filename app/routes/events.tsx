import { Check, ChevronRight, ExternalLink, Plus } from "lucide-react";
import { useState } from "react";
import { data, Link, redirect } from "react-router";
import type { Route } from "./+types/events";
import { Feedback, PageTitle, StatusMessage } from "../components/common";
import { DateField, DateTimeFields, TimeField } from "../components/date-time";
import { Form } from "../components/form";
import { membership } from "../lib/access.server";
import { eventInterest, listEvents, saveEvent } from "../lib/events.server";
import { calendarBack, dateTimeFormValue, eventInput, ids } from "../lib/forms";
import { actionError, readForm } from "../lib/request.server";
import { dateKey, eventWindowText, formatInstant, localDate, normalizeTimeInput, timeInput, weekdays } from "../lib/schedule";
import type { CalendarEvent } from "../lib/schedule";

export async function loader({ context, params, request }: Route.LoaderArgs) {
  const { state, circle, actor } = await membership(context, params.circleId);
  const events = params.eventId === "new" ? [] : await listEvents(state.env.DB, actor, circle.id, params.eventId);
  const item = events.find(event => event.id === params.eventId);
  if (params.eventId && params.eventId !== "new" && !item) throw new Response(null, { status: 404 });
  const base = `/c/${circle.id}`;
  const query = new URL(request.url).searchParams;
  const edit = params.eventId === "new" || (item?.can_manage === true && query.get("edit") === "1");
  const requestedDate = query.get("date") ?? "";
  const initialDate = params.eventId === "new" && /^(?!0000)\d{4}-\d{2}-\d{2}$/.test(requestedDate) && localDate(requestedDate).isValid
    ? requestedDate : "";
  return { base, events, item, edit, initialDate, back: query.has("back") ? calendarBack(query.get("back"), base) : `${base}/events` };
}

export async function action({ context, params }: Route.ActionArgs) {
  const { state, circle, actor } = await membership(context, params.circleId);
  const form = await readForm(state);
  try {
    const eventId = params.eventId === "new" ? null : ids.parse(params.eventId);
    if (form.get("intent") === "interest" && eventId) {
      const interested = form.get("interested") === "1";
      await eventInterest(state.env.DB, actor, circle.id, eventId, interested);
      return data({ saved: interested ? "興味ありに追加しました。" : "興味ありを解除しました。", error: undefined });
    }
    const entered = Object.fromEntries(form);
    const values = eventInput.safeParse({ ...entered, deadline: dateTimeFormValue(entered, "deadline"),
      opens_at: normalizeTimeInput(entered.opens_at ?? "") ?? entered.opens_at,
      closes_at: normalizeTimeInput(entered.closes_at ?? "") ?? entered.closes_at,
      closed_weekdays: form.getAll("closed_weekdays") });
    if (!values.success) return data({ error: "入力内容を確認してください。会期、営業時間、出典 URL は指定の形式で入力してください。" }, { status: 400 });
    const id = await saveEvent(state.env.DB, actor, circle.id, eventId, values.data);
    return redirect(`/c/${circle.id}/events/${id}`, { status: 303 });
  } catch (error) { return actionError(error); }
}

function EventEditor({ item, initialDate, back, error }: { item?: CalendarEvent; initialDate: string; back: string; error?: string }) {
  const initialStart = item?.starts_on ?? initialDate;
  const initialEnd = item ? dateKey(localDate(item.ends_before).minus({ days: 1 })) : initialDate;
  const [kind, setKind] = useState<"exhibition" | "other">(item?.kind ?? "exhibition");
  const [startsOn, setStartsOn] = useState(initialStart);
  const [endsOn, setEndsOn] = useState(initialEnd);
  const hasHours = Boolean(item?.opens_at || item?.closes_at || item?.hours || item?.closed_weekdays.length || item?.closed_days);
  const hasExtra = Boolean(item?.price || item?.reservation || item?.deadline);
  const isExhibition = kind === "exhibition";

  function handleStartChange(next: string) {
    setStartsOn(prev => {
      setEndsOn(currentEnd => (!currentEnd || currentEnd === prev || (next && currentEnd < next) ? next : currentEnd));
      return next;
    });
  }

  return <div className="workspace-page stack narrow-page editor-page">
    <PageTitle title={item ? "イベント編集" : "イベント登録"}><Link to={back} className="button secondary compact-button">キャンセル</Link></PageTitle>
    <Form method="post" className="panel stack form-panel editor-form">
      <Feedback message={error} />
      <div className="stack compact">
        <label className="field-label">
          <span className="label-text">タイトル<span className="req-mark" aria-hidden="true">*</span></span>
          <input name="title" required maxLength={120} defaultValue={item?.title} placeholder="展示名やイベント名" />
        </label>
        <fieldset className="segment-field">
          <legend>種類</legend>
          <div className="segment-group">
            <label><input type="radio" name="kind" value="exhibition" checked={isExhibition} onChange={() => setKind("exhibition")} /><span>展示</span></label>
            <label><input type="radio" name="kind" value="other" checked={!isExhibition} onChange={() => setKind("other")} /><span>その他</span></label>
          </div>
        </fieldset>
        <div className="form-columns">
          <DateField name="starts_on" label={isExhibition ? "会期の開始" : "開始日"} required value={startsOn} onChange={handleStartChange} />
          <DateField name="ends_on" label={isExhibition ? "会期の最終日" : "最終日"} required value={endsOn} onChange={setEndsOn} />
        </div>
        <div className="form-columns">
          <label className="field-label"><span className="label-text">会場</span>
            <input name="venue" maxLength={120} defaultValue={item?.venue} placeholder="任意" />
          </label>
          <label className="field-label"><span className="label-text">出典 URL</span>
            <input name="source_url" type="url" inputMode="url" autoCorrect="off" autoCapitalize="none" spellCheck={false}
              maxLength={2048} defaultValue={item?.source_url} placeholder="https://..." />
          </label>
        </div>
      </div>

      <details className="disclosure" open={hasHours || Boolean(error) || undefined}>
        <summary>{isExhibition ? "営業時間・休館日" : "開催時間・休み"}</summary>
        <div className="disclosure-body stack compact">
          <div className="form-columns">
            <TimeField name="opens_at" label="開場時刻" defaultValue={item?.opens_at?.slice(0, 5)} />
            <TimeField name="closes_at" label="閉場時刻" defaultValue={item?.closes_at?.slice(0, 5)} />
          </div>
          <fieldset className="weekday-chips">
            <legend>毎週の休館日</legend>
            <div className="chip-row">
              {weekdays.map((day, index) => <label key={day} className="weekday-chip">
                <input type="checkbox" name="closed_weekdays" value={index + 1} defaultChecked={item?.closed_weekdays.includes(index + 1)} />
                <span>{day}</span>
              </label>)}
            </div>
          </fieldset>
          <div className="form-columns">
            <label className="field-label"><span className="label-text">営業時間の補足</span>
              <input name="hours" maxLength={250} defaultValue={item?.hours} placeholder="例 金曜は20:00まで" />
            </label>
            <label className="field-label"><span className="label-text">休館日の補足</span>
              <input name="closed_days" maxLength={250} defaultValue={item?.closed_days} placeholder="例 祝日の場合は翌日" />
            </label>
          </div>
        </div>
      </details>

      <details className="disclosure" open={hasExtra || Boolean(error) || undefined}>
        <summary>料金・予約・締切</summary>
        <div className="disclosure-body stack compact">
          <label className="field-label"><span className="label-text">料金</span>
            <input name="price" maxLength={100} defaultValue={item?.price} placeholder="例 学生 1,000円" />
          </label>
          <label className="field-label"><span className="label-text">予約</span>
            <textarea name="reservation" rows={2} maxLength={250} defaultValue={item?.reservation} placeholder="例 日時指定チケットが必要" />
          </label>
          <DateTimeFields name="deadline" label="締切（日本時間・任意）" defaultValue={item?.deadline ? timeInput(item.deadline) : undefined} />
        </div>
      </details>

      <div className="editor-dock">
        <span className="muted">{item ? "変更内容を保存" : "カレンダーに追加されます"}</span>
        <div className="actions">
          <button className="button primary" type="submit">保存</button>
        </div>
      </div>
    </Form>
  </div>;
}

export default function Events({ loaderData: { base, events, item, edit, initialDate, back }, actionData }: Route.ComponentProps) {
  if (edit) return <EventEditor key={item?.id ?? "new"} item={item} initialDate={initialDate} back={item ? `${base}/events/${item.id}` : back} error={actionData?.error} />;
  if (!item) return <div className="workspace-page stack narrow-page">
    <PageTitle title="イベント"><Link to={`${base}/events/new`} className="button primary"><Plus size={17} aria-hidden="true" />イベント登録</Link></PageTitle>
    <section className="panel"><ul className="item-list full-list">{events.map(event => <li key={event.id}>
      <Link to={`${base}/events/${event.id}`} className="row-link row-accent cal-event">
        <div className="row-body">
          <div className="row-meta">
            <span className="tag cal-event">{event.kind === "exhibition" ? "展示" : "イベント"}</span>
            <span className="muted">{eventWindowText(event)}</span>
            {!!event.interest_count && <span className="muted">· 興味あり {event.interest_count}人</span>}
          </div>
          <strong>{event.title}</strong>
          {event.venue && <span className="muted row-sub">{event.venue}</span>}
        </div>
        <ChevronRight size={16} aria-hidden="true" className="row-chevron" />
      </Link>
    </li>)}</ul>{!events.length && <p className="empty">イベントはありません。</p>}</section>
  </div>;
  const details = [
    ["会期", eventWindowText(item)], ["会場", item.venue], ["料金", item.price],
    ["営業時間", [item.opens_at && item.closes_at ? `${item.opens_at.slice(0, 5)}〜${item.closes_at.slice(0, 5)}` : "", item.hours].filter(Boolean).join(" · ")],
    ["休館日", [item.closed_weekdays.map(number => weekdays[number - 1]).join("・"), item.closed_days].filter(Boolean).join(" · ")],
    ["予約", item.reservation], ["締切", item.deadline && formatInstant(item.deadline)],
    ["興味あり", `${item.interest_count ?? 0}人`],
  ];
  return <div className="workspace-page stack narrow-page">
    <PageTitle title={item.title}><Link className="button secondary compact-button" to={back}>戻る</Link>
      {item.can_manage && <Link className="button secondary compact-button" to={`?${new URLSearchParams({ edit: "1", ...(back !== `${base}/events` ? { back } : {}) })}`}>編集</Link>}</PageTitle>
    <section className="panel stack form-panel">
      <dl className="detail-list">{details.filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        {item.source_url && <div><dt>出典</dt><dd><a className="inline-ext-link" href={item.source_url} target="_blank" rel="noreferrer">公式情報を開く<ExternalLink size={14} aria-hidden="true" /></a></dd></div>}
      </dl>
      <Feedback message={actionData?.error} />
      <StatusMessage message={actionData && "saved" in actionData ? actionData.saved : undefined} />
      <div className="actions">
        <Form method="post"><input type="hidden" name="intent" value="interest" /><input type="hidden" name="interested" value={item.interested ? "0" : "1"} />
          <button className="button secondary" aria-pressed={item.interested} type="submit">
            {item.interested && <Check size={15} aria-hidden="true" />}興味あり
          </button>
        </Form>
        <Link className="button primary" to={`${base}/polls/new?event=${item.id}`}>訪問の日程を調整</Link>
      </div>
    </section>
  </div>;
}
