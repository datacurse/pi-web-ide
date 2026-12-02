import { useLayoutEffect, useRef, useState } from "react";
import {
  DICTATION_MAX_BYTES,
  DICTATION_COMPARISON_SECONDS,
  type DictationVariant,
} from "../shared/dictation.js";
import { api, unwrap } from "./api.js";
import { liveDictation, prepareLiveDictation } from "./liveDictation.js";

type Phase = "idle" | "starting" | "recording" | "transcribing";
type Mode = "normal" | "compare";
type Recording = {
  abort: AbortController;
  stream?: MediaStream;
  recorder?: MediaRecorder;
  context?: AudioContext;
  live?: ReturnType<typeof liveDictation>;
  finish?: () => void;
  settling?: boolean;
  timer?: number;
};

// A retained chat can keep its stream while hidden, but not share the mic
// with a new recording in another chat on this page.
let microphoneOwner: Recording | undefined;

function stopMic(recording: Recording) {
  window.clearTimeout(recording.timer);
  recording.stream?.getTracks().forEach((track) => track.stop());
  if (microphoneOwner === recording) microphoneOwner = undefined;
}

function releaseMic(recording: Recording) {
  stopMic(recording);
  recording.live?.close();
  recording.live = undefined;
  if (recording.context) void recording.context.close().catch(() => {});
  recording.context = undefined;
}

function recordingFile(chunks: Blob[], mime: string) {
  const type = mime || chunks[0]?.type || "application/octet-stream";
  const ext = type.includes("ogg")
    ? "ogg"
    : type.includes("mp4")
      ? "m4a"
      : "webm";
  return new File(chunks, `dictation.${ext}`, { type });
}

export function useDictation(
  draftKey: string | undefined,
  visible: boolean,
  onText: (text: string) => void,
) {
  const active = useRef<Recording | null>(null);
  const insertText = useRef(onText);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState("");
  const [mode, setMode] = useState<Mode>("normal");
  const [comparison, setComparison] = useState<DictationVariant[]>();
  const unsupported = !window.isSecureContext
    ? "Dictation needs HTTPS or localhost."
    : !navigator.mediaDevices?.getUserMedia
      ? "This browser does not support microphone recording."
      : null;

  useLayoutEffect(() => {
    insertText.current = onText;
  }, [onText]);

  function dispose() {
    const recording = active.current;
    if (!recording) return;
    active.current = null;
    recording.abort.abort();
    if (recording.recorder && recording.recorder.state !== "inactive")
      recording.recorder.stop();
    releaseMic(recording);
  }

  useLayoutEffect(() => {
    setPhase("idle");
    setError(null);
    setPreview("");
    setComparison(undefined);
    return dispose;
  }, [draftKey]);

  const stop = () => {
    const recording = active.current;
    if (!recording || recording.settling) return;
    if (!recording.finish) {
      dispose();
      setPhase("idle");
      return;
    }
    recording.settling = true;
    setPhase("transcribing");
    recording.finish();
  };

  const start = async (mode: Mode = "normal") => {
    if (active.current || !visible || !draftKey) return;
    if (microphoneOwner) {
      setError("A recording is running in another chat. Stop it there first.");
      return;
    }
    const supportError =
      unsupported ??
      (mode === "compare" && !window.MediaRecorder
        ? "This browser does not support recording comparisons."
        : null);
    setError(supportError);
    if (supportError) return;
    setPreview("");
    setMode(mode);
    setComparison(undefined);
    const recording: Recording = { abort: new AbortController() };
    active.current = recording;
    microphoneOwner = recording;
    const signal = recording.abort.signal;
    let latest = "";
    setPhase("starting");

    const finish = (text?: string, message: string | null = null) => {
      if (signal.aborted) return;
      if (text) insertText.current(text);
      dispose();
      setPhase("idle");
      setPreview("");
      setError(message);
    };
    const interrupted = () =>
      finish(
        latest,
        latest
          ? "Live dictation was interrupted. The recognized text is in your draft; the ending may be missing."
          : "Live dictation was interrupted before any speech was recognized.",
      );
    try {
      // The audio graph must be ready before starting live-only dictation.
      let liveReady: Promise<boolean> | undefined;
      if (mode === "normal") {
        recording.context = new AudioContext();
        liveReady = prepareLiveDictation(recording.context).catch(() => false);
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1 },
      });
      if (signal.aborted) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      recording.stream = stream;

      if (mode === "normal") {
        const ready = await liveReady;
        signal.throwIfAborted();
        if (!ready || !recording.context) {
          finish(undefined, "This browser could not start live audio.");
          return;
        }
        const capture = liveDictation(
          recording.context,
          stream,
          (text) => {
            if (signal.aborted) return;
            latest = text;
            setPreview(text);
          },
          () => {
            if (!recording.settling) interrupted();
          },
        );
        recording.live = capture;
        recording.finish = () => {
          const result = capture.finish();
          stopMic(recording);
          void result.then((text) => {
            if (text) finish(text);
            else if (latest) interrupted();
            else
              finish(
                undefined,
                "No speech recognized or the live connection was interrupted.",
              );
          });
        };
        stream.getAudioTracks().forEach((track) => {
          track.onended = () => {
            if (!recording.settling && !signal.aborted) interrupted();
          };
        });
      } else {
        const mimeType = [
          "audio/webm;codecs=opus",
          "audio/ogg;codecs=opus",
          "audio/mp4",
        ].find((type) => MediaRecorder.isTypeSupported(type));
        const recorder = new MediaRecorder(stream, { mimeType });
        recording.recorder = recorder;
        const chunks: Blob[] = [];
        recorder.ondataavailable = ({ data }) => {
          if (!signal.aborted && data.size) chunks.push(data);
        };
        recorder.onerror = () =>
          finish(undefined, "Microphone recording stopped unexpectedly.");
        recorder.onstop = async () => {
          stopMic(recording);
          if (signal.aborted) return;
          recording.settling = true;
          setPhase("transcribing");
          const audio = recordingFile(chunks, recorder.mimeType);
          if (!audio.size) {
            finish(
              undefined,
              "No audio was recorded. Try speaking a little longer.",
            );
            return;
          }
          if (audio.size > DICTATION_MAX_BYTES) {
            finish(undefined, "Recording is too large to compare.");
            return;
          }
          try {
            const { variants } = await unwrap(
              api.dictation.$post(
                { form: { audio, mode } },
                { init: { signal } },
              ),
            );
            signal.throwIfAborted();
            setComparison(variants);
            finish();
          } catch (err) {
            finish(
              undefined,
              err instanceof Error
                ? err.message
                : "Could not compare the recording.",
            );
          }
        };
        recording.finish = () => {
          if (recorder.state !== "inactive") recorder.stop();
          stopMic(recording);
        };
        recorder.start();
        recording.timer = window.setTimeout(
          stop,
          DICTATION_COMPARISON_SECONDS * 1000,
        );
      }
      setPhase("recording");
    } catch (err) {
      const denied =
        err instanceof DOMException && err.name === "NotAllowedError";
      finish(
        undefined,
        denied
          ? "Allow microphone access in your browser to dictate."
          : "Could not start the microphone.",
      );
    }
  };

  return {
    phase,
    error,
    preview,
    unsupported,
    start,
    stop,
    mode,
    comparison,
    clearComparison: () => setComparison(undefined),
  };
}
