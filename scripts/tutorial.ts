import { spawn } from "node:child_process";
import { access, copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { getDurationSeconds, normalizeRecording, renderFinalVideo } from "../src/lib/ffmpeg";
import { buildTimeline } from "../src/lib/timeline";
import { subtitles, tutorialSchema } from "../src/lib/tutorial";

async function speak(text: string, model: string, file: string) {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.env.PIPER_PYTHON || "python3",
      ["-m", "piper", "-m", model, "-f", file], { stdio: ["pipe", "ignore", "inherit"] });
    child.on("error", reject);
    child.on("close", code => code === 0 ? resolve() : reject(new Error("Piper konnte den Text nicht vertonen.")));
    child.stdin.on("error", reject);
    child.stdin.end(text.replace(/\s+/g, " ") + "\n");
  });
}

async function main() {
  const [manifest, output] = process.argv.slice(2).filter(arg => arg !== "--");
  if (!manifest || !output?.endsWith(".mp4")) {
    throw new Error("Aufruf: npm run tutorial -- tutorial.json ausgabe.mp4");
  }
  const plan = tutorialSchema.parse(JSON.parse(await readFile(manifest, "utf8")));
  const input = (file: string) => path.resolve(path.dirname(manifest), file);
  const model = process.env.PIPER_MODEL;
  if (plan.segments.some(s => !s.audio) && !model) {
    throw new Error("Bitte PIPER_MODEL setzen oder zu jedem Abschnitt eine Audiodatei angeben.");
  }
  const srt = output.slice(0, -4) + ".srt";
  for (const file of [output, srt]) {
    if (await access(file).then(() => true, () => false)) throw new Error(`Datei existiert bereits: ${file}`);
  }
  const dir = await mkdtemp(path.join(tmpdir(), "tutorial-"));
  try {
    const video = path.join(dir, "recording.mp4");
    await normalizeRecording(input(plan.recording), video);
    const duration = await getDurationSeconds(video);
    if (!Number.isFinite(duration) || plan.segments.some(s => s.start >= duration)) {
      throw new Error("Bitte Videolänge und Startzeiten prüfen.");
    }
    const files: string[] = [];
    const inputs = [];
    for (const [i, segment] of plan.segments.entries()) {
      const file = segment.audio ? input(segment.audio) : path.join(dir, i + ".wav");
      if (!segment.audio) await speak(segment.text, model!, file);
      const audioDuration = await getDurationSeconds(file);
      if (!Number.isFinite(audioDuration) || audioDuration <= 0) throw new Error("Ungültiges Audio: " + file);
      files.push(file);
      inputs.push({ id: String(i), start: segment.start, audioDuration });
    }
    const timeline = buildTimeline(inputs, duration);
    const clips = timeline.placements.map(placement => ({ placement, filePath: files[Number(placement.id)] }));
    const result = path.join(dir, "tutorial.mp4");
    await renderFinalVideo(video, clips, timeline, result);
    await copyFile(result, output, constants.COPYFILE_EXCL);
    await writeFile(srt, subtitles(plan.segments, timeline), { flag: "wx" });
    console.log(`${output} · ${timeline.outputDuration.toFixed(1)} s · ${srt}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
