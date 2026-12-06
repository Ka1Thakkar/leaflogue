import { expect, it } from "vitest";
import { containedPlace } from "./work-links";

it("names a contained work's place the way its parent counts it", () => {
  expect(containedPlace({ season: 1, number: 2 })).toBe("S1·E2");
  expect(containedPlace({ season: 0, number: 3 })).toBe("Special 3");
  expect(containedPlace({ number: 5 })).toBe("E5");
  expect(containedPlace({ disc: 1, position: 4 })).toBe("Track 4");
  expect(containedPlace({ disc: 2, position: 4 })).toBe("2·4");
  expect(containedPlace({})).toBeUndefined();
});
