import { describe, expect, expectTypeOf, it } from "vitest";
import {
  BRIDGE_CHANNELS, CATALOG_SEARCH_CHANNEL, LIBRARY_LIST_CHANNEL, SYSTEM_OPEN_EXTERNAL_CHANNEL,
  type Book, type BridgeChannelResult, type CatalogSearch,
} from "./index";

describe("desktop bridge channel table", () => {
  it("gives every bridge method its own channel", () => {
    const channels = Object.values(BRIDGE_CHANNELS).flatMap((namespace) => Object.values(namespace) as string[]);
    expect(new Set(channels).size).toBe(channels.length);
    expect(channels.every((channel) => /^[a-z]+:[a-z-]+$/u.test(channel))).toBe(true);
  });

  it("types each channel's reply as its bridge method's result", () => {
    expectTypeOf<BridgeChannelResult<typeof CATALOG_SEARCH_CHANNEL>>().toEqualTypeOf<CatalogSearch>();
    expectTypeOf<BridgeChannelResult<typeof LIBRARY_LIST_CHANNEL>>().toEqualTypeOf<readonly Book[]>();
    expectTypeOf<BridgeChannelResult<typeof SYSTEM_OPEN_EXTERNAL_CHANNEL>>().toEqualTypeOf<boolean>();
  });
});
