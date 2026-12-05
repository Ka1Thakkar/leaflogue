import { writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { createProfile, launch, removeProfile, type Profile } from "./harness";

let profile: Profile;
test.beforeEach(() => { profile = createProfile(); });
test.afterEach(async () => { await removeProfile(profile); });

test("saves home shortcuts through real IPC without opening the account folders", async () => {
  const session = await launch(profile);
  await session.page.getByRole("button", { name: "Set up later" }).click();
  const folders = await session.page.evaluate(async () => {
    const result: string[] = [];
    for (const provider of ["claude-local", "codex-local"]) {
      const saved = await window.leaflogue.ai.saveConnection({ provider, label: "Test account (unconnected)", model: "default", ...(provider === "claude-local" ? { claudeConfigDirectory: "~/.leaflogue-test-claude-unused" } : { codexConfigDirectory: "~/.leaflogue-test-codex-unused" }) });
      const connection = saved.summary.connections.find(item => item.id === saved.connectionId)!;
      result.push(connection.claudeConfigDirectory ?? connection.codexConfigDirectory!);
    }
    return result;
  });
  expect(folders).toEqual([join(userInfo().homedir, ".leaflogue-test-claude-unused"), join(userInfo().homedir, ".leaflogue-test-codex-unused")]);
  await session.close();
});

test("runs a user-defined local agent and stores a separate API connection without exposing its key", async () => {
  const script = join(profile.files, "agent.cjs");
  writeFileSync(script, `let input = ''; process.stdin.on('data', chunk => input += chunk); process.stdin.on('end', () => { const request = JSON.parse(input); if (request.version !== 1) process.exit(2); if (request.system.includes('IN_SCOPE')) { process.stdout.write('IN_SCOPE'); return; } if (!request.system.includes('Leaflogue')) process.exit(2); process.stdout.write(request.model + ': ' + request.prompt.slice(-100)); });`);
  const session = await launch(profile);
  await session.page.getByRole("button", { name: "Set up later" }).click();
  const result = await session.page.evaluate(async ({ command, script }) => {
    const api = await window.leaflogue.ai.saveConnection({ provider: "openai", label: "Test API (unused)", model: "test-model", models: ["test-model"], apiKey: "synthetic-key-not-sent" });
    const saved = await window.leaflogue.ai.saveConnection({ provider: "custom-agent", label: "Test local agent", model: "small", models: ["small", "large"], agentCommand: command, agentArgs: [script] });
    await window.leaflogue.ai.acceptTerms(saved.connectionId);
    await window.leaflogue.ai.save({ enabled: true, selectedConnection: saved.connectionId });
    const response = await window.leaflogue.ai.chat({ requestId: crypto.randomUUID(), choice: { connectionId: saved.connectionId, model: "large" }, question: "Discuss the imagery in Piranesi.", history: [] });
    return { summary: JSON.stringify(api.summary), response };
  }, { command: process.execPath, script });
  expect(result.summary).not.toContain("synthetic-key-not-sent");
  expect(result.response).toMatchObject({ providerId: "custom-agent", model: "large" });
  expect(result.response.explanation).toContain("large:");
  expect(result.response.explanation).toContain("Discuss the imagery in Piranesi.");
  await session.close();
});
