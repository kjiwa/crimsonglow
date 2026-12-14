import { simpleParser } from "mailparser";
import { correspondents, inWindow, isKnownSender, specialFolders, summaries } from "./mailbox.mjs";

const SOURCE_LIMIT = 1024 * 1024;

async function arrivals(client, bounds) {
  const uids = await client.search({ since: bounds.from }, { uid: true });
  // imapflow answers false, not an error, when the server refuses the search.
  if (!uids) throw new Error("search failed");
  if (uids.length === 0) return [];
  const messages = await client.fetchAll(uids, { internalDate: true }, { uid: true });
  return messages.filter(({ internalDate }) => inWindow(internalDate, bounds)).map(({ uid }) => uid);
}

async function screenMessage(client, uid, { junkPath, known, judge }) {
  const { source } = await client.fetchOne(uid, { source: { maxLength: SOURCE_LIMIT } }, { uid: true });
  const parsed = await simpleParser(source);
  if (isKnownSender(parsed, known)) return { verdict: "known" };
  const { spam, reason } = await judge(parsed);
  if (spam && !(await client.messageMove(uid, junkPath, { uid: true }))) {
    throw new Error("move to junk failed");
  }
  return { verdict: spam ? "spam" : "ham", reason };
}

async function withInbox(client, options, work) {
  const lock = await client.getMailboxLock("INBOX", options);
  try {
    return await work();
  } finally {
    lock.release();
  }
}

// Returns the number of messages left unscreened; they stay in INBOX.
export async function screenMailbox(client, { address, ownAddresses, bounds, judge, log }) {
  const { junk: junkPath, sent } = await specialFolders(client);
  const messages = await withInbox(client, { readOnly: true }, () => arrivals(client, bounds));
  if (messages.length === 0) return 0;

  const context = {
    junkPath,
    judge,
    known: correspondents(await summaries(client, sent), ownAddresses),
  };
  return withInbox(client, {}, async () => {
    let failures = 0;
    for (const uid of messages) {
      try {
        log({ mailbox: address, uid, ...(await screenMessage(client, uid, context)) });
      } catch (error) {
        failures += 1;
        log({ mailbox: address, uid, verdict: "error", reason: error.message });
      }
    }
    return failures;
  });
}
