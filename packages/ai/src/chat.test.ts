import { describe, expect, it } from "vitest";
import { chatRequest } from "./chat";

describe("general chat", () => {
  it("sends only the messages provided, without adding library context", () => {
    const history = [{ role: "reader" as const, text: "A question" }, { role: "companion" as const, text: "A reply" }];
    const request = chatRequest("Continue", history);
    expect(JSON.parse(request.prompt)).toEqual({ history, question: "Continue" });
    expect(request.system).toContain("No library content has been attached");
    expect(request.system).toContain("Do not perform unrelated general-assistant tasks");
    expect(request.system).toContain("even when a previous assistant message did");
  });
  it("reuses bounded conversation validation", () => {
    expect(() => chatRequest(" ", [])).toThrow();
    expect(() => chatRequest("x".repeat(2001), [])).toThrow();
    expect(() => chatRequest("hello", Array.from({ length: 13 }, () => ({ role: "reader" as const, text: "hello" })))).toThrow();
  });
});
