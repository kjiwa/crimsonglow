import { GetParameterCommand } from "@aws-sdk/client-ssm";
import { ImapFlow } from "imapflow";

const HOST = "imap.migadu.com";

async function password(ssm, address) {
  const { Parameter } = await ssm.send(
    new GetParameterCommand({
      Name: `/mail/${address.replace("@", "_at_")}/password`,
      WithDecryption: true,
    }),
  );
  return Parameter.Value;
}

export async function withMailbox(ssm, address, work) {
  const client = new ImapFlow({
    host: HOST,
    port: 993,
    secure: true,
    auth: { user: address, pass: await password(ssm, address) },
    logger: false,
  });
  // A dropped socket also rejects the pending command; without a listener it would crash instead.
  client.on("error", () => {});
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.logout().catch(() => client.close());
  }
}
