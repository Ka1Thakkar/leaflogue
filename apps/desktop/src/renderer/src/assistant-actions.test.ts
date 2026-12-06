import { afterEach, expect, it, vi } from "vitest";
import type { AssistantProposal } from "@leaflogue/contracts";

vi.mock("./components/annotations-changed", () => ({ announceAnnotationsChanged: () => undefined }));
const { carryOutProposal, describeProposal } = await import("./assistant-actions");

const quote = (n: number) => ({ bookId: `b${n}`, highlightId: `h${n}`, highlightRevision: 1, excerpt: `Quote ${n}` });
const proposal = { kind: "add_to_thread", ...quote(1), threadName: "The need to be seen", also: [quote(2), quote(3)] } as unknown as AssistantProposal;
afterEach(() => vi.unstubAllGlobals());

it("shows every quote a thread suggestion would add", () => {
  expect(describeProposal(proposal)).toEqual({ title: "Add 3 quotes to the thread “The need to be seen” (new)", detail: "“Quote 1”\n“Quote 2”\n“Quote 3”" });
});

it("adds every quote to the new thread, and says which could not join", async () => {
  const setHighlightMembership = vi.fn(async ({ highlightId }: { highlightId: string }) => { if (highlightId === "h3") throw new Error("changed"); });
  vi.stubGlobal("window", { leaflogue: { threads: {
    list: async () => [], create: vi.fn(async () => ({ id: "t1", revision: 1 })), delete: vi.fn(),
    getHighlightMembership: async () => [], setHighlightMembership,
  } } });
  await expect(carryOutProposal(proposal)).resolves.toBe("Added 2 of 3 quotes to “The need to be seen”. The others changed since they were suggested.");
  expect(setHighlightMembership.mock.calls.map(([call]) => call.highlightId)).toEqual(["h1", "h2", "h3"]);
});
