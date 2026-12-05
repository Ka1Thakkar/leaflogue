import type { WorkAdapter, WorkMedium } from "@leaflogue/contracts";
import { album } from "./album";
import { book } from "./book";
import { episode } from "./episode";
import { film } from "./film";
import { game } from "./game";
import { recording } from "./recording";
import { show } from "./show";

/**
 * Every medium Leaflogue keeps, one file each. To add a medium: add it to
 * `WORK_MEDIA` in contracts, write its file here implementing `WorkAdapter`,
 * and list it below; the type check fails until every medium has one.
 */
export const WORK_ADAPTERS = Object.freeze({
  book, film, show, episode, album, recording, game,
} satisfies { readonly [M in WorkMedium]: WorkAdapter<M> });
