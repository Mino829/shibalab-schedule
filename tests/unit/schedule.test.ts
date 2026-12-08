import { describe, expect, it } from "vitest";
import { activityCalendar, generateSlots, localInputToUtc, normalizeTimeInput, readVotes } from "../../app/lib/schedule";
import type { Activity } from "../../app/lib/schedule";

describe("Tokyo dates and candidate generation", () => {
  it("converts times at midnight JST consistently", () => {
    expect(localInputToUtc("2026-12-02T00:00")).toBe("2026-12-01T15:00:00.000Z");
    expect(localInputToUtc("2026-02-30T00:00")).toBeNull();
  });

  it("normalizes typed 24-hour times without accepting impossible hours or minutes", () => {
    expect(normalizeTimeInput("９３０")).toBe("09:30");
    expect(normalizeTimeInput("9:30")).toBe("09:30");
    expect(normalizeTimeInput("0000")).toBe("00:00");
    expect(normalizeTimeInput("24:00")).toBeNull();
    expect(normalizeTimeInput("09:60")).toBeNull();
  });

  it("uses inclusive form dates, excluded days and the requested limit", () => {
    const result = generateSlots({ first: "2026-12-04", last: "2026-12-07", from: "09:00", to: "11:00",
      duration: 60, step: 60, weekdays: [1, 5], excluded: ["2026-12-04"], limit: 1 });
    expect(result).toEqual([{ starts_at: "2026-12-07T00:00:00.000Z", ends_at: "2026-12-07T01:00:00.000Z" }]);
  });

  it("jumps directly past deadlines and opening bounds without iterating every minute", () => {
    const started = performance.now();
    const empty = generateSlots(
      { first: "2026-12-01", last: "2027-02-28", from: "00:00", to: "23:59", duration: 30, step: 1, weekdays: [], excluded: [], limit: 30 },
      undefined,
      "2027-03-01T00:00:00.000Z",
    );
    expect(empty).toEqual([]);
    expect(performance.now() - started).toBeLessThan(250);

    const aligned = generateSlots(
      { first: "2026-12-01", last: "2026-12-05", from: "09:00", to: "12:00", duration: 60, step: 20, weekdays: [], excluded: [], limit: 2 },
      { id: "e", title: "t", kind: "exhibition", venue: "", starts_on: "2026-12-03", ends_before: "2026-12-05",
        deadline: null, price: "", hours: "", closed_days: "", opens_at: "10:15", closes_at: "11:30",
        closed_weekdays: [], reservation: "", source_url: "", interested: false, can_manage: true },
      "2026-12-03T01:20:00.000Z", // 10:20 JST -> must strictly skip 10:20 and pick 10:40 (which ends 11:40 > 11:30), so next day 10:20 JST
    );
    expect(aligned).toEqual([
      { starts_at: "2026-12-04T01:20:00.000Z", ends_at: "2026-12-04T02:20:00.000Z" },
    ]);
  });

  it("preserves a stable UID, line folding and status when an activity is cancelled", () => {
    const item = { id: "activity", title: "展示,東京;".repeat(30), venue: "会場\n東館",
      starts_at: "2026-12-07T00:00:00.000Z", ends_at: "2026-12-07T01:00:00.000Z",
      cancelled_at: "2026-12-02T01:00:00Z", version: 2, updated_at: "2026-12-02T01:00:00Z" } as Activity;
    const ics = activityCalendar(item, "example.test");
    expect(ics).toContain("UID:activity@example.test\r\n");
    expect(ics).toContain("STATUS:CANCELLED\r\n");
    expect(ics).toContain("LOCATION:会場\\n東館\r\n");
    for (const line of ics.split("\r\n")) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });

  it("distinguishes no from no answer", () => {
    const slot = "94f47719-d5d1-4486-a072-25c55ea19223";
    expect(readVotes(new URLSearchParams({ [`vote:${slot}`]: "no" }))).toEqual({ [slot]: "no" });
    expect(readVotes(new URLSearchParams({ [`vote:${slot}`]: "" }))).toEqual({});
  });

  it("omits cleared slots while preserving other ballot selections", () => {
    const cleared = "94f47719-d5d1-4486-a072-25c55ea19223";
    const kept = "3712670d-12e4-47a4-8613-f7c6620c801e";
    expect(readVotes(new URLSearchParams({ [`vote:${cleared}`]: "", [`vote:${kept}`]: "maybe", name: "ゲスト" })))
      .toEqual({ [kept]: "maybe" });
  });

  it("rejects malformed slots, unknown answers, and repeated answers", () => {
    const key = "vote:94f47719-d5d1-4486-a072-25c55ea19223";
    expect(() => readVotes(new URLSearchParams({ "vote:invalid": "yes" }))).toThrow("Invalid slot");
    expect(() => readVotes(new URLSearchParams({ [key]: "unknown" }))).toThrow("Invalid answer");
    expect(() => readVotes(new URLSearchParams([[key, "yes"], [key, "no"]]))).toThrow("Invalid slot");
  });
});
