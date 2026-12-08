import { CalendarDays, ChevronLeft, ChevronRight, Clock3 } from "lucide-react";
import { DateTime } from "luxon";
import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { dateKey, formatDate, localDate, normalizeTimeInput, weekdays, zone } from "../lib/schedule";

type FieldProps = { label: string; name: string; defaultValue?: string; required?: boolean };

export function TimeField({ label, name, defaultValue, required }: FieldProps) {
  return <label className="date-time-field">{label}
    <span className="clock-field">
      <Clock3 size={17} aria-hidden="true" />
      <input name={name} type="text" inputMode="numeric" placeholder="例 0930" maxLength={5}
        defaultValue={defaultValue} required={required} onBlur={event => {
          const input = event.currentTarget;
          const time = normalizeTimeInput(input.value);
          if (time) input.value = time;
        }} />
    </span>
  </label>;
}

export function DateTimeFields({ label, name, defaultValue = "", required, hideLegend }: FieldProps & { hideLegend?: boolean }) {
  const [day, time] = defaultValue.split("T");
  return <fieldset className="date-time-group">
    <legend className={hideLegend ? "sr-only" : undefined}>{label}</legend>
    <div className="date-time-fields">
      <DateField name={`${name}_date`} label="日付" defaultValue={day} required={required} />
      <TimeField name={`${name}_time`} label="時刻" defaultValue={time} required={required} />
    </div>
  </fieldset>;
}

export function DateField({ label, name, defaultValue = "", required }: FieldProps) {
  const inputId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const activeDay = useRef<HTMLButtonElement>(null);
  const focusDay = useRef(false);
  const [enhanced, setEnhanced] = useState(false);
  const [syncedDefault, setSyncedDefault] = useState(defaultValue);
  const [value, setValue] = useState(defaultValue);
  const [cursor, setCursor] = useState<DateTime | null>(null);
  if (syncedDefault !== defaultValue) {
    setSyncedDefault(defaultValue);
    setValue(defaultValue);
  }
  const today = cursor ? dateKey(DateTime.now().setZone(zone)) : "";
  const month = cursor?.startOf("month");

  useEffect(() => {
    setEnhanced(typeof dialog.current?.showModal === "function");
  }, []);
  useEffect(() => {
    if (!cursor || !focusDay.current) return;
    focusDay.current = false;
    activeDay.current?.focus();
  }, [cursor]);

  function openCalendar() {
    const selected = localDate(value);
    focusDay.current = true;
    setCursor(selected.isValid ? selected : DateTime.now().setZone(zone).setLocale("ja-JP"));
    dialog.current?.showModal();
  }

  function moveMonth(direction: number) {
    if (cursor) setCursor(cursor.plus({ months: direction }));
  }

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (!cursor) return;
    let next: DateTime;
    switch (event.key) {
      case "ArrowLeft": next = cursor.minus({ days: 1 }); break;
      case "ArrowRight": next = cursor.plus({ days: 1 }); break;
      case "ArrowUp": next = cursor.minus({ days: 7 }); break;
      case "ArrowDown": next = cursor.plus({ days: 7 }); break;
      case "Home": next = cursor.startOf("week"); break;
      case "End": next = cursor.endOf("week"); break;
      case "PageUp": next = cursor.minus(event.shiftKey ? { years: 1 } : { months: 1 }); break;
      case "PageDown": next = cursor.plus(event.shiftKey ? { years: 1 } : { months: 1 }); break;
      default: return;
    }
    event.preventDefault();
    focusDay.current = true;
    setCursor(next);
  }

  return <div className="date-time-field">
    <label htmlFor={inputId}>{label}</label>
    <div className="date-field" data-calendar={enhanced || undefined}>
      <input id={inputId} name={name} type="date" value={value} required={required} onChange={event => setValue(event.currentTarget.value)} />
      <button type="button" className="icon-button date-picker-open" aria-haspopup="dialog"
        aria-label={value ? `${label}のカレンダーを開く（${formatDate(value)}）` : `${label}のカレンダーを開く`} onClick={openCalendar}>
        <CalendarDays size={17} aria-hidden="true" />
      </button>
    </div>
    <dialog ref={dialog} className="date-picker" aria-labelledby={`${inputId}-picker`} onClose={() => setCursor(null)}>
      {month && cursor && <>
        <h2 id={`${inputId}-picker`}>{label}を選択</h2>
        <div className="date-picker-toolbar">
          <button type="button" className="icon-button" aria-label="前の月" onClick={() => moveMonth(-1)}><ChevronLeft size={18} aria-hidden="true" /></button>
          <p id={`${inputId}-month`} aria-live="polite">{month.toFormat("yyyy年M月")}</p>
          <button type="button" className="icon-button" aria-label="次の月" onClick={() => moveMonth(1)}><ChevronRight size={18} aria-hidden="true" /></button>
        </div>
        <div role="grid" aria-labelledby={`${inputId}-month`} onKeyDown={navigate}>
          <div role="row" className="date-picker-week weekdays">{weekdays.map(day => <span role="columnheader" aria-label={`${day}曜日`} key={day}>{day}</span>)}</div>
          {Array.from({ length: Math.ceil((month.weekday - 1 + (month.daysInMonth ?? 0)) / 7) }, (_, week) =>
            <div role="row" className="date-picker-week" key={week}>
              {Array.from({ length: 7 }, (_, column) => {
                const day = month.plus({ days: week * 7 + column + 1 - month.weekday });
                const key = dateKey(day);
                if (day.month !== month.month) return <span role="gridcell" key={key} />;
                const active = cursor.hasSame(day, "day");
                return <div role="gridcell" aria-selected={key === value} key={key}>
                  <button type="button" ref={active ? activeDay : undefined} tabIndex={active ? 0 : -1}
                    aria-label={day.toFormat("yyyy年M月d日 cccc")} aria-current={key === today ? "date" : undefined}
                    onClick={() => { setValue(key); dialog.current?.close(); }}>{day.day}</button>
                </div>;
              })}
            </div>)}
        </div>
        <div className="date-picker-actions"><button type="button" className="button secondary" onClick={() => dialog.current?.close()}>閉じる</button></div>
      </>}
    </dialog>
  </div>;
}
