import { BedrockRuntimeClient } from "@aws-sdk/client-bedrock-runtime";
import { SSMClient } from "@aws-sdk/client-ssm";
import { classify } from "./classify.mjs";
import { withMailbox } from "./connect.mjs";
import { windowBounds } from "./mailbox.mjs";
import { screenEach } from "./run.mjs";
import { screenMailbox } from "./screen.mjs";

const bedrock = new BedrockRuntimeClient({});
const ssm = new SSMClient({});

const log = (entry) => console.log(JSON.stringify(entry));

export async function handler({ scheduled_time }) {
  const bounds = windowBounds(scheduled_time);
  const addresses = JSON.parse(process.env.MAILBOXES);
  const ownAddresses = [...addresses, ...JSON.parse(process.env.OTHER_ADDRESSES)];
  const judge = (parsed) => classify(bedrock, process.env.MODEL_ID, parsed);

  const screen = (address) =>
    withMailbox(ssm, address, (client) =>
      screenMailbox(client, { address, ownAddresses, bounds, judge, log }),
    );
  await screenEach(addresses, screen, log);
}
