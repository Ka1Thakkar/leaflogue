import { describe, expect, it } from "vitest";
import { readerPopoverPosition } from "./reader-popover";
const bounds = { left: 600, top: 100, right: 980, bottom: 700 };
describe("reader popover placement", () => {
  it("opens below when there is space", () => {
    expect(readerPopoverPosition({ left: 620, top: 150 }, { width: 300, height: 250 }, bounds)).toEqual({ left: 620, top: 150 });
  });
  it("flips a tall note above a highlight near the bottom", () => {
    expect(readerPopoverPosition({ left: 900, top: 650 }, { width: 340, height: 400 }, bounds)).toEqual({ left: 640, top: 226 });
  });
  it("clamps an expanded panel to the reader's top and left", () => {
    expect(readerPopoverPosition({ left: 500, top: 300 }, { width: 380, height: 600 }, bounds)).toEqual({ left: 600, top: 100 });
  });
});
