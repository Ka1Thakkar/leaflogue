import { expect, it } from "vitest";
import type { BookId } from "@leaflogue/contracts";
import { href, parseRoute } from "./router";

const id = "5a540f21-7f61-44d7-89a5-f1b4643ce26c" as BookId;

it("marks a reader pop-out link, and only a reader link, as a reader window", () => {
  expect(parseRoute(href.reader(id, undefined, { window: true }))).toMatchObject({ name: "book", bookId: id, reader: true, readerWindow: true });
  expect(parseRoute(href.reader(id))).not.toHaveProperty("readerWindow");
  expect(parseRoute(`#/library/${id}?window=reader`)).not.toHaveProperty("readerWindow");
});
