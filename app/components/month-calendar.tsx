import dayGridPlugin from "@fullcalendar/daygrid";
import jaLocale from "@fullcalendar/core/locales/ja";
import luxonPlugin from "@fullcalendar/luxon3";
import FullCalendar from "@fullcalendar/react";
import { DateTime } from "luxon";
import { useNavigate } from "react-router";
import type { MonthEntry } from "../routes/calendar";
import { dateKey, localDate, zone } from "../lib/schedule";

function cellDateKey(date: Date) {
  return dateKey(DateTime.fromJSDate(date, { zone }));
}

export default function MonthCalendar({ date, entries, toDay, back }: {
  date: string; entries: MonthEntry[]; toDay: (date: string) => string; back: string;
}) {
  const navigate = useNavigate();
  const kindLabels = { activity: "確定", event: "会期", candidate: "候補", deadline: "締切" };
  return <FullCalendar key={date.slice(0, 7)} plugins={[dayGridPlugin, luxonPlugin]} locale={jaLocale}
    timeZone={zone} initialDate={date} initialView="dayGridMonth" headerToolbar={false} fixedWeekCount={false}
    firstDay={1} height="auto" dayMaxEvents={2} showNonCurrentDates={false} displayEventTime={false}
    events={entries.map(({ id, title, start, end, type, allDay, href }) => ({
      id, title: `${kindLabels[type]} · ${title}`, start, end, allDay,
      url: `${href}?${new URLSearchParams({ back })}`, classNames: [`cal-${type}`],
    }))}
    dayCellClassNames={info => cellDateKey(info.date) === date ? ["selected-date"] : []}
    dayCellContent={info => {
      const day = cellDateKey(info.date);
      return <a className="calendar-date" href={toDay(day)} aria-current={day === date ? "date" : undefined}
        aria-label={localDate(day).toFormat("yyyy年M月d日 (ccc)")}
        onClick={event => {
          if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
            event.preventDefault();
            void navigate(toDay(day));
          }
        }}>{info.dayNumberText}</a>;
    }}
    eventClick={info => {
      if (!info.event.url || info.jsEvent.ctrlKey || info.jsEvent.metaKey || info.jsEvent.shiftKey || info.jsEvent.altKey) return;
      info.jsEvent.preventDefault();
      void navigate(info.event.url);
    }} />;
}
