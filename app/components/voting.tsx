import { X } from "lucide-react";
import { useState } from "react";
import { choices, dateKey, formatDate, formatInstant, formatSlot, formatTime, instant } from "../lib/schedule";
import type { Slot, Votes } from "../lib/schedule";

const choiceMarks = { yes: "○", maybe: "△", no: "×" } as const;

function VoteRow({ slot, vote, grouped = false }: { slot: Slot; vote?: Votes[string]; grouped?: boolean }) {
  const [selected, setSelected] = useState(Boolean(vote));
  const starts = instant(slot.starts_at);
  const endsOnSameDay = starts.hasSame(instant(slot.ends_at), "day");
  return <fieldset className="vote-row">
      <legend>{grouped ? <>
        <span className="sr-only">{formatDate(slot.starts_at)} </span>
        {formatTime(slot.starts_at)}〜{endsOnSameDay ? formatTime(slot.ends_at) : formatInstant(slot.ends_at)}
      </> : formatSlot(slot)}</legend>
      <div className="vote-choices">
        {choices.map(choice => <label className="vote-choice" data-choice={choice.value} key={choice.value}>
          <input name={`vote:${slot.id}`} type="radio" value={choice.value} defaultChecked={vote === choice.value} onChange={() => setSelected(true)} />
          <span><span className="choice-mark" aria-hidden="true">{choiceMarks[choice.value]}</span> {choice.label}</span>
        </label>)}
        {selected && <label className="vote-choice clear-vote">
          <input name={`vote:${slot.id}`} type="radio" value="" />
          <span><X size={13} aria-hidden="true" />選択を解除</span>
        </label>}
      </div>
    </fieldset>;
}

export function VotingFields({ slots, votes, groupByDay = false }: { slots: Slot[]; votes: Votes; groupByDay?: boolean }) {
  if (!groupByDay) return <div className="vote-list">{slots.map(slot => <VoteRow key={slot.id} slot={slot} vote={votes[slot.id]} />)}</div>;

  const days = new Map<string, Slot[]>();
  for (const slot of slots) {
    const day = dateKey(instant(slot.starts_at));
    const group = days.get(day);
    if (group) group.push(slot);
    else days.set(day, [slot]);
  }
  return <div className="stack">
    {[...days].map(([day, group]) => <section className="vote-list vote-day-group" key={day}>
      <h2><time dateTime={day}>{formatDate(day)}</time></h2>
      {group.map(slot => <VoteRow key={slot.id} slot={slot} vote={votes[slot.id]} grouped />)}
    </section>)}
  </div>;
}
