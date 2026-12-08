import { z } from "zod";
import { dateKey, localDate, localInputToUtc, normalizeTimeInput } from "./schedule";

export const ids = z.string().uuid();
export const title = z.string().trim().min(1).max(120);
export const text = (max: number) => z.string().trim().max(max);
export const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => localDate(value).isValid);
export const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const requiredInstant = z.string().transform((value, context) => {
  const utc = localInputToUtc(value);
  if (!utc) { context.addIssue({ code: "custom", message: "日時を確認してください。" }); return z.NEVER; }
  return utc;
});

export function dateTimeFormValue(values: Record<string, string>, name: string, defaultDate = "") {
  const date = values[`${name}_date`];
  if (date === undefined) return values[name] ?? "";
  const clock = values[`${name}_time`] ?? "";
  return date || clock ? `${date || defaultDate}T${normalizeTimeInput(clock) ?? clock}` : "";
}

const optionalInstant = z.literal("").transform(() => null).or(requiredInstant);
const optionalHours = z.literal("").transform(() => null).or(time);
const webLink = z.literal("").or(text(2048).refine(value => {
  try {
    const host = new URL(value);
    return ["https:", "http:"].includes(host.protocol) && !host.username && !host.password;
  } catch {
    return false;
  }
}));

export const eventInput = z.object({
  title, kind: z.enum(["exhibition", "other"]), venue: text(120), starts_on: date, ends_on: date,
  price: text(100), hours: text(250), closed_days: text(250), opens_at: optionalHours, closes_at: optionalHours,
  closed_weekdays: z.array(z.coerce.number().int().min(1).max(7)).max(7),
  reservation: text(250), source_url: webLink, deadline: optionalInstant,
}).refine(input => input.starts_on <= input.ends_on && (input.opens_at === null
  ? input.closes_at === null : input.closes_at !== null && input.opens_at < input.closes_at))
  .transform(({ ends_on, ...values }) => ({ ...values, ends_before: dateKey(localDate(ends_on).plus({ days: 1 })) }));

export function calendarBack(value: string | null, base: string) {
  return value?.startsWith(`${base}?`) ? value : base;
}
