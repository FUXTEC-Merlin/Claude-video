import ffmpeg from "fluent-ffmpeg";
import ffmpegPath from "ffmpeg-static";
// ffprobe-static ships no type declarations.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const ffprobeStatic = require("ffprobe-static") as { path: string };
import { mkdir, readdir, readFile } from "fs/promises";
import path from "path";
import type { AudioPlacement, Timeline } from "./timeline";

if (ffmpegPath) {
  ffmpeg.setFfmpegPath(ffmpegPath);
}
if (ffprobeStatic?.path) {
  ffmpeg.setFfprobePath(ffprobeStatic.path);
}

export interface FramesResult {
  dir: string;
  files: string[];
  intervalSeconds: number;
  durationSeconds: number;
}

export function getDurationSeconds(filePath: string): Promise<number> {
  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(filePath, (err, data) => {
      if (err) return reject(err);
      resolve(data.format.duration ?? 0);
    });
  });
}

const MAX_FRAME_EDGE = 1920;

/**
 * Samples evenly spaced JPEG frames from a video, capped at maxFrames so a
 * long recording still produces a Claude-vision-friendly prompt size.
 */
export async function extractFrames(
  videoPath: string,
  outDir: string,
  maxFrames = 36
): Promise<FramesResult> {
  await mkdir(outDir, { recursive: true });
  const durationSeconds = await getDurationSeconds(videoPath);
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    throw new Error("Die Videolänge konnte nicht ermittelt werden.");
  }
  const intervalSeconds = Math.max(1, durationSeconds / maxFrames);

  await new Promise<void>((resolve, reject) => {
    ffmpeg(videoPath)
      .outputOptions([
        // Claude rejects images over 2000 px per side when a request has more than 20 images.
        `-vf select='gte(t,selected_n*${intervalSeconds})',scale=w='min(${MAX_FRAME_EDGE},iw)':h='min(${MAX_FRAME_EDGE},ih)':force_original_aspect_ratio=decrease`,
        "-fps_mode vfr",
        `-frames:v ${maxFrames}`,
        "-q:v 3"
      ])
      .output(path.join(outDir, "frame-%04d.jpg"))
      .on("end", () => resolve())
      .on("error", (err) => reject(err))
      .run();
  });

  const files = (await readdir(outDir))
    .filter((f) => /^frame-\d+\.jpg$/.test(f))
    .sort()
    .slice(0, maxFrames);

  return { dir: outDir, files, intervalSeconds, durationSeconds };
}

export async function frameToBase64(filePath: string): Promise<string> {
  const buf = await readFile(filePath);
  return buf.toString("base64");
}

const VIDEO_ENCODE_OPTIONS = ["-c:v libx264", "-preset veryfast", "-crf 20", "-pix_fmt yuv420p"];

/**
 * Re-encodes a browser recording into a constant-frame-rate MP4. MediaRecorder
 * WebM files often lack a duration and have variable timestamps, which breaks
 * frame extraction and precise cutting later on.
 */
export function normalizeRecording(inputPath: string, outPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .outputOptions([
        "-map 0:v:0",
        // The raw upload retains system audio. Only the picture sets the edit duration.
        "-an",
        "-vf fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2",
        ...VIDEO_ENCODE_OPTIONS,
        "-movflags +faststart"
      ])
      .output(outPath)
      .on("end", () => resolve())
      .on("error", (err) => reject(err))
      .run();
  });
}

export interface RenderClip {
  filePath: string;
  placement: AudioPlacement;
}

const OUTPUT_FPS = 30;

/**
 * Normalized recordings have 30 fps. Shift timestamps from each cut onwards
 * and let fps repeat the preceding frame in each gap. One extra frame carries
 * the shifted timestamp even for a freeze at EOF; -t cuts off that sentinel.
 */
export function buildVideoFilter(timeline: Timeline): string | null {
  if (!timeline.freezes.length) return null;
  const frameCount = Math.round(timeline.sourceDuration * OUTPUT_FPS);
  const shifts = timeline.freezes.map(({ at, duration }) => {
    const cut = Math.min(frameCount, Math.max(1, Math.ceil(at * OUTPUT_FPS - 1e-6)));
    return `gte(N,${cut})*${duration.toFixed(6)}`;
  });
  return `[0:v]tpad=stop=1:stop_mode=clone,setpts='PTS-STARTPTS+(${shifts.join("+")})/TB',fps=${OUTPUT_FPS}[vout]`;
}

export function buildAudioFilter(clips: RenderClip[], firstAudioInput: number): string | null {
  if (clips.length === 0) return null;
  const filters = clips.map(({ placement }, i) => {
    const delayMs = Math.max(0, Math.round(placement.outputStart * 1000));
    const tempo = Math.abs(placement.speed - 1) > 0.001 ? `atempo=${placement.speed.toFixed(4)},` : "";
    return `[${firstAudioInput + i}:a]${tempo}adelay=${delayMs}:all=1[a${i}]`;
  });
  const inputs = clips.map((_, i) => `[a${i}]`).join("");
  filters.push(`${inputs}amix=inputs=${clips.length}:duration=longest:normalize=0[aout]`);
  return filters.join(";");
}

/**
 * Renders the final video: the original audio is dropped, the video is frozen
 * where the timeline needs extra time, and each voiceover clip is placed (and
 * sped up if needed) at its output position.
 */
export async function renderFinalVideo(
  videoPath: string,
  clips: RenderClip[],
  timeline: Timeline,
  outPath: string
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const command = ffmpeg(videoPath);
    clips.forEach((clip) => command.input(clip.filePath));

    const videoFilter = buildVideoFilter(timeline);
    const audioFilter = buildAudioFilter(clips, 1);
    const graph = [videoFilter, audioFilter].filter(Boolean).join(";");
    if (graph) command.complexFilter(graph);

    command.outputOptions([
      videoFilter ? "-map [vout]" : "-map 0:v:0",
      ...(audioFilter ? ["-map [aout]", "-c:a aac"] : ["-an"]),
      ...(videoFilter ? VIDEO_ENCODE_OPTIONS : ["-c:v copy"]),
      "-movflags +faststart",
      `-t ${timeline.outputDuration.toFixed(3)}`
    ]);

    command
      .output(outPath)
      .on("end", () => resolve())
      .on("error", (err) => reject(err))
      .run();
  });
}
