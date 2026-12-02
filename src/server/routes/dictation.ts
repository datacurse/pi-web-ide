import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { validator } from "hono/validator";
import {
  DICTATION_MAX_BYTES,
  type DictationVariant,
} from "../../shared/dictation.js";
import type { Env } from "../http.js";

const LOCAL_STT_URL = "http://127.0.0.1:8765";
const TIMEOUT_MS = 120_000;
const LIVE_MAX_BYTES = 32_000;
const liveId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

function comparisonVariants(value: unknown): DictationVariant[] | undefined {
  if (!Array.isArray(value) || !value.length) return undefined;
  const results: DictationVariant[] = [];
  for (const variant of value) {
    if (
      typeof variant?.pauseMs !== "number" ||
      typeof variant.segments !== "number" ||
      typeof variant.elapsedMs !== "number" ||
      typeof variant.text !== "string"
    )
      return undefined;
    const { pauseMs, segments, elapsedMs, text } = variant;
    results.push({ pauseMs, segments, elapsedMs, text });
  }
  return results;
}

export function dictationRoutes() {
  return new Hono<Env>()
    .post(
      "/dictation",
      bodyLimit({
        maxSize: DICTATION_MAX_BYTES + 4096,
        onError: (c) =>
          c.json({ error: "Dictation recording is too large." }, 413),
      }),
      validator("form", (form) => ({
        audio: form.audio instanceof File ? form.audio : undefined,
        mode: form.mode,
      })),
      async (c) => {
        const { audio, mode } = c.req.valid("form");
        if (mode !== "compare")
          return c.json(
            {
              error:
                "Dictation uses live audio. Only comparisons accept a recording.",
            },
            400,
          );
        if (!audio?.size)
          return c.json({ error: "No audio was recorded." }, 400);
        if (audio.size > DICTATION_MAX_BYTES)
          return c.json({ error: "Dictation recording is too large." }, 413);

        const timeout = AbortSignal.timeout(TIMEOUT_MS);
        let response: Response;
        try {
          response = await fetch(`${LOCAL_STT_URL}/compare`, {
            method: "POST",
            headers: { "Content-Type": "application/octet-stream" },
            body: audio,
            redirect: "error",
            signal: AbortSignal.any([c.req.raw.signal, timeout]),
          });
        } catch {
          if (timeout.aborted)
            return c.json({ error: "Local transcription timed out." }, 504);
          return c.json(
            { error: "Local speech-to-text is unavailable (127.0.0.1:8765)." },
            503,
          );
        }

        const result = await response.json().catch(() => null);
        if (response.ok) {
          const variants = comparisonVariants(result?.variants);
          if (variants) return c.json({ variants });
        }
        if (
          [400, 413, 415, 422, 503].some((code) => code === response.status) &&
          typeof result?.error === "string"
        )
          return c.json(
            { error: result.error },
            response.status as 400 | 413 | 415 | 422 | 503,
          );
        return c.json(
          {
            error:
              "Could not compare pause thresholds on the speech-to-text server.",
          },
          502,
        );
      },
    )
    .post(
      "/dictation/live/:id",
      bodyLimit({
        maxSize: LIVE_MAX_BYTES + 4096,
        onError: (c) =>
          c.json({ error: "Live audio chunk is too large." }, 413),
      }),
      validator("form", (form) => ({
        audio: form.audio instanceof File ? form.audio : undefined,
        start: form.start,
      })),
      async (c) => {
        const id = c.req.param("id");
        const { audio, start } = c.req.valid("form");
        if (
          !liveId.test(id) ||
          !audio?.size ||
          audio.size % 2 ||
          audio.size > LIVE_MAX_BYTES
        )
          return c.json({ error: "Invalid live audio chunk." }, 400);
        try {
          const response = await fetch(`${LOCAL_STT_URL}/live/${id}`, {
            method: "POST",
            headers: {
              "Content-Type": "application/octet-stream",
              "X-Dictation-Start": start === "0" ? "0" : "1",
            },
            body: audio,
            redirect: "error",
            signal: AbortSignal.any([
              c.req.raw.signal,
              AbortSignal.timeout(5000),
            ]),
          });
          const result = await response.json();
          if (response.ok && typeof result?.text === "string")
            return c.json({ text: result.text });
        } catch {
          // The browser can keep the text already published by the live stream.
        }
        return c.json({ error: "Live transcription unavailable." }, 503);
      },
    )
    .post("/dictation/live/:id/finish", async (c) => {
      const id = c.req.param("id");
      if (!liveId.test(id))
        return c.json({ error: "Invalid live stream." }, 400);
      try {
        const response = await fetch(`${LOCAL_STT_URL}/live/${id}/finish`, {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.any([
            c.req.raw.signal,
            AbortSignal.timeout(5000),
          ]),
        });
        const result = await response.json();
        if (response.ok && typeof result?.text === "string")
          return c.json({ text: result.text });
      } catch {
        // The browser keeps the text already published by the live stream.
      }
      return c.json({ error: "Could not finish live transcription." }, 503);
    })
    .delete("/dictation/live/:id", async (c) => {
      const id = c.req.param("id");
      if (!liveId.test(id))
        return c.json({ error: "Invalid live stream." }, 400);
      await fetch(`${LOCAL_STT_URL}/live/${id}`, {
        method: "DELETE",
        redirect: "error",
        signal: AbortSignal.timeout(3000),
      })
        .then((response) => response.body?.cancel())
        .catch(() => {});
      return c.json({ ok: true });
    });
}
