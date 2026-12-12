import { NextRequest, NextResponse } from "next/server";
import { z } from "zod/v4";
import { existsSync } from "fs";
import { writeFile, mkdir } from "fs/promises";
import path from "path";
import { jobDir, readJobMeta, updateJobMeta } from "@/lib/jobStore";
import { synthesizeSpeech } from "@/lib/elevenlabs";
import { getDurationSeconds } from "@/lib/ffmpeg";
import { audioCacheFileName } from "@/lib/voiceCache";
import type { SegmentAudio } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 300;

const unit = z.number().min(0).max(1);
const requestSchema = z.object({
  voiceId: z.string().trim().min(1),
  modelId: z.string().optional(),
  stability: unit.optional(),
  similarityBoost: unit.optional(),
  style: unit.optional(),
  segments: z.array(z.object({
    id: z.string().min(1),
    start: z.number().nonnegative(),
    end: z.number().nonnegative(),
    text: z.string().trim()
  }))
});

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const { id } = params;
  try {
    const parsed = requestSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "Bitte Stimme und Segmente prüfen." }, { status: 400 });
    }
    const body = parsed.data;
    const segments = body.segments.filter((segment) => segment.text);
    if (!segments.length || new Set(segments.map(s => s.id)).size !== segments.length) {
      return NextResponse.json({ error: "Skript ist leer oder enthält doppelte Segment-IDs." }, { status: 400 });
    }
    const current = await readJobMeta(id);
    if (segments.some(s => s.start > (current.durationSeconds ?? Infinity))) {
      return NextResponse.json({ error: "Eine Startzeit liegt hinter dem Videoende." }, { status: 400 });
    }
    await updateJobMeta(id, { stage: "voicing", error: undefined });

    const dir = jobDir(id);
    const audioDir = path.join(dir, "audio");
    await mkdir(audioDir, { recursive: true });

    const segmentAudio: Record<string, SegmentAudio> = Object.create(null);
    // A cached file is keyed by its content and voice settings. Its length stays
    // valid across edits, including timing-only edits and duplicate sentences.
    const durations = new Map(
      Object.values(current.segmentAudio ?? {}).map(clip => [clip.file, clip.duration])
    );
    let generated = 0;

    // Sequential to stay within ElevenLabs rate limits and keep errors attributable.
    for (const segment of segments) {
      const file = audioCacheFileName(body, segment.text);
      const filePath = path.join(audioDir, file);
      if (!existsSync(filePath)) {
        const audioBuffer = await synthesizeSpeech({
          voiceId: body.voiceId,
          text: segment.text,
          modelId: body.modelId,
          stability: body.stability,
          similarityBoost: body.similarityBoost,
          style: body.style
        });
        await writeFile(filePath, audioBuffer);
        durations.delete(file);
        generated += 1;
      }
      const duration = durations.get(file) ?? await getDurationSeconds(filePath);
      durations.set(file, duration);
      segmentAudio[segment.id] = { file, text: segment.text, duration };
    }

    // Keep the (possibly edited) segments the client sent as the source of truth.
    const updated = await updateJobMeta(id, {
      stage: "voiced",
      voiceId: body.voiceId,
      modelId: body.modelId,
      renderedFile: undefined,
      renderedAt: undefined,
      timeline: undefined,
      segmentAudio,
      analysis: current.analysis
        ? { ...current.analysis, segments }
        : {
            topic: "",
            title: "",
            description: "",
            chapters: [],
            durationSeconds: current.durationSeconds ?? 0,
            segments
          }
    });

    return NextResponse.json({ job: updated, generated, reused: segments.length - generated });
  } catch (err) {
    await updateJobMeta(id, { stage: "error", error: (err as Error).message }).catch(() => {});
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
