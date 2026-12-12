import { randomUUID } from "crypto";
import { rm, writeFile } from "fs/promises";
import path from "path";
import { beforeAll, afterAll, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/jobs/[id]/download/route";
import { jobDir, writeJobMeta } from "@/lib/jobStore";

const id = randomUUID();
beforeAll(async () => {
  await writeJobMeta({
    id, stage: "rendered", createdAt: new Date().toISOString(),
    recordingFile: "recording.mp4", renderedFile: "final.mp4"
  });
  await writeFile(path.join(jobDir(id), "recording.mp4"), "0123456789");
  await writeFile(path.join(jobDir(id), "final.mp4"), "export");
});
afterAll(() => rm(jobDir(id), { recursive: true, force: true }));

it.each([
  ["bytes=2-4", "234", "2-4"],
  ["bytes=7-", "789", "7-9"],
  ["bytes=-2", "89", "8-9"],
  ["bytes=9-20", "9", "9-9"]
])("seeks in the original recording with %s", async (range, expected, span) => {
  const res = await GET(new NextRequest("http://localhost/?preview=recording", {
    headers: { range }
  }), { params: { id } });
  expect(res.status).toBe(206);
  expect(res.headers.get("content-range")).toBe(`bytes ${span}/10`);
  expect(res.headers.get("content-disposition")).toBe("inline");
  expect(await res.text()).toBe(expected);
});

it("rejects ranges beyond the end", async () => {
  const res = await GET(new NextRequest("http://localhost/", {
    headers: { range: "bytes=6-" }
  }), { params: { id } });
  expect(res.status).toBe(416);
  expect(res.headers.get("content-range")).toBe("bytes */6");
});

it("downloads the complete rendered video by default", async () => {
  const res = await GET(new NextRequest("http://localhost/"), { params: { id } });
  expect(res.status).toBe(200);
  expect(res.headers.get("content-disposition")).toContain("attachment");
  expect(await res.text()).toBe("export");
});
