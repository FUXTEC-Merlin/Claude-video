import { expect, it } from "vitest";
import { buildTimeline } from "@/lib/timeline";
import { subtitles, tutorialSchema } from "@/lib/tutorial";

it("rejects ambiguous timestamps and missing narration", () => {
  const valid = { start: 2, text: "Los geht's." };
  for (const segments of [[], [valid, valid], [valid, { start: 1, text: "Früher" }], [{ start: 0, text: " " }]]) {
    expect(tutorialSchema.safeParse({ recording: "file.mp4", segments }).success).toBe(false);
  }
});

it("times captions to sped-up speech and shifts later cues after a freeze", () => {
  const segments = [{ start: 0, text: "Eins" }, { start: 2, text: "Zwei" }];
  const timeline = buildTimeline([
    { id: "0", start: 0, audioDuration: 4.6 },
    { id: "1", start: 2, audioDuration: 1.25 }
  ], 6);
  expect(subtitles(segments, timeline)).toBe(
    "1\n00:00:00,000 --> 00:00:04,000\nEins\n\n2\n00:00:04,200 --> 00:00:05,450\nZwei\n"
  );
});

it("breaks long narration into consecutive cues without losing words", () => {
  const text = "Öffne zuerst die Tabelle mit den Umsätzen. Wähle anschließend den gewünschten Zeitraum aus.";
  const timeline = buildTimeline([{ id: "0", start: 1, audioDuration: 6 }], 8);
  const lines = subtitles([{ start: 1, text }], timeline).split("\n");
  expect(lines[2] + " " + lines[6]).toBe(text);
  expect(lines[1].split(" --> ")[1]).toBe(lines[5].split(" --> ")[0]);
  expect(lines[5]).toMatch(/00:00:07,000$/);
});
