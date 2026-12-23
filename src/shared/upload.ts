// Upload of a file in pieces (desktop and webapp): each piece travels base64-encoded through `upload_file`, the host
// appends it to a temp file and renames that after the last one. So big files never sit in memory as a whole.
import { api } from "./api";
import { toBase64 } from "./attach";

/** Bytes per piece; a file up to this size goes in one call */
export const UPLOAD_CHUNK = 8_000_000;

/** Where a piece belongs; `id` names the temp file of this upload, `abort` deletes it */
export interface UploadChunk {
  id: string;
  offset: number;
  total: number;
  abort?: boolean;
}

export type SendPiece = (data: string, chunk?: UploadChunk) => Promise<boolean>;

/**
 * Send `file` piece by piece; false = the file exists on the host and was kept. `progress` gets 0–1 after each piece.
 * When a piece fails, the temp file on the host is removed (as far as the host still answers).
 */
export async function sendInPieces(
  file: Blob,
  send: SendPiece,
  progress: (part: number) => void = () => {},
  size = UPLOAD_CHUNK,
): Promise<boolean> {
  if (file.size <= size) return send(toBase64(await file.arrayBuffer()));
  // not randomUUID: browsers only offer it over HTTPS
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  const total = file.size;
  try {
    for (let offset = 0; offset < total; offset += size) {
      const end = Math.min(offset + size, total);
      const data = toBase64(await file.slice(offset, end).arrayBuffer());
      if (!(await send(data, { id, offset, total }))) return false;
      progress(end / total);
    }
    return true;
  } catch (e) {
    await send("", { id, offset: 0, total, abort: true }).catch(() => {});
    throw e;
  }
}

/** Upload a file of any type to `path` on the host; false = it exists and was kept (ask, then call with overwrite) */
export function uploadToHost(
  hostId: string,
  path: string,
  file: Blob,
  overwrite: boolean,
  progress?: (part: number) => void,
): Promise<boolean> {
  return sendInPieces(file, (data, chunk) => api.uploadFile(hostId, path, data, overwrite, chunk), progress);
}
