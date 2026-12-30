import { describe, expect, it } from "vitest";
import { keepUnchanged } from "./keep-unchanged";

const list = () => [{ id: "a", text: "One" }, { id: "b", text: "Two" }];

describe("keepUnchanged", () => {
  it("gives back the same list when nothing changed", () => {
    const before = list();
    expect(keepUnchanged(before, list())).toBe(before);
  });

  it("keeps the items that read the same and takes the one that changed", () => {
    const before = list();
    const after = keepUnchanged(before, [{ id: "a", text: "One" }, { id: "b", text: "Changed" }]);
    expect(after).toEqual([{ id: "a", text: "One" }, { id: "b", text: "Changed" }]);
    expect(after[0]).toBe(before[0]);
    expect(after[1]).not.toBe(before[1]);
  });

  it("follows a new order, an addition and a removal", () => {
    const before = list();
    expect(keepUnchanged(before, [...list()].reverse()).map(({ id }) => id)).toEqual(["b", "a"]);
    expect(keepUnchanged(before, [...list(), { id: "c", text: "Three" }])).toHaveLength(3);
    expect(keepUnchanged(before, [])).toEqual([]);
    expect(keepUnchanged(undefined, before)).toBe(before);
  });
});
