import { NextRequest, NextResponse } from "next/server";
import { createReadStream } from "fs";
import { stat } from "fs/promises";
import { Readable } from "stream";
import path from "path";
import { jobDir, readJobMeta } from "@/lib/jobStore";

export const runtime = "nodejs";

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const meta = await readJobMeta(params.id);
    const preview = new URL(req.url).searchParams.get("preview");
    const file = preview === "recording" ? meta.recordingFile : meta.renderedFile;
    if (!file) {
      return NextResponse.json({ error: "Video wurde noch nicht gerendert." }, { status: 400 });
    }
    const filePath = path.join(jobDir(params.id), file);
    const { size } = await stat(filePath);
    const safeTitle = (meta.analysis?.title || "claude-video")
      .replace(/[^a-zA-Z0-9-_ ]/g, "")
      .trim()
      .slice(0, 80) || "claude-video";
    const headers = new Headers({
      "Content-Type": "video/mp4",
      "Cache-Control": "no-store",
      "Accept-Ranges": "bytes",
      "Content-Disposition": preview ? "inline" : `attachment; filename="${safeTitle}.mp4"`
    });

    // Browsers seek with single byte ranges. Ignore unsupported multi-range requests.
    const range = /^bytes=(\d*)-(\d*)$/i.exec(req.headers.get("range") ?? "");
    let start = 0;
    let end = size - 1;
    if (range) {
      start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
      if (range[1] && range[2]) end = Math.min(end, Number(range[2]));
      if (start > end) {
        headers.set("Content-Range", `bytes */${size}`);
        return new NextResponse(null, { status: 416, headers });
      }
      headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
    }
    headers.set("Content-Length", String(end - start + 1));
    const stream = createReadStream(filePath, { start, end });
    return new NextResponse(Readable.toWeb(stream) as ReadableStream<Uint8Array>, {
      status: range ? 206 : 200,
      headers
    });
  } catch {
    return NextResponse.json({ error: "Video nicht gefunden." }, { status: 404 });
  }
}
