import { describe, expect, it } from "vitest";
import { suggestStatusChanges, type TidyWork } from "./status-tidy";

const now = new Date(2026, 11, 6);
const work = (id: string, medium: TidyWork["medium"], status: TidyWork["status"], archived = false): TidyWork => ({ id, title: id, medium, status, archived });

describe("status tidying", () => {
  it("moves unread works with writing to their medium's in-progress or finished status", () => {
    const works = [work("book", "book", "unread"), work("game", "game", "unread"), work("film", "film", "unread"), work("episode", "episode", "unread"), work("blank", "book", "unread")];
    const activity = new Map(works.filter(({ id }) => id !== "blank").map(({ id }) => [id, { writing: 2, lastDay: "2026-12-01" }]));
    expect(suggestStatusChanges(works, activity, now).map(({ id, to }) => [id, to])).toEqual([["book", "reading"], ["episode", "finished"], ["film", "finished"], ["game", "reading"]]);
  });

  it("pauses works in progress with nothing new for six months, where the medium can pause", () => {
    const works = [work("old", "book", "reading"), work("recent", "book", "reading"), work("show", "show", "reading"), work("undated", "album", "reading")];
    const activity = new Map([["old", { writing: 3, lastDay: "2026-05-01" }], ["recent", { writing: 3, lastDay: "2026-11-01" }], ["show", { writing: 1, lastDay: "2025-01-01" }], ["undated", { writing: 1 }]]);
    expect(suggestStatusChanges(works, activity, now).map(({ id, to, reason }) => [id, to, reason])).toEqual([["old", "paused", "quiet-in-progress"], ["show", "paused", "quiet-in-progress"]]);
  });

  it("leaves archived works, finished works and songs alone", () => {
    const works = [work("archived", "book", "unread", true), work("done", "book", "finished"), work("song", "recording", "unread")];
    const activity = new Map(works.map(({ id }) => [id, { writing: 5, lastDay: "2020-01-01" }]));
    expect(suggestStatusChanges(works, activity, now)).toEqual([]);
  });
});
