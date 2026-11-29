import { expectTypeOf, it } from "vitest";
import type { BookId, NewWork, Work, WorkAdapter, WorkId } from "./index";

it("preserves existing identities and discriminates medium-specific fields", () => {
  expectTypeOf<WorkId>().toEqualTypeOf<BookId>();
  expectTypeOf<Work<"film">["isbn13"]>().toEqualTypeOf<undefined>();
  expectTypeOf<Work<"book">["isbn13"]>().toEqualTypeOf<string | undefined>();
  expectTypeOf<Work<"episode">["status"]>().toEqualTypeOf<undefined>();
  expectTypeOf<Work<"recording">["completedOn"]>().toEqualTypeOf<undefined>();
  expectTypeOf<WorkAdapter<"film">["medium"]>().toEqualTypeOf<"film">();
  expectTypeOf<WorkAdapter<"film">["detailFields"][number]["key"]>().toEqualTypeOf<"version" | "durationSeconds">();
  expectTypeOf<WorkAdapter<"film">["childMedium"]>().toEqualTypeOf<undefined>();
  expectTypeOf<WorkAdapter<"show">["childMedium"]>().toEqualTypeOf<"episode" | undefined>();
  expectTypeOf<NewWork<"game">["details"]>().toEqualTypeOf<{ readonly version?: string; readonly platforms?: readonly string[] } | undefined>();
});
