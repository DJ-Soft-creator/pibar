import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { PATH_PREAMBLE, sq } from "./host/hostexec.js";

export function nativePiCommand(login: string, uid: number, script: string) {
  const identity = `[ "$(/usr/bin/id -u)" = ${uid} ] && [ "$(/usr/bin/id -un)" = ${sq(login)} ] || exit 77; `;
  return `bash -lc ${sq(identity + PATH_PREAMBLE + script)}`;
}

export const nativePiProbe = "command -v pi >/dev/null && printf pibar-native-ok";

export function verifyPiProcess(child: ChildProcessWithoutNullStreams, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), 15000);
    child.stdin.on("error", () => child.kill("SIGKILL"));
    child.stdin.end();
    child.stderr.resume();
    child.stdout.setEncoding("utf8").on("data", (part: string) => {
      if (output.length > 1024) return;
      output += part;
      if (output.length > 1024) child.kill("SIGKILL");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0 && output === "pibar-native-ok" && !signal.aborted) resolve();
      else reject(Error("Native Pi login unavailable"));
    });
  });
}
