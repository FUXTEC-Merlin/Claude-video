"use client";

import { useEffect, useRef, useState } from "react";

interface RecorderProps {
  onRecorded: (blob: Blob) => void;
}

type RecorderState = "idle" | "requesting" | "recording" | "reviewing";

function pickMimeType(): string {
  const candidates = [
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm"
  ];
  for (const type of candidates) {
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }
  return "video/webm";
}

export default function Recorder({ onRecorded }: RecorderProps) {
  const [state, setState] = useState<RecorderState>("idle");
  const [captureSystemAudio, setCaptureSystemAudio] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const reviewRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const blobRef = useRef<Blob | null>(null);

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, []);

  useEffect(() => {
    if (state === "recording" && videoRef.current) {
      videoRef.current.srcObject = streamRef.current;
    }
  }, [state]);

  useEffect(() => {
    if (previewUrl) return () => URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  function review(blob: Blob) {
    if (!blob.size || !/^video\/(mp4|webm)(;|$)/i.test(blob.type)) {
      setError("Bitte eine nicht leere MP4- oder WebM-Datei auswählen.");
      setState("idle");
      return;
    }
    setError(null);
    blobRef.current = blob;
    setPreviewUrl(URL.createObjectURL(blob));
    setState("reviewing");
  }

  async function startRecording() {
    setState("requesting");
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 30 },
        audio: captureSystemAudio
      });
      streamRef.current = stream;

      const mimeType = pickMimeType();
      const recorder = new MediaRecorder(stream, { mimeType });
      chunksRef.current = [];

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: mimeType });
        if (timerRef.current) clearInterval(timerRef.current);
        chunksRef.current = [];
        review(blob);
        stream.getTracks().forEach((t) => t.stop());
      };

      // Stop automatically if the user ends sharing from the browser's own UI.
      stream.getVideoTracks()[0]?.addEventListener("ended", () => {
        if (recorderRef.current && recorderRef.current.state !== "inactive") {
          recorderRef.current.stop();
        }
        if (timerRef.current) clearInterval(timerRef.current);
      });

      recorderRef.current = recorder;
      recorder.start();
      setState("recording");
      setSeconds(0);
      timerRef.current = setInterval(() => setSeconds((s) => s + 1), 1000);
    } catch (err) {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      setState("idle");
      setError(
        (err as Error).message ||
          "Bildschirmfreigabe wurde nicht erteilt oder wird vom Browser nicht unterstützt."
      );
    }
  }

  function stopRecording() {
    if (timerRef.current) clearInterval(timerRef.current);
    recorderRef.current?.stop();
  }

  function retake() {
    setPreviewUrl(null);
    blobRef.current = null;
    setState("idle");
    setSeconds(0);
  }

  function confirm() {
    reviewRef.current?.pause();
    if (blobRef.current) onRecorded(blobRef.current);
  }

  const minutes = Math.floor(seconds / 60)
    .toString()
    .padStart(2, "0");
  const secs = (seconds % 60).toString().padStart(2, "0");

  return (
    <div className="card p-6 flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-semibold">1. Aufnahme auswählen</h2>
        <p className="text-sm text-white/60 mt-1">
          Im fertigen Video ersetzt die KI-Stimme den Originalton.
        </p>
      </div>

      {state === "idle" && (
        <div className="flex flex-col gap-4">
          <label className="flex items-center gap-2 text-sm text-white/80">
            <input
              type="checkbox"
              checked={captureSystemAudio}
              onChange={(e) => setCaptureSystemAudio(e.target.checked)}
              className="h-4 w-4"
            />
            System-/Tab-Ton für die Rohaufnahme speichern
          </label>
          <div className="flex flex-wrap gap-3">
            <button className="btn btn-primary" onClick={startRecording}>
              Bildschirm aufnehmen
            </button>
            <label className="btn btn-secondary cursor-pointer focus-within:ring-2">
              MP4 oder WebM öffnen
              <input
                type="file"
                accept="video/mp4,video/webm"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) review(file);
                  e.target.value = "";
                }}
              />
            </label>
          </div>
          {error && <p className="text-sm text-red-400">{error}</p>}
        </div>
      )}

      {state === "requesting" && <p role="status">Bitte wähle ein Fenster oder einen Tab aus.</p>}

      {state === "recording" && (
        <div className="flex flex-col gap-4">
          <div className="relative overflow-hidden rounded-xl border border-border">
            <video ref={videoRef} autoPlay muted className="w-full bg-black" />
            <div className="absolute top-3 left-3 pill bg-red-500/90 text-white">
              <span className="h-2 w-2 rounded-full bg-white animate-pulse" />
              REC {minutes}:{secs}
            </div>
          </div>
          <button className="btn btn-danger w-fit" onClick={stopRecording}>
            Aufnahme beenden
          </button>
        </div>
      )}

      {state === "reviewing" && previewUrl && (
        <div className="flex flex-col gap-4">
          <video ref={reviewRef} src={previewUrl} controls className="w-full rounded-xl border border-border bg-black" />
          <div className="flex flex-wrap gap-3">
            <button className="btn btn-secondary" onClick={retake}>
              Andere Aufnahme
            </button>
            <a className="btn btn-secondary" href={previewUrl}
              download={blobRef.current?.type.includes("mp4") ? "aufnahme.mp4" : "aufnahme.webm"}>
              Original sichern
            </a>
            <button className="btn btn-primary" onClick={confirm}>
              Weiter zur KI-Analyse
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
