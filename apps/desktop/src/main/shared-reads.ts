/** A few whole-list answers and the works open in a window or two; the least recently asked for goes first. */
const KEPT = 8;

/**
 * Answers kept until the library changes. Every page asks again for the lists
 * it shares with the last one (all works, what holds what, each work's tags),
 * and opening a book asks for its quotes from several places at once. An
 * answer is only ever sent to a window, never changed.
 */
export class SharedReads {
  #library: object | undefined;
  #version = "";
  readonly #answers = new Map<string, unknown>();

  read<Library extends { changeVersion(): string }, Answer>(library: Library, name: string, ask: (library: Library) => Answer): Answer {
    const version = library.changeVersion();
    if (this.#library !== library || this.#version !== version) {
      this.#library = library;
      this.#version = version;
      this.#answers.clear();
    }
    const answer = this.#answers.has(name) ? this.#answers.get(name) as Answer : ask(library);
    this.#answers.delete(name);
    this.#answers.set(name, answer);
    if (this.#answers.size > KEPT) this.#answers.delete(this.#answers.keys().next().value!);
    return answer;
  }
}
