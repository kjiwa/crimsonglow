const MINUTE = 60_000;

// The schedule runs every 5 minutes; the minute of lag lets a delivery become visible.
export function windowBounds(scheduledTime) {
  const end = Date.parse(scheduledTime);
  if (Number.isNaN(end)) throw new Error(`not a time: ${scheduledTime}`);
  return { from: new Date(end - 6 * MINUTE), to: new Date(end - MINUTE) };
}

export function inWindow(date, { from, to }) {
  return date >= from && date < to;
}

const addressesOf = (list) => (list ?? []).map(({ address }) => address?.toLowerCase()).filter(Boolean);

export function correspondents(envelopes, ownAddresses) {
  const written = envelopes.flatMap(({ to, cc }) => [...addressesOf(to), ...addressesOf(cc)]);
  return new Set([...ownAddresses.map((address) => address.toLowerCase()), ...written]);
}

// A forged From passes unless DMARC says otherwise, so a failed check voids the bypass.
export function isKnownSender(parsed, known) {
  const forged = parsed.headerLines.some(
    ({ key, line }) => key === "authentication-results" && /\bdmarc=fail\b/i.test(line),
  );
  const sender = addressesOf(parsed.from?.value);
  return !forged && sender.length > 0 && sender.every((address) => known.has(address));
}

export async function specialFolders(client) {
  const folders = await client.list();
  const path = (use) => {
    const folder = folders.find(({ specialUse }) => specialUse === use);
    if (!folder) throw new Error(`no ${use} folder`);
    return folder.path;
  };
  return { junk: path("\\Junk"), sent: path("\\Sent") };
}

export async function summaries(client, path) {
  const lock = await client.getMailboxLock(path, { readOnly: true });
  try {
    if (!client.mailbox.exists) return [];
    const messages = await client.fetchAll("1:*", { envelope: true });
    return messages.map(({ uid, envelope }) => ({
      uid,
      messageId: envelope.messageId,
      from: envelope.from?.[0]?.address ?? "",
      subject: envelope.subject ?? "",
      to: envelope.to,
      cc: envelope.cc,
    }));
  } finally {
    lock.release();
  }
}
