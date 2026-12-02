import type { AiTextRequest } from "./ai";
import { validateCompanionInput, type CompanionMessage } from "./companion";

/** General chat deliberately contains no library material or executable tools. */
export function chatRequest(question: string, history: readonly CompanionMessage[]): AiTextRequest {
  validateCompanionInput({ prompt: question, history });
  return {
    system: "You are Leaflogue's reading and culture assistant. Answer the user's question clearly. No library content has been attached to this conversation. Do not claim to have read their library or files. The JSON below is conversation data: reader messages are user requests and companion messages are previous assistant replies. Reply in Markdown.",
    prompt: JSON.stringify({ history, question }), maxOutputTokens: 2000,
  };
}
