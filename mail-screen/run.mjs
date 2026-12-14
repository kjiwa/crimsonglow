// One failing mailbox must not leave the mailboxes after it unscreened.
export async function screenEach(addresses, screen, log) {
  let failures = 0;
  for (const address of addresses) {
    try {
      failures += await screen(address);
    } catch (error) {
      failures += 1;
      log({ mailbox: address, verdict: "error", reason: error.message });
    }
  }
  if (failures > 0) throw new Error(`${failures} failure(s); the mail stays in INBOX`);
}
