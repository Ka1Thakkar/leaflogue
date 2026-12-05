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
  it("flips above a whole selection near the bottom, never over it", () => {
    // Three selected lines from 600 to 660: the toolbar ends above 600, not on the text.
    const position = readerPopoverPosition({ left: 620, top: 668, above: 600 }, { width: 300, height: 120 }, bounds);
    expect(position.top + 120).toBeLessThanOrEqual(600);
  });
  it("clamps an expanded panel to the reader's top and left", () => {
    expect(readerPopoverPosition({ left: 500, top: 300 }, { width: 380, height: 600 }, bounds)).toEqual({ left: 600, top: 100 });
  });
});
