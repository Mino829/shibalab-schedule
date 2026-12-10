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
  const kindLabels = { activity: "確定予定", event: "イベント・会期", candidate: "調整候補", deadline: "締切" };
  return <div onClick={event => {
    const target = event.target as HTMLElement;
    if (target.closest("a, button, .fc-event, .fc-more-link")) return;
    const cell = target.closest<HTMLElement>("[data-date]");
    const cellDate = cell?.dataset.date;
    if (cellDate) void navigate(toDay(cellDate));
  }}>
    <FullCalendar key={date.slice(0, 7)} plugins={[dayGridPlugin, luxonPlugin]} locale={jaLocale}
      timeZone={zone} initialDate={date} initialView="dayGridMonth" headerToolbar={false} fixedWeekCount={false}
      firstDay={1} height="auto" dayMaxEvents={2} showNonCurrentDates={false} displayEventTime={false} nextDayThreshold="01:00:00"
      events={entries.map(({ id, title, start, end, type, allDay, href }) => ({
        id, title, start, end: allDay ? end : (end ?? start), allDay, extendedProps: { kindLabel: kindLabels[type] },
        url: `${href}?${new URLSearchParams({ back })}`, classNames: [`cal-${type}`],
      }))}
      eventDidMount={info => {
        const label = info.event.extendedProps.kindLabel as string | undefined;
        info.el.title = label ? `${label}：${info.event.title}` : info.event.title;
      }}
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
          }}>{info.dayNumberText.replace(/日$/, "")}</a>;
      }}
      eventClick={info => {
        if (!info.event.url || info.jsEvent.ctrlKey || info.jsEvent.metaKey || info.jsEvent.shiftKey || info.jsEvent.altKey) return;
        info.jsEvent.preventDefault();
        void navigate(info.event.url);
      }} />
  </div>;
}
