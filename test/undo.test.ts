import assert from "node:assert/strict";
import {existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {test} from "node:test";
import {createRewind} from "../src/undo.ts";
import {tempDir} from "./helpers.ts";

test("/undo puts changed, deleted and new files back, keeps ignored ones and can be undone itself", async () => {
  const folder = tempDir("undo-work");
  const rewind = createRewind(tempDir("undo-home"));
  writeFileSync(join(folder, "a.txt"), "one\r\ntwo\r\n");
  writeFileSync(join(folder, "gone.txt"), "keep me");
  writeFileSync(join(folder, ".gitignore"), "build/\n");
  mkdirSync(join(folder, "build"));
  writeFileSync(join(folder, "build", "out.js"), "old build");

  await rewind.take(folder, "  change\nthings  ");
  assert.equal(rewind.snapshots.length, 1);
  assert.equal(rewind.snapshots[0].label, "change things");
  await rewind.take(folder, "same folder again");
  assert.equal(rewind.snapshots.length, 1, "an unchanged folder takes no second snapshot");

  writeFileSync(join(folder, "a.txt"), "changed");
  rmSync(join(folder, "gone.txt"));
  mkdirSync(join(folder, "src"));
  writeFileSync(join(folder, "src", "new.ts"), "new");
  writeFileSync(join(folder, "build", "out.js"), "new build");

  const first = rewind.snapshots[0];
  const changes = await rewind.changes(folder, first);
  assert.deepEqual(changes.map((c) => `${c.status} ${c.path}`).sort(), ["A src/new.ts", "D gone.txt", "M a.txt"]);

  await rewind.take(folder, "before undo");
  await rewind.restore(folder, first, changes);
  assert.equal(readFileSync(join(folder, "a.txt"), "utf8"), "one\r\ntwo\r\n", "bytes come back exactly, line endings included");
  assert.equal(readFileSync(join(folder, "gone.txt"), "utf8"), "keep me");
  assert.ok(!existsSync(join(folder, "src", "new.ts")));
  assert.equal(readFileSync(join(folder, "build", "out.js"), "utf8"), "new build", "ignored files are not touched");

  const redo = rewind.snapshots.at(-1)!;
  await rewind.restore(folder, redo, await rewind.changes(folder, redo));
  assert.equal(readFileSync(join(folder, "a.txt"), "utf8"), "changed");
  assert.ok(existsSync(join(folder, "src", "new.ts")));
  assert.ok(!existsSync(join(folder, "gone.txt")));
});

test("no snapshots of a home folder", async () => {
  const rewind = createRewind(tempDir("undo-home"));
  await rewind.take((await import("node:os")).homedir(), "x");
  assert.equal(rewind.snapshots.length, 0);
  assert.equal(rewind.off, "folder");
});

test("/undo leaves alone files it did not see being made: older ones, folders and anything behind a link out of the folder", async () => {
  const folder = tempDir("undo-work");
  const outside = tempDir("undo-outside");
  const rewind = createRewind(tempDir("undo-home"));
  writeFileSync(join(folder, ".gitignore"), "secret.txt\nlink/\n");
  writeFileSync(join(folder, "secret.txt"), "was here long before");
  const old = new Date(Date.now() - 60_000);
  utimesSync(join(folder, "secret.txt"), old, old);
  writeFileSync(join(outside, "theirs.txt"), "not ours");
  symlinkSync(outside, join(folder, "link"), "junction");
  await rewind.take(folder, "start");

  // The .gitignore goes, so the old file and the link's contents now look new.
  rmSync(join(folder, ".gitignore"));
  writeFileSync(join(folder, "made.txt"), "by the agent");
  const first = rewind.snapshots[0];
  const changes = await rewind.changes(folder, first);
  assert.ok(await rewind.take(folder, "before undo"));
  const kept = await rewind.restore(folder, first, changes);
  assert.ok(existsSync(join(folder, ".gitignore")));
  assert.ok(!existsSync(join(folder, "made.txt")));
  assert.equal(readFileSync(join(folder, "secret.txt"), "utf8"), "was here long before");
  assert.equal(readFileSync(join(outside, "theirs.txt"), "utf8"), "not ours");
  assert.ok(kept.includes("secret.txt"), kept.join());
});

test("a lock left by a killed git does not stop snapshots for good", async () => {
  const folder = tempDir("undo-work");
  const home = tempDir("undo-home");
  const rewind = createRewind(home);
  writeFileSync(join(folder, "a.txt"), "one");
  assert.ok(await rewind.take(folder, "first"));
  const repo = readdirSync(home).map((name) => join(home, name)).find((dir) => existsSync(join(dir, "HEAD")))!;
  writeFileSync(join(repo, "index.lock"), "");
  const old = new Date(Date.now() - 5 * 60_000);
  utimesSync(join(repo, "index.lock"), old, old);
  writeFileSync(join(folder, "a.txt"), "two");
  assert.ok(await rewind.take(folder, "second"));
  assert.equal(rewind.snapshots.length, 2);
  assert.equal(rewind.off, undefined);
});

test("/diff gets the folder's changes since a snapshot as a patch", async () => {
  const folder = tempDir("undo-work");
  const rewind = createRewind(tempDir("undo-home"));
  writeFileSync(join(folder, "a.txt"), "one\ntwo\n");
  await rewind.take(folder, "start");
  writeFileSync(join(folder, "a.txt"), "one\nthree\n");
  writeFileSync(join(folder, "b.txt"), "new\n");
  const patch = await rewind.patch(folder, rewind.snapshots[0]);
  assert.match(patch, /diff --git a\/a\.txt b\/a\.txt[\s\S]*-two\n\+three/);
  assert.match(patch, /diff --git a\/b\.txt b\/b\.txt[\s\S]*\+new/);
});
