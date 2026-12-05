import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  ConvexSyncTransport,
  assertCompatibleConvexDeployment,
  checkConvex,
  ensureConvexLibrary,
  prepareConvexLibrary,
} from "@leaflogue/remote";
import { CONVEX_MUTATION_CONTRACT_VERSION, CONVEX_SCHEMA_VERSION } from "@leaflogue/contracts";
import { LocalLibrary } from "@leaflogue/storage";
import { createDesktopSyncService } from "../../apps/desktop/src/main/desktop-sync-service";

const deploymentUrl = process.env.LEAFLOGUE_CONVEX_URL?.trim();
const syncKey = process.env.LEAFLOGUE_CONVEX_SYNC_KEY?.trim();

if (!deploymentUrl || !syncKey) {
  throw new Error("Set LEAFLOGUE_CONVEX_URL and LEAFLOGUE_CONVEX_SYNC_KEY in the ignored local .env before running the live test");
}

it("converges three isolated desktops through the configured Convex deployment", async () => {
  const directory = mkdtempSync(join(tmpdir(), "leaflogue-live-convex-"));
  const libraries: LocalLibrary[] = [];
  const makeDevice = (name: string) => {
    const library = new LocalLibrary(join(directory, `${name}.sqlite`));
    libraries.push(library);
    const service = createDesktopSyncService({
      getLibrary: () => library,
      readConfig: () => ({ provider: "convex", deploymentUrl, syncKey, source: "config" }),
      createPostgresClient: () => { throw new Error("PostgreSQL was selected during a Convex test"); },
      createConvexTransport: async (config, deviceId, runOptions, signal) => {
        const options = { deploymentUrl: config.deploymentUrl, syncKey };
        await assertCompatibleConvexDeployment(config.deploymentUrl, { signal });
        const libraryId = await ensureConvexLibrary(options, signal);
        const migration = await prepareConvexLibrary(options, libraryId, {
          ...(runOptions.confirmDetachNoteId ? { confirmDetachNoteId: runOptions.confirmDetachNoteId } : {}),
        }, signal);
        return { migration, transport: new ConvexSyncTransport({ ...options, session: { libraryId, deviceId } }) };
      },
    });
    return { library, service };
  };
  const sync = async (device: ReturnType<typeof makeDevice>) => {
    for (let pass = 0; pass < 20; pass += 1) {
      const result = await device.service.run();
      if (result.status === "complete") return;
      expect(result).toMatchObject({ status: "incomplete" });
    }
    throw new Error("Live Convex sync did not converge within 20 bounded passes");
  };

  try {
    await assertCompatibleConvexDeployment(deploymentUrl);
    const first = makeDevice("first");
    const second = makeDevice("second");
    expect(first.library.getSyncState().deviceId).not.toBe(second.library.getSyncState().deviceId);

    const title = `Leaflogue live test ${randomUUID()}`;
    const book = first.library.createBook({ title });
    const highlight = first.library.createHighlight({ bookId: book.id, text: "A synthetic passage", noteMarkdown: "A synthetic attached note" });
    await sync(first);
    await sync(second);
    expect(second.library.listBooks()).toEqual(expect.arrayContaining([expect.objectContaining({ id: book.id, title })]));
    expect(second.library.getBookContents(book.id)?.highlights).toEqual([
      expect.objectContaining({ id: highlight.id, text: "A synthetic passage",
        notes: [expect.objectContaining({ markdown: "A synthetic attached note" })] }),
    ]);

    const note = second.library.createNote({ bookId: book.id, markdown: "A synthetic standalone note" });
    await sync(second);
    await sync(first);
    expect(first.library.getBookContents(book.id)?.standaloneNotes).toEqual([
      expect.objectContaining({ id: note.id, markdown: "A synthetic standalone note" }),
    ]);

    first.library.deleteHighlight({ id: highlight.id, bookId: book.id, expectedRevision: highlight.revision });
    await sync(first);
    await sync(second);
    expect(second.library.getBookContents(book.id)?.highlights).toEqual([]);

    const third = makeDevice("third");
    await sync(third);
    expect(third.library.getBookContents(book.id)?.standaloneNotes).toEqual([
      expect.objectContaining({ id: note.id, markdown: "A synthetic standalone note" }),
    ]);
    expect(third.library.getBookContents(book.id)?.highlights).toEqual([]);
    for (const device of [first, second, third]) expect(device.library.listPendingSyncChanges()).toEqual([]);
  } finally {
    for (const library of libraries) library.close();
    rmSync(directory, { recursive: true, force: true });
  }
}, 120_000);

/**
 * Schema 18 / contract 25 against a real deployment: a film with credits, an
 * album with its songs, a show with an episode, a reflection's tags and
 * threads, a medium change and the daily-media setting go from one isolated
 * desktop to another and back. Everything it adds is deleted again, and the
 * daily-media choice is put back as it was.
 */
it("carries every multimedia payload between isolated desktops and cleans up after itself", async () => {
  const directory = mkdtempSync(join(tmpdir(), "leaflogue-live-convex-multimedia-"));
  const libraries: LocalLibrary[] = [];
  const makeDevice = (name: string) => {
    const library = new LocalLibrary(join(directory, `${name}.sqlite`));
    libraries.push(library);
    const service = createDesktopSyncService({
      getLibrary: () => library,
      readConfig: () => ({ provider: "convex", deploymentUrl, syncKey, source: "config" }),
      createPostgresClient: () => { throw new Error("PostgreSQL was selected during a Convex test"); },
      createConvexTransport: async (config, deviceId, runOptions, signal) => {
        const options = { deploymentUrl: config.deploymentUrl, syncKey };
        await assertCompatibleConvexDeployment(config.deploymentUrl, { signal });
        const libraryId = await ensureConvexLibrary(options, signal);
        const migration = await prepareConvexLibrary(options, libraryId, {}, signal);
        return { migration, transport: new ConvexSyncTransport({ ...options, session: { libraryId, deviceId } }) };
      },
    });
    return { library, service };
  };
  // A fresh device pulls the deployment's whole history first, four states a call.
  const sync = async (device: ReturnType<typeof makeDevice>) => {
    for (let pass = 0; pass < 400; pass += 1) {
      const result = await device.service.run();
      if (result.status === "complete") return;
      expect(result).toMatchObject({ status: "incomplete" });
    }
    throw new Error("Live Convex sync did not converge within 400 bounded passes");
  };

  try {
    expect(await checkConvex(deploymentUrl)).toMatchObject({
      reachable: true, initialized: true, schemaVersion: CONVEX_SCHEMA_VERSION, mutationContractVersion: CONVEX_MUTATION_CONTRACT_VERSION,
    });
    const laptop = makeDevice("laptop");
    const phone = makeDevice("phone");
    await sync(laptop);
    const originalDailyMedia = laptop.library.getDailyMedia();
    const tag = `rehearsal-${randomUUID().slice(0, 8)}`;

    const film = laptop.library.createWork({ medium: "film", title: `Rehearsal film ${tag}`, authors: ["Denis Villeneuve"], releaseYear: 2016,
      details: { durationSeconds: 6_960, credits: [{ role: "Director", name: "Denis Villeneuve" }, { role: "Cast", name: "Amy Adams", character: "Louise Banks" }] } });
    const filmQuote = laptop.library.createHighlight({ bookId: film.id, text: "Rehearsal line", location: { version: 1, kind: "time", at: 754 } });
    laptop.library.pinQuote({ workId: film.id, highlightId: filmQuote.id, expectedRevision: laptop.library.getWork(film.id)!.revision });
    const album = laptop.library.createWork({ medium: "album", title: `Rehearsal album ${tag}`, details: { credits: [{ role: "Artist", name: "Joni Mitchell" }] } });
    const { work: song, link: track } = laptop.library.createContainedWork({ parentId: album.id, work: { medium: "recording", title: `River ${tag}` }, disc: 1, position: 7 });
    const show = laptop.library.createWork({ medium: "show", title: `Rehearsal show ${tag}` });
    const { work: episode, link: episodeLink } = laptop.library.createContainedWork({ parentId: show.id, work: { medium: "episode", title: `Pilot ${tag}` }, season: 1, number: 1 });
    const reflection = laptop.library.createNote({ bookId: film.id, markdown: "A rehearsal reflection." });
    const reflectionTag = laptop.library.createTag({ name: tag });
    const reflectionThread = laptop.library.createThread({ name: tag });
    laptop.library.setNoteMembership({ workId: film.id, noteId: reflection.id, expectedRevision: reflection.revision,
      tagIds: [reflectionTag.id], threadIds: [reflectionThread.id] });
    // A work that changes medium after its first sync, so the change replays.
    const changing = laptop.library.createWork({ medium: "film", title: `Rehearsal medium change ${tag}` });
    const changingQuote = laptop.library.createHighlight({ bookId: changing.id, text: "Timed line", location: { version: 1, kind: "time", at: 30 } });
    laptop.library.setDailyMedia(["film", "album"], originalDailyMedia.revision);
    await sync(laptop);

    const preview = laptop.library.previewWorkMediumChange(changing.id, "book");
    laptop.library.changeWorkMedium({ id: changing.id, medium: "book", expectedRevision: preview.work.revision, confirmationToken: preview.confirmationToken });
    await sync(laptop);
    expect(laptop.library.listPendingSyncChanges()).toEqual([]);

    await sync(phone);
    expect(phone.library.getWork(film.id)).toMatchObject({ medium: "film", releaseYear: 2016, pinnedHighlightId: filmQuote.id,
      details: { durationSeconds: 6_960, credits: [{ role: "Director", name: "Denis Villeneuve" }, { role: "Cast", name: "Amy Adams", character: "Louise Banks" }] } });
    expect(phone.library.getWorkContents(film.id)!.highlights[0]).toMatchObject({ id: filmQuote.id, location: { kind: "time", at: 754 } });
    expect(phone.library.getWork(album.id)).toMatchObject({ details: { credits: [{ role: "Artist", name: "Joni Mitchell" }] } });
    expect(phone.library.listWorkLinks(album.id).items).toEqual([expect.objectContaining({ id: track.id, toWorkId: song.id, disc: 1, position: 7 })]);
    expect(phone.library.listWorkLinks(show.id).items).toEqual([expect.objectContaining({ id: episodeLink.id, toWorkId: episode.id, season: 1, number: 1 })]);
    expect(phone.library.getNoteMembership(film.id, reflection.id)).toMatchObject({ tagIds: [reflectionTag.id], threadIds: [reflectionThread.id] });
    expect(phone.library.getWork(changing.id)).toMatchObject({ medium: "book" });
    expect(phone.library.getWorkContents(changing.id)!.highlights[0]).toMatchObject({ id: changingQuote.id });
    expect(phone.library.getWorkContents(changing.id)!.highlights[0]!.location).toBeUndefined();
    expect(phone.library.getDailyMedia().media).toEqual(["film", "album"]);

    // And back: an edit on the second desktop reaches the first.
    const received = phone.library.getWork(film.id)!;
    phone.library.updateWorkMetadata({ id: film.id, expectedRevision: received.revision, medium: "film", title: received.title, authors: received.authors,
      details: { credits: [{ role: "Director", name: "Denis Villeneuve" }, { role: "Music", name: "Jóhann Jóhannsson" }] } });
    const membership = phone.library.getNoteMembership(film.id, reflection.id)!;
    phone.library.setNoteMembership({ workId: film.id, noteId: reflection.id, expectedRevision: membership.revision, tagIds: [reflectionTag.id], threadIds: [] });
    phone.library.setDailyMedia(["book", "film"], phone.library.getDailyMedia().revision);
    await sync(phone);
    await sync(laptop);
    expect(laptop.library.getWork(film.id)?.details).toEqual({ credits: [{ role: "Director", name: "Denis Villeneuve" }, { role: "Music", name: "Jóhann Jóhannsson" }] });
    expect(laptop.library.getNoteMembership(film.id, reflection.id)).toMatchObject({ tagIds: [reflectionTag.id], threadIds: [] });
    expect(laptop.library.getDailyMedia().media).toEqual(["book", "film"]);

    // Clean up: delete everything this test added and restore the daily-media choice.
    for (const work of [film, album, song, show, episode, changing]) {
      // Deleting an album or a show takes its songs or episodes with it.
      const current = laptop.library.getWork(work.id);
      if (!current) continue;
      const archived = laptop.library.setBookArchived({ id: work.id, archived: true, expectedRevision: current.revision });
      laptop.library.deleteBook({ id: work.id, expectedRevision: archived.revision });
    }
    const liveTag = laptop.library.listTags().find(({ id }) => id === reflectionTag.id)!;
    laptop.library.deleteTag({ id: liveTag.id, expectedRevision: liveTag.revision });
    const liveThread = laptop.library.listThreads().find(({ id }) => id === reflectionThread.id)!;
    laptop.library.deleteThread({ id: liveThread.id, expectedRevision: liveThread.revision });
    laptop.library.setDailyMedia(originalDailyMedia.media, laptop.library.getDailyMedia().revision);
    await sync(laptop);
    await sync(phone);
    expect(phone.library.listWorkLinks(show.id).items).toEqual([]);
    expect(phone.library.getWork(film.id)).toBeUndefined();
    expect(phone.library.getDailyMedia().media).toEqual(originalDailyMedia.media);
    for (const device of [laptop, phone]) expect(device.library.listPendingSyncChanges()).toEqual([]);
  } finally {
    for (const library of libraries) library.close();
    rmSync(directory, { recursive: true, force: true });
  }
}, 1_800_000);

it("refuses the old key after rotation and accepts it again after restoration", async () => {
  if (process.env.CONVEX_DEPLOY_KEY || !process.env.CONVEX_DEPLOYMENT?.startsWith("dev:") ||
      new URL(process.env.CONVEX_URL ?? "https://invalid.example").origin !== new URL(deploymentUrl).origin) {
    throw new Error("Live key rotation requires the matching CLI-selected development deployment without a deploy key");
  }
  const deploymentName = new URL(deploymentUrl).hostname.split(".")[0]!;
  const rotate = (key: string) => {
    const result = spawnSync("npx", ["convex", "env", "set", "--deployment", deploymentName, "LEAFLOGUE_SYNC_KEY"], {
      input: `${key}\n`, encoding: "utf8", timeout: 30_000,
    });
    if (result.status !== 0) throw new Error("Could not update the selected test deployment's sync key");
  };
  const originalKey = syncKey;
  const rotatedKey = randomBytes(32).toString("hex");
  try {
    rotate(rotatedKey);
    await expect(ensureConvexLibrary({ deploymentUrl, syncKey: originalKey }))
      .rejects.toMatchObject({ code: "LEAFLOGUE_SYNC_KEY_INVALID" });
    await expect(ensureConvexLibrary({ deploymentUrl, syncKey: rotatedKey }))
      .resolves.toMatch(/^[0-9a-f-]{36}$/u);
  } finally {
    rotate(originalKey);
  }
  await expect(ensureConvexLibrary({ deploymentUrl, syncKey: originalKey }))
    .resolves.toMatch(/^[0-9a-f-]{36}$/u);
}, 120_000);
