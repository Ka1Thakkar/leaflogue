/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import { DraftScope, useDraftForm } from "./drafts";
const roots: ReturnType<typeof createRoot>[] = [];
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(async () => { for (const root of roots.splice(0)) await act(async () => root.unmount()); document.body.innerHTML = ""; localStorage.clear(); });
function Editor({ revision = 1 }: { revision?: number }) {
  const { form: draftForm, save: saveDraft, clear: clearDraft, revision: draftRevision, status: draftStatus } = useDraftForm("note:one", revision);
  return <form ref={draftForm} onInput={saveDraft}><textarea name="text" defaultValue="Saved source" />{draftStatus}<button type="button" onClick={clearDraft}>Commit</button><output>{draftRevision()}</output></form>;
}
async function mount(scope = "library-a", revision = 1) {
  const node = document.createElement("div"); document.body.append(node);
  const root = createRoot(node); roots.push(root);
  await act(async () => root.render(<DraftScope.Provider value={scope}><Editor revision={revision} /></DraftScope.Provider>));
  return { node, root };
}
async function type(node: HTMLElement, text: string) { const field = node.querySelector("textarea")!; await act(async () => { field.value = text; field.dispatchEvent(new Event("input", { bubbles: true })); }); }
it("keeps simultaneous editors independent and recovers against the original revision", async () => {
  const first = await mount(); await type(first.node, "First window draft");
  const second = await mount("library-a", 2);
  expect(second.node.querySelector("textarea")!.value).toBe("Saved source");
  await type(second.node, "Second window draft");
  expect(localStorage.length).toBe(2);
  const recover = [...second.node.querySelectorAll("button")].find((button) => button.textContent?.startsWith("Recover draft"))!;
  await act(async () => recover.click());
  expect(second.node.querySelector("textarea")!.value).toBe("First window draft");
  expect(second.node.querySelector("output")!.textContent).toBe("1");
  expect(second.node.textContent).toContain("changed since it was written");
  // Choosing to save over the newer version moves the draft onto the current revision.
  await act(async () => [...second.node.querySelectorAll("button")].find((button) => button.textContent === "Save over the newer version")!.click());
  expect(second.node.querySelector("output")!.textContent).toBe("2");
  await act(async () => [...second.node.querySelectorAll("button")].find((button) => button.textContent === "Commit")!.click());
  // Saving retires both this editor's copy and the draft it recovered, so neither is offered again.
  expect(localStorage.length).toBe(0);
  expect(second.node.textContent).not.toContain("Recover draft");
});
it("does not expose recoverable drafts across libraries", async () => {
  const first = await mount("library-a"); await type(first.node, "Private draft");
  const second = await mount("library-b");
  expect(second.node.textContent).not.toContain("Recover draft");
});
it("survives unmount and does not discard a draft on cancel", async () => {
  const first = await mount(); await type(first.node, "Keep my writing");
  await act(async () => first.root.unmount()); roots.splice(roots.indexOf(first.root), 1);
  const reopened = await mount();
  await act(async () => [...reopened.node.querySelectorAll("button")].find((button) => button.textContent?.startsWith("Recover draft"))!.click());
  expect(reopened.node.querySelector("textarea")!.value).toBe("Keep my writing");
});
it("recovers a quote's scene or time mark along with its text", async () => {
  const { HighlightForm } = await import("./components/PassageForms");
  const bookId = "work-1" as Parameters<typeof HighlightForm>[0]["bookId"];
  const resource = encodeURIComponent(`highlight:${bookId}:new`);
  const recover = async (medium: "film" | "recording", fields: Record<string, string>) => {
    localStorage.clear();
    localStorage.setItem(`leaflogue.draft.v1:library-a:${resource}:another-window`, JSON.stringify({ fields, savedAt: Date.now() }));
    const node = document.createElement("div"); document.body.append(node);
    const root = createRoot(node); roots.push(root);
    await act(async () => root.render(<DraftScope.Provider value="library-a"><HighlightForm bookId={bookId} medium={medium} onClose={() => undefined} onSaved={() => undefined} /></DraftScope.Provider>));
    await act(async () => [...node.querySelectorAll("button")].find((button) => button.textContent?.startsWith("Recover draft"))!.click());
    const value = (name: string) => (node.querySelector(`[name="${name}"]`) as HTMLInputElement | HTMLTextAreaElement | null)?.value;
    return value;
  };
  // A film opens marked by time; the recovered draft was marked by scene, so the scene fields must come back.
  const scene = await recover("film", { text: "Get away from her", markKind: "scene", scene: "The loader", character: "Ripley" });
  expect([scene("text"), scene("markKind"), scene("scene"), scene("character")]).toEqual(["Get away from her", "scene", "The loader", "Ripley"]);
  expect(scene("at")).toBeUndefined();
  const time = await recover("recording", { text: "Feeling good", markKind: "time", at: "1:02:03", speaker: "Nina Simone" });
  expect([time("text"), time("markKind"), time("at"), time("speaker")]).toEqual(["Feeling good", "time", "1:02:03", "Nina Simone"]);
});
