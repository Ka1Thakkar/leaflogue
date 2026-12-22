/** @vitest-environment happy-dom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiChoice, AiConnectionSummary, LeaflogueBridge } from "@leaflogue/contracts";
import { AiChoicePicker } from "./AiChoicePicker";

type Models = readonly string[] | null;

const connection = (id: string, more: Partial<AiConnectionSummary> = {}): AiConnectionSummary => ({
  id, provider: "codex-local", label: id, models: ["default", "usual-a", "usual-b"], defaultModel: "default", selectedModel: "default",
  capabilities: ["chat"], credential: "local", consented: true, removable: true, ...more,
});

let root: Root;
let container: HTMLDivElement;
let onChange: ReturnType<typeof vi.fn<(choice: AiChoice) => void>>;
/** The questions put to CLIs, each answered when the test says so. */
let asked: { readonly id: string; readonly refresh: boolean; readonly answer: (models: Models) => Promise<void> }[];

beforeEach(() => {
  asked = [];
  onChange = vi.fn();
  const listModels = (id: string, refresh = false) => new Promise<Models>((resolve) => {
    asked.push({ id, refresh, answer: (models) => act(async () => { resolve(models); await Promise.resolve(); }) });
  });
  (window as { leaflogue?: unknown }).leaflogue = { ai: { listModels } } as unknown as LeaflogueBridge;
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  delete (window as { leaflogue?: unknown }).leaflogue;
});

const show = (connections: readonly AiConnectionSummary[]) => act(async () => {
  root.render(<AiChoicePicker connections={connections} value={{ connectionId: connections[0]!.id, model: connections[0]!.selectedModel }} onChange={onChange} />);
});
const toggle = () => act(async () => { container.querySelector<HTMLButtonElement>("[data-ai-choice]")!.click(); });
const searchBox = () => document.querySelector<HTMLInputElement>("input[aria-label='Search models']")!;
const press = (key: string) => act(async () => { searchBox().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
const type = (text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(searchBox(), text);
  searchBox().dispatchEvent(new Event("input", { bubbles: true }));
});
const options = () => Array.from(document.querySelectorAll<HTMLElement>("[role='option']"));
const models = () => options().map((option) => `${option.dataset.connection}:${option.dataset.value}`);
const highlighted = () => options().find((option) => option.dataset.active !== undefined)?.dataset.value;
const note = () => document.querySelector("[role='status']")?.textContent?.trim();

describe("the model picker and a subscription's own list", () => {
  it("picks the model the reader moved to, though the CLI's list arrives after", async () => {
    await show([connection("work")]);
    await toggle();
    await press("ArrowDown");
    await press("ArrowDown");
    expect(highlighted()).toBe("usual-b");
    await asked[0]!.answer(["default", "new-1", "new-2", "usual-b"]);
    expect(highlighted()).toBe("usual-b");
    await press("Enter");
    expect(onChange).toHaveBeenCalledWith({ connectionId: "work", model: "usual-b" });
  });

  it("returns to the model in use when the one the reader moved to is not on the CLI's list", async () => {
    await show([connection("work", { selectedModel: "usual-a" })]);
    await toggle();
    await press("ArrowDown");
    await asked[0]!.answer(["default", "new-1", "usual-a"]);
    expect(highlighted()).toBe("usual-a");
  });

  it("forgets what one account said once the connection stands for another", async () => {
    await show([connection("work", { codexConfigDirectory: "/work" })]);
    await toggle();
    await asked[0]!.answer(["default", "work-only"]);
    expect(models()).toEqual(["work:default", "work:work-only"]);
    await toggle();
    await show([connection("work", { codexConfigDirectory: "/home" })]);
    await toggle();
    expect(models()).toEqual(["work:default", "work:usual-a", "work:usual-b"]);
    await asked[1]!.answer(null);
    expect(note()).toBe("Codex didn’t list its models. These are the usual ones.");
  });

  it("searches what every accepted account reports, without running a CLI the reader never accepted", async () => {
    await show([connection("work"), connection("home"), connection("unused", { consented: false })]);
    await toggle();
    await type("n");
    await type("new");
    expect(asked.map(({ id }) => id)).toEqual(["work", "work", "home"]);
    await asked[2]!.answer(["default", "new-at-home"]);
    expect(models()).toEqual(["home:new-at-home"]);
    await press("Enter");
    expect(onChange).toHaveBeenCalledWith({ connectionId: "home", model: "new-at-home" });
  });

  it("keeps keyboard focus on refresh while it asks, and asks once", async () => {
    await show([connection("work")]);
    await toggle();
    await asked[0]!.answer(["default", "first"]);
    const refresh = document.querySelector<HTMLButtonElement>("button[aria-label='Ask Codex for its models again']")!;
    refresh.focus();
    await act(async () => { refresh.click(); });
    await act(async () => { refresh.click(); });
    expect(asked.map((question) => question.refresh)).toEqual([false, true]);
    expect(document.activeElement).toBe(refresh);
    expect(refresh.disabled).toBe(false);
    await asked[1]!.answer(["default", "second"]);
    expect(models()).toEqual(["work:default", "work:second"]);
  });

  it("shows the built-in list, with nothing to refresh, for an API or where no CLI can run", async () => {
    await show([connection("key", { provider: "openai", credential: "saved" })]);
    await toggle();
    expect(document.querySelector("button[aria-label^='Ask ']")).toBeNull();
    await toggle();
    (window.leaflogue as { ai: unknown }).ai = {};
    await show([connection("work")]);
    await toggle();
    expect(models()).toEqual(["work:default", "work:usual-a", "work:usual-b"]);
    expect(document.querySelector("button[aria-label^='Ask ']")).toBeNull();
    expect(asked).toEqual([]);
  });
});
