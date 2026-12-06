import { expect, it } from "vitest";
import { AiFailure, markAiFailure, readAiFailure } from "./failure";

it("carries a failure's code across a message and reads it back", () => {
  const sent = markAiFailure(new AiFailure("signed-out", "Claude subscription is signed out."));
  expect(sent.message).toBe("Claude subscription is signed out. [ai:signed-out]");
  expect(readAiFailure(`Error invoking remote method 'ai:chat': Error: ${sent.message}`)).toEqual({ code: "signed-out", detail: "Error invoking remote method 'ai:chat': Error: Claude subscription is signed out." });
  expect(readAiFailure(markAiFailure(new Error("Offline")).message)).toEqual({ code: "failed", detail: "Offline" });
  expect(readAiFailure("No marker at all")).toEqual({ code: "failed", detail: "No marker at all" });
});
