import { execFileSync } from "child_process";
import { readFile, rm } from "fs/promises";
import path from "path";
import ffmpegPath from "ffmpeg-static";
import { NextRequest } from "next/server";
import { it, expect } from "vitest";
import { POST } from "@/app/api/jobs/route";
import { jobDir } from "@/lib/jobStore";

it.each(["raw", "multipart"])("normalizes %s video uploads and preserves the original", async mode => {
  const bytes = execFileSync(ffmpegPath as string, [
    "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=96x64:duration=1",
    "-c:v", "libvpx", "-f", "webm", "-"
  ]);
  const blob = new Blob([new Uint8Array(bytes)], { type: "video/webm;codecs=vp8" });
  const form = new FormData();
  form.append("recording", blob, "recording.webm");
  const res = await POST(new NextRequest("http://localhost/api/jobs", {
    method: "POST", body: mode === "raw" ? blob : form
  }));
  const { job, error } = await res.json();
  expect(res.status, error).toBe(200);
  const dir = jobDir(job.id);
  try {
    expect(job.durationSeconds).toBeCloseTo(1, 1);
    expect(await readFile(path.join(dir, job.sourceFile))).toEqual(bytes);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
