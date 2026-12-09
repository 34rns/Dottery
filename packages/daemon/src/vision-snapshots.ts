import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { exportPng } from "@dottery/core/formats";
import type { ProjectSession } from "./session.js";

const MAX_PIXELS = 1024 * 1024;
const MAX_PNG_BYTES = 2 * 1024 * 1024;
const MAX_RETAINED_BYTES = 8 * 1024 * 1024;
const MAX_ENTRIES = 32;

type Target = { spriteId: string; frameIndex: number };
type Metadata = Readonly<
  Target & {
    snapshotId: string;
    projectId: string;
    revision: number;
    width: number;
    height: number;
  }
>;

export class VisionSnapshots {
  readonly #entries = new Map<string, { metadata: Metadata; png: Buffer }>();
  #bytes = 0;

  capture(session: ProjectSession, { spriteId, frameIndex }: Target): Metadata {
    const { project, projectId, revision } = session;
    const sprite = project.sprites.find((candidate) => candidate.id === spriteId);
    if (!sprite) throw new RangeError("Sprite does not exist");
    if (!sprite.frames[frameIndex]) throw new RangeError("Frame does not exist");
    const { width, height } = sprite;
    if (width * height > MAX_PIXELS)
      throw Object.assign(new RangeError("Vision snapshot exceeds 1,048,576 pixels"), {
        statusCode: 413,
      });

    const output = exportPng(project, spriteId, { frames: [frameIndex] });
    if (output.byteLength > MAX_PNG_BYTES)
      throw Object.assign(new RangeError("Vision snapshot PNG exceeds 2 MiB"), { statusCode: 413 });
    const png = Buffer.from(output);
    let snapshotId = randomUUID();
    while (this.#entries.has(snapshotId)) snapshotId = randomUUID();
    const metadata = Object.freeze({
      snapshotId,
      projectId,
      spriteId,
      frameIndex,
      revision,
      width,
      height,
    });

    for (const [oldest, entry] of this.#entries) {
      if (this.#entries.size < MAX_ENTRIES && this.#bytes + png.byteLength <= MAX_RETAINED_BYTES)
        break;
      this.#entries.delete(oldest);
      this.#bytes -= entry.png.byteLength;
    }
    this.#entries.set(snapshotId, { metadata, png });
    this.#bytes += png.byteLength;
    return metadata;
  }

  retrieve(projectId: string, snapshotId: string): Metadata & { png: string } {
    const entry = this.#entries.get(snapshotId);
    if (!entry || entry.metadata.projectId !== projectId)
      throw Object.assign(new Error("Vision snapshot does not exist or was evicted"), {
        statusCode: 404,
      });
    return { ...entry.metadata, png: entry.png.toString("base64") };
  }

  clear(): void {
    this.#entries.clear();
    this.#bytes = 0;
  }
}
