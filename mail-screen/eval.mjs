// Scores models against the mailbox itself, read-only: INBOX is wanted mail and Junk is spam.
// usage: AWS_PROFILE=<admin> node mail-screen/eval.mjs [--spam <inbox uid,...>] [--own <address,...>]
//        <address> <model id>...
import { parseArgs } from "node:util";
import { BedrockRuntimeClient } from "@aws-sdk/client-bedrock-runtime";
import { SSMClient } from "@aws-sdk/client-ssm";
import { simpleParser } from "mailparser";
import { classify } from "./classify.mjs";
import { withMailbox } from "./connect.mjs";
import { correspondents, isKnownSender, specialFolders, summaries } from "./mailbox.mjs";

// Junk that Migadu's own filter scored below this got past it on the way in.
const LEAKED_SCORE = 5;

const region = process.env.AWS_REGION ?? "ca-central-1";
const bedrock = new BedrockRuntimeClient({ region, maxAttempts: 10, retryMode: "adaptive" });
const ssm = new SSMClient({ region });

async function folderMessages(client, path) {
  const listed = await summaries(client, path);
  const lock = await client.getMailboxLock(path, { readOnly: true });
  try {
    const messages = [];
    for (const summary of listed) {
      const { source } = await client.fetchOne(summary.uid, { source: true }, { uid: true });
      messages.push({ ...summary, parsed: await simpleParser(source) });
    }
    return messages;
  } finally {
    lock.release();
  }
}

function score({ parsed }) {
  const line = parsed.headerLines.find(({ key }) => key === "x-spam-score")?.line;
  return Number.parseFloat(line?.split(":")[1] ?? "");
}

async function load(address, { spamUids, ownAddresses }) {
  return withMailbox(ssm, address, async (client) => {
    const { junk, sent } = await specialFolders(client);
    const known = correspondents(await summaries(client, sent), [address, ...ownAddresses]);
    const inbox = await folderMessages(client, "INBOX");
    const filed = await folderMessages(client, junk);
    const wanted = new Set(inbox.map(({ messageId }) => messageId).filter(Boolean));
    const labelled = [
      ...inbox.map((message) => ({ ...message, spam: spamUids.has(message.uid), leaked: spamUids.has(message.uid) })),
      ...filed
        .filter(({ messageId }) => !wanted.has(messageId))
        .map((message) => ({ ...message, spam: true, leaked: score(message) < LEAKED_SCORE })),
    ];
    return { labelled, known };
  });
}

async function predict(model, message, known) {
  if (isKnownSender(message.parsed, known)) return { spam: false, usage: {} };
  return classify(bedrock, model, message.parsed);
}

async function run(model, { labelled, known }) {
  const tally = { scored: [], wrong: [], errors: 0, inputTokens: 0, outputTokens: 0 };
  for (const message of labelled) {
    try {
      const { spam, usage } = await predict(model, message, known);
      tally.inputTokens += usage.inputTokens ?? 0;
      tally.outputTokens += usage.outputTokens ?? 0;
      tally.scored.push(message);
      if (spam !== message.spam) tally.wrong.push(message);
    } catch (error) {
      tally.errors += 1;
      console.error(`${model} uid ${message.uid}: ${error.message.slice(0, 200)}`);
    }
  }
  return tally;
}

// A message the model never answered is left out of every ratio.
function report(model, { scored, wrong, errors, inputTokens, outputTokens }) {
  const ratio = (test) => `${scored.filter(test).length - wrong.filter(test).length} of ${scored.filter(test).length}`;
  console.log(`\n${model}`);
  console.log(`  false positives  ${wrong.filter(({ spam }) => !spam).length} of ${scored.filter(({ spam }) => !spam).length} wanted`);
  console.log(`  leaked caught    ${ratio(({ leaked }) => leaked)}`);
  console.log(`  spam caught      ${ratio(({ spam }) => spam)}`);
  console.log(`  errors           ${errors}`);
  console.log(`  tokens           ${inputTokens} in, ${outputTokens} out`);
  for (const { spam, uid, from, subject } of wrong) {
    console.log(`  ${spam ? "missed" : "false positive"}: ${uid} ${from} | ${subject.slice(0, 60)}`);
  }
}

async function main() {
  const list = { type: "string", default: "" };
  const { values, positionals } = parseArgs({ options: { spam: list, own: list }, allowPositionals: true });
  const [address, ...models] = positionals;
  if (models.length === 0) throw new Error("usage: eval.mjs [--spam <inbox uid,...>] [--own <address,...>] <address> <model id>...");
  const entries = (value) => value.split(",").filter(Boolean);
  const mailbox = await load(address, { spamUids: new Set(entries(values.spam).map(Number)), ownAddresses: entries(values.own) });
  for (const model of models) {
    report(model, await run(model, mailbox));
  }
}

await main();
