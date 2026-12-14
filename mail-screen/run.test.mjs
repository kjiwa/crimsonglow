import assert from "node:assert/strict";
import { test } from "node:test";
import { screenEach } from "./run.mjs";

test("a failing mailbox does not stop the rest, and fails the run", async () => {
  const screened = [];
  const logged = [];
  const screen = async (address) => {
    if (address === "a@x.test") throw new Error("no password");
    screened.push(address);
    return 0;
  };
  await assert.rejects(screenEach(["a@x.test", "b@x.test"], screen, (entry) => logged.push(entry)));
  assert.deepEqual(screened, ["b@x.test"]);
  assert.equal(logged[0].reason, "no password");
});

test("a clean run resolves", () => screenEach(["a@x.test"], async () => 0, () => {}));
