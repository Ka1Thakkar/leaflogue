import { describe, expect, it } from "vitest";
import type { HighlightId } from "@leaflogue/contracts";
import { LibraryClient } from "./client";
import { FakeTransport } from "./fake-transport";
import { createPublishing, publicLinkBase } from "./publishing";

const HIGHLIGHT = "h1" as HighlightId;

describe("passage publishing", () => {
  it("is offered only when the copy is built with an https address for the public pages", () => {
    expect(publicLinkBase(undefined)).toBeUndefined();
    expect(publicLinkBase("")).toBeUndefined();
    expect(publicLinkBase("https://libredex.example.com/")).toBe("https://libredex.example.com");
    expect(() => publicLinkBase("http://libredex.example.com")).toThrow("public pages");
    expect(() => publicLinkBase("https://libredex.example.com/p")).toThrow("public pages");
  });

  it("reads, publishes and withdraws a passage's link in this library", async () => {
    const transport = new FakeTransport()
      .on("publicationRuntime:settings", () => ({ publicId: "abc", active: true, noteIds: ["n1"], needsReview: false }))
      .on("publicationRuntime:publish", () => ({ publicId: "abc" }))
      .on("publicationRuntime:withdraw", () => null);
    const publishing = createPublishing(new LibraryClient(transport, "library-1"), "https://libredex.example.com");

    expect(publishing.passageUrl("abc")).toBe("https://libredex.example.com/p/abc");
    expect(publishing.embedUrl("abc")).toBe("https://libredex.example.com/embed/abc");
    expect(await publishing.settings(HIGHLIGHT)).toEqual({ publicId: "abc", active: true, noteIds: ["n1"], needsReview: false });
    expect(await publishing.publish({ highlightId: HIGHLIGHT, noteIds: ["n1"], rightsConfirmed: true })).toEqual({ publicId: "abc" });
    await publishing.withdraw("abc");

    expect(transport.calls.map(({ kind, name, args }) => [kind, name, args])).toEqual([
      ["query", "publicationRuntime:settings", { libraryId: "library-1", highlightId: HIGHLIGHT }],
      ["mutation", "publicationRuntime:publish", { libraryId: "library-1", highlightId: HIGHLIGHT, noteIds: ["n1"], rightsConfirmed: true }],
      ["mutation", "publicationRuntime:withdraw", { libraryId: "library-1", publicId: "abc" }],
    ]);
  });
});
