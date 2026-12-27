import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createIndexedDb } from "./fake-indexeddb.mjs";
import {
  KEEP_MS,
  cleanShelf,
  createPictureId,
  forgetAllTabs,
  forgetTab,
  getPicture,
  putPicture,
  rememberTab,
} from "../../src/shelf.mjs";

describe("the shelf", () => {
  beforeEach(() => {
    globalThis.indexedDB = createIndexedDb();
  });

  it("deletes a picture when its tab closes", async () => {
    await putPicture({ id: "p1", title: "one" });
    await rememberTab(5, "p1");
    assert.equal((await getPicture("p1")).title, "one");
    assert.equal(await forgetTab(99), false, "another tab");
    assert.equal(await forgetTab(5), true);
    assert.equal(await getPicture("p1"), undefined);
    assert.equal(await forgetTab(5), false);
  });

  it("keeps a picture that a second tab still shows", async () => {
    await putPicture({ id: "p1" });
    await rememberTab(5, "p1");
    await rememberTab(6, "p1");
    assert.equal(await forgetTab(5), false);
    assert.ok(await getPicture("p1"));
    assert.equal(await forgetTab(6), true);
    assert.equal(await getPicture("p1"), undefined);
  });

  const NOW = 1_798_000_000_000;

  it("keeps a picture for a day after the browser started, however old it is", async () => {
    const old = createPictureId(NOW - 5 * KEEP_MS, "a");
    await putPicture({ id: old });
    await rememberTab(1, old);
    await forgetAllTabs();
    assert.equal(await forgetTab(1), false, "tab numbers of the last session mean nothing");
    assert.equal(await cleanShelf([{ tabId: 1, id: "" }], NOW), 0);
    assert.equal(await cleanShelf([{ tabId: 1, id: "" }], NOW + KEEP_MS - 1), 0);
    assert.ok(await getPicture(old));
    assert.equal(await cleanShelf([{ tabId: 1, id: "" }], NOW + KEEP_MS), 1);
    assert.equal(await getPicture(old), undefined);
  });

  it("never deletes a picture whose tab came back", async () => {
    for (const id of ["reported", "found", "shown"]) {
      await putPicture({ id });
    }
    await cleanShelf([], NOW);
    await rememberTab(1, "reported"); // its editor said so
    const tabs = [
      { tabId: 1, id: "" },
      { tabId: 2, id: "found" }, // brought back, but not looked at yet
      { tabId: 3, id: "shown" },
    ];
    await rememberTab(3, "shown");
    assert.equal(await cleanShelf(tabs, NOW + 9 * KEEP_MS), 0);
    assert.equal(await cleanShelf(tabs, NOW + 20 * KEEP_MS), 0);
    assert.equal(await forgetTab(2), true, "known by its new number");
    assert.equal(await getPicture("found"), undefined);
  });

  it("notices tabs that went away while nobody was looking", async () => {
    await putPicture({ id: "p1" });
    await rememberTab(5, "p1");
    assert.equal(await cleanShelf([{ tabId: 5, id: "" }], NOW), 0);
    assert.equal(await cleanShelf([], NOW + 9 * KEEP_MS), 0, "the day starts when it is noticed");
    assert.equal(await cleanShelf([], NOW + 10 * KEEP_MS), 1);
  });

  it("names pictures so that nobody can guess them", () => {
    assert.match(createPictureId(), /^[a-z0-9]+-[0-9a-f-]{36}$/);
    assert.notEqual(createPictureId(1), createPictureId(1));
  });
});
