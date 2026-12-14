import assert from "node:assert/strict";
import { test } from "node:test";
import { correspondents, inWindow, windowBounds } from "./mailbox.mjs";
import { screenMailbox } from "./screen.mjs";

const NOW = "2026-12-13T12:00:00Z";
const at = (minutesBefore) => new Date(Date.parse(NOW) - minutesBefore * 60_000);

test("the window is [t - 6 min, t - 1 min)", () => {
  const bounds = windowBounds(NOW);
  assert.ok(inWindow(at(6), bounds));
  assert.ok(!inWindow(at(1), bounds));
  assert.ok(!inWindow(at(60 * 24), bounds));
  assert.throws(() => windowBounds("<aws.scheduler.scheduled-time>"));
});

test("correspondents are the To and Cc of sent mail plus the mailboxes", () => {
  const known = correspondents([{ to: [{ address: "To@x.test" }], cc: [{ address: "cc@x.test" }] }], ["me@x.test"]);
  assert.deepEqual([...known].sort(), ["cc@x.test", "me@x.test", "to@x.test"]);
});

const mail = (from, extra = "") => `${extra}From: ${from}\r\nSubject: hi\r\n\r\nbody`;

function fakeClient(inbox) {
  const moved = [];
  const folders = { Sent: [{ to: [{ address: "friend@x.test" }] }] };
  let selected;
  return {
    moved,
    get mailbox() {
      return { exists: folders[selected]?.length };
    },
    list: async () => [
      { path: "Junk", specialUse: "\\Junk" },
      { path: "Sent", specialUse: "\\Sent" },
    ],
    getMailboxLock: async (path) => {
      selected = path;
      return { release: () => {} };
    },
    search: async () => inbox.map(({ uid }) => uid),
    fetchAll: async (range) =>
      range === "1:*"
        ? folders[selected].map((envelope) => ({ envelope }))
        : inbox.map(({ uid, internalDate }) => ({ uid, internalDate })),
    fetchOne: async (uid) => ({ source: inbox.find((message) => message.uid === uid).source }),
    messageMove: async (uid, path) => moved.push([uid, path]),
  };
}

const run = async (inbox, judge) => {
  const client = fakeClient(inbox);
  const logged = [];
  const failures = await screenMailbox(client, {
    address: "me@x.test",
    ownAddresses: ["me@x.test"],
    bounds: windowBounds(NOW),
    judge,
    log: (entry) => logged.push(entry),
  });
  return { failures, moved: client.moved, verdicts: logged.map(({ uid, verdict }) => [uid, verdict]) };
};

const spam = async () => ({ spam: true, reason: "r" });

test("moves spam, keeps known senders, and skips mail outside the window", async () => {
  const result = await run(
    [
      { uid: 1, internalDate: at(3), source: mail("stranger@y.test") },
      { uid: 2, internalDate: at(3), source: mail("friend@x.test") },
      { uid: 3, internalDate: at(600), source: mail("stranger@y.test") },
    ],
    spam,
  );
  assert.deepEqual(result.moved, [[1, "Junk"]]);
  assert.deepEqual(result.verdicts, [[1, "spam"], [2, "known"]]);
  assert.equal(result.failures, 0);
});

test("a forged known sender that fails DMARC is still screened", async () => {
  const source = mail("friend@x.test", "Authentication-Results: mx.example; dmarc=fail\r\n");
  const result = await run([{ uid: 1, internalDate: at(3), source }], spam);
  assert.deepEqual(result.verdicts, [[1, "spam"]]);
});

test("a failed classification leaves the message and screens the rest", async () => {
  let calls = 0;
  const judge = async () => {
    calls += 1;
    if (calls === 1) throw new Error("throttled");
    return { spam: true, reason: "r" };
  };
  const result = await run(
    [
      { uid: 1, internalDate: at(3), source: mail("a@y.test") },
      { uid: 2, internalDate: at(3), source: mail("b@y.test") },
    ],
    judge,
  );
  assert.equal(result.failures, 1);
  assert.deepEqual(result.moved, [[2, "Junk"]]);
});

test("a refused search fails the run", async () => {
  const client = { ...fakeClient([]), search: async () => false };
  const screen = screenMailbox(client, {
    address: "me@x.test",
    ownAddresses: [],
    bounds: windowBounds(NOW),
    judge: spam,
    log: () => {},
  });
  await assert.rejects(screen, /search failed/);
});
