import { NextRequest, NextResponse } from "next/server";
import { rm, writeFile } from "fs/promises";
import path from "path";
import { v4 as uuid } from "uuid";
import { ensureJobDir, writeJobMeta } from "@/lib/jobStore";
import { getDurationSeconds, normalizeRecording } from "@/lib/ffmpeg";
import type { JobMeta } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(req: NextRequest) {
  let dir: string | undefined;
  try {
    let type = req.headers.get("content-type") ?? "";
    let stream = req.body;
    // Keep existing multipart clients working. The recorder streams the blob directly.
    if (type.startsWith("multipart/form-data")) {
      const file = (await req.formData()).get("recording");
      if (!(file instanceof File) || !file.size) {
        return NextResponse.json({ error: "Aufnahme fehlt." }, { status: 400 });
      }
      type = file.type;
      stream = file.stream();
    }
    if (!stream || !/^video\/(webm|mp4)(;|$)/i.test(type)) {
      return NextResponse.json({ error: "Bitte eine MP4- oder WebM-Datei auswählen." }, { status: 415 });
    }

    const id = uuid();
    dir = await ensureJobDir(id);
    const sourceFile = type.toLowerCase().includes("mp4") ? "source.mp4" : "source.webm";
    const sourcePath = path.join(dir, sourceFile);
    await writeFile(sourcePath, stream as unknown as AsyncIterable<Uint8Array>);

    const recordingFile = "recording.mp4";
    const recordingPath = path.join(dir, recordingFile);
    await normalizeRecording(sourcePath, recordingPath);

    const durationSeconds = await getDurationSeconds(recordingPath);
    if (!durationSeconds) {
      throw new Error("Die Aufnahme ist leer oder konnte nicht gelesen werden.");
    }

    const meta: JobMeta = {
      id,
      createdAt: new Date().toISOString(),
      stage: "uploaded",
      recordingFile,
      sourceFile,
      durationSeconds
    };
    await writeJobMeta(meta);

    return NextResponse.json({ job: meta });
  } catch (err) {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
