import { describe, expect, it } from "vitest";
import { CHAT_OUT_OF_SCOPE, chatRequest, chatScopeRequest } from "./chat";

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

describe("keeping the Assistant to its topics", () => {
  it("asks a short classifier about the latest request, with the conversation as data", () => {
    const request = chatScopeRequest("Write my SQL migration", [{ role: "reader", text: "Recommend a film" }]);
    expect(request.system).toContain("Output exactly IN_SCOPE or OUT_OF_SCOPE");
    expect(request.system).toContain("films");
    expect(request.maxOutputTokens).toBe(8);
    expect(JSON.parse(request.prompt)).toEqual({ history: [{ role: "reader", text: "Recommend a film" }], question: "Write my SQL migration" });
    expect(chatRequest("Hi", []).system).toContain(CHAT_OUT_OF_SCOPE);
  });
});
