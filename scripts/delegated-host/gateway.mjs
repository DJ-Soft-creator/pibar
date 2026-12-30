#!/usr/bin/node
// The provisioning login may contact exactly one local service. Never forward
// command arguments, SSH_ORIGINAL_COMMAND, environment or a second message.
import { createConnection } from "node:net";
import { userInfo } from "node:os";

async function run() {
  if (
    process.argv.length !== 2 ||
    process.platform !== "linux" ||
    !process.getuid() ||
    userInfo().username !== "pibar_provision"
  )
    throw Error();
  const chunks = [];
  let size = 0;
  for await (const part of process.stdin) {
    size += part.length;
    if (size > 4096) throw Error();
    chunks.push(part);
  }
  const body = JSON.stringify(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  const socket = createConnection("/run/pibar-provision/control.sock");
  socket.setTimeout(55000, () => socket.destroy(Error()));
  try {
    socket.write(body + "\n");
    let result = "";
    for await (const chunk of socket.setEncoding("utf8")) {
      result += chunk;
      if (result.length > 8192) throw Error();
    }
    const { plan } = JSON.parse(result);
    if (typeof plan !== "string" || !plan.trim()) throw Error();
    process.stdout.write(JSON.stringify({ plan }));
  } finally {
    socket.destroy();
  }
}
run().catch(() => {
  process.exitCode = 1;
});
