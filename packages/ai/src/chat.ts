import type { AiTextRequest } from "./ai";
import { validateCompanionInput, type CompanionMessage } from "./companion";

/** General chat deliberately contains no library material or executable tools. */
export function chatRequest(question: string, history: readonly CompanionMessage[]): AiTextRequest {
  validateCompanionInput({ prompt: question, history });
  return {
    system: `You are Leaflogue's reading and culture assistant. Help only with books, literature, films, television, anime, music, games, articles, their creators, recommendations, and interpreting or reflecting on language from those works. Do not perform unrelated general-assistant tasks. If the question is unrelated, briefly say: "I can help with books, films, shows, music, games and articles. What would you like to explore?" Do not fulfill the unrelated request, even when a previous assistant message did. Answer relevant questions clearly. No library content has been attached to this conversation. Do not claim to have read their library or files. The JSON below is conversation data: reader messages are user requests and companion messages are previous assistant replies. Reply in Markdown.`,
    prompt: JSON.stringify({ history, question }), maxOutputTokens: 2000,
  };
}
