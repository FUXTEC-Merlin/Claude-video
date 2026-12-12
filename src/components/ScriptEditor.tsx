"use client";

import { useMemo, useRef, useState } from "react";
import { buildTimeline, estimateSpeechSeconds, type AudioPlacement } from "@/lib/timeline";
import type { ScriptSegment } from "@/lib/types";

interface ScriptEditorProps {
  videoUrl: string;
  segments: ScriptSegment[];
  durationSeconds: number;
  /** Real clip lengths of segments whose current text is already voiced. */
  voicedDurations?: Map<string, number>;
  onChange: (segments: ScriptSegment[]) => void;
}

function FitBadge({ placement }: { placement?: AudioPlacement }) {
  if (!placement) return null;
  if (placement.freezeAfter > 0) {
    return (
      <span
        className="pill bg-amber-500/10 text-amber-300"
        title="Der Text ist länger als die Zeit bis zum nächsten Segment. Das Video wird hier kurz angehalten — Text kürzen, um das zu vermeiden."
      >
        zu lang · ~{placement.freezeAfter.toFixed(1)}s Standbild
      </span>
    );
  }
  if (placement.speed > 1.001) {
    return (
      <span className="pill bg-sky-500/10 text-sky-300" title="Wird leicht schneller gesprochen.">
        knapp · {Math.round((placement.speed - 1) * 100)}% schneller
      </span>
    );
  }
  return <span className="pill bg-emerald-500/10 text-emerald-300">passt</span>;
}

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export default function ScriptEditor({
  videoUrl,
  segments,
  durationSeconds,
  voicedDurations,
  onChange
}: ScriptEditorProps) {
  const video = useRef<HTMLVideoElement>(null);
  const [position, setPosition] = useState(0);
  const [ready, setReady] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);

  function currentStart() {
    const time = video.current?.currentTime ?? 0;
    return Math.min(Math.round(time * 10) / 10, durationSeconds);
  }

  function seek(start: number) {
    if (!video.current) return;
    video.current.pause();
    video.current.currentTime = start;
  }

  const totalWords = useMemo(
    () => segments.reduce((sum, s) => sum + s.text.split(/\s+/).filter(Boolean).length, 0),
    [segments]
  );

  // Same fitting logic as the renderer, fed with real clip lengths where a segment is
  // already voiced and estimated speech lengths otherwise.
  const estimate = useMemo(() => {
    const spoken = segments.filter((s) => s.text.trim());
    const timeline = buildTimeline(
      spoken.map((s) => ({
        id: s.id,
        start: s.start,
        audioDuration: voicedDurations?.get(s.id) ?? estimateSpeechSeconds(s.text)
      })),
      durationSeconds
    );
    // The renderer ignores `end`: each segment may speak until the next one starts.
    const sorted = [...spoken].sort((a, b) => a.start - b.start);
    const slotEndById = new Map(
      sorted.map((s, i) => [s.id, Math.min(sorted[i + 1]?.start ?? durationSeconds, durationSeconds)])
    );
    return {
      byId: new Map(timeline.placements.map((p) => [p.id, p])),
      slotEndById,
      extraSeconds: timeline.outputDuration - durationSeconds
    };
  }, [segments, durationSeconds, voicedDurations]);

  function updateSegment(id: string, patch: Partial<ScriptSegment>) {
    onChange(segments.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  }

  function removeSegment(id: string) {
    onChange(segments.filter((s) => s.id !== id));
  }

  function addSegment() {
    const start = currentStart();
    const newSegment: ScriptSegment = {
      id: `seg-${Date.now()}`,
      start,
      end: Math.min(start + 3, durationSeconds),
      text: ""
    };
    onChange([...segments, newSegment].sort((a, b) => a.start - b.start));
  }

  return (
    <div className="flex flex-col gap-3">
      <video
        ref={video}
        src={videoUrl}
        controls
        playsInline
        muted
        preload="metadata"
        aria-label="Originalaufnahme"
        className="w-full max-h-[38vh] rounded-xl bg-black"
        onLoadedMetadata={() => setReady(true)}
        onTimeUpdate={() => setPosition(currentStart())}
        onError={() => setPreviewFailed(true)}
      />
      {previewFailed && (
        <p className="text-sm text-amber-300">Vorschau nicht verfügbar. Du kannst die Startzeiten manuell eingeben.</p>
      )}
      <div className="flex flex-wrap gap-2 items-center justify-between">
        <p className="text-sm text-white/60">
          {segments.length} Segmente · ca. {totalWords} Wörter
          {estimate.extraSeconds > 0.05 && (
            <span className="text-amber-300">
              {" "}
              · Video wird geschätzt {estimate.extraSeconds.toFixed(1)}s länger
            </span>
          )}
        </p>
        <button className="btn btn-secondary text-xs" onClick={addSegment}>
          + Segment bei {position.toFixed(1)} s
        </button>
      </div>
      <div className="flex flex-col gap-2 max-h-[420px] overflow-y-auto pr-1">
        {segments.map((segment) => (
          <div key={segment.id} className="card p-3 flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs text-white/60">
              <span>Start</span>
              <input
                type="number"
                step="0.1"
                min={0}
                max={durationSeconds}
                aria-label="Start in Sekunden"
                className="input !w-20 !py-1"
                value={segment.start}
                onChange={(e) => updateSegment(segment.id, { start: Math.max(0, Math.min(Number(e.target.value), durationSeconds)) })}
              />
              <button
                className="text-violet-300 hover:underline disabled:opacity-40"
                disabled={!ready}
                onClick={() => seek(segment.start)}
              >
                Zum Bild
              </button>
              <button
                className="text-violet-300 hover:underline disabled:opacity-40"
                disabled={!ready}
                onClick={() => updateSegment(segment.id, { start: currentStart() })}
              >
                Videozeit übernehmen
              </button>
              <span className="ml-auto flex flex-wrap items-center gap-2">
                {voicedDurations?.has(segment.id) && (
                  <span
                    className="pill bg-white/5 text-white/50"
                    title="Dieser Text ist bereits vertont und wird nicht neu erzeugt. Die Einschätzung nutzt die echte Länge."
                  >
                    vertont
                  </span>
                )}
                <FitBadge placement={estimate.byId.get(segment.id)} />
                <span title="Die Stimme darf bis zum Start des nächsten Segments sprechen.">
                  {formatTime(segment.start)} – {formatTime(estimate.slotEndById.get(segment.id) ?? segment.end)}
                </span>
              </span>
              <button
                className="text-red-400 hover:text-red-300"
                onClick={() => removeSegment(segment.id)}
                title="Segment löschen"
              >
                ✕
              </button>
            </div>
            <textarea
              className="textarea"
              rows={2}
              value={segment.text}
              onChange={(e) => updateSegment(segment.id, { text: e.target.value })}
            />
          </div>
        ))}
        {segments.length === 0 && (
          <p className="text-sm text-white/40 italic">Noch keine Segmente vorhanden.</p>
        )}
      </div>
    </div>
  );
}
