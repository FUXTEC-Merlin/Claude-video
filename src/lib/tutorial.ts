import { z } from "zod/v4";
import type { Timeline } from "./timeline";

const nonempty = z.string().trim().min(1);

export const tutorialSchema = z.object({
  recording: nonempty,
  segments: z.array(z.object({
    start: z.number().finite().nonnegative(),
    text: nonempty,
    audio: nonempty.optional()
  }).strict()).min(1)
}).strict().refine(({ segments }) =>
  segments.every((s, i) => i === 0 || s.start > segments[i - 1].start),
  "Die Startzeiten müssen aufsteigend und eindeutig sein."
);

export type Tutorial = z.infer<typeof tutorialSchema>;

function timestamp(seconds: number) {
  const ms = Math.round(seconds * 1000);
  const two = (n: number) => String(Math.floor(n)).padStart(2, "0");
  return `${two(ms / 3600000)}:${two(ms / 60000 % 60)}:${two(ms / 1000 % 60)},${String(ms % 1000).padStart(3, "0")}`;
}

/** Split long narration at word boundaries, preferring punctuation near the middle. */
function phrases(text: string): string[] {
  if (text.length <= 78) return [text];
  const gaps = [...text.matchAll(/ /g)].map(match => match.index!);
  if (!gaps.length) return [text];
  const score = (i: number) => Math.abs(i - text.length / 2) - (/[.!?,;]/.test(text[i - 1]) ? 12 : 0);
  const cut = gaps.reduce((a, b) => score(a) < score(b) ? a : b);
  return [...phrases(text.slice(0, cut)), ...phrases(text.slice(cut + 1))];
}

/** Timing follows fitted speech. Within one clip, estimate cue lengths by character count. */
export function subtitles(segments: Tutorial["segments"], timeline: Timeline) {
  const cues: string[] = [];
  timeline.placements.forEach((p, i) => {
    const end = Math.min(p.outputStart + p.playedDuration,
      timeline.placements[i + 1]?.outputStart ?? timeline.outputDuration);
    const text = segments[i].text.replace(/\s+/g, " ");
    let from = p.outputStart;
    let offset = 0;
    for (const phrase of phrases(text)) {
      offset += phrase.length + 1;
      const to = p.outputStart + (end - p.outputStart) * offset / (text.length + 1);
      cues.push(`${cues.length + 1}\n${timestamp(from)} --> ${timestamp(to)}\n${phrase}\n`);
      from = to;
    }
  });
  return cues.join("\n");
}
