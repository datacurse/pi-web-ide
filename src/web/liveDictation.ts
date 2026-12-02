import { api, unwrap } from "./api.js";

async function deadline<T>(task: Promise<T>, ms: number) {
  let timer: number | undefined;
  try {
    return await Promise.race([
      task,
      new Promise<undefined>(
        (resolve) => (timer = window.setTimeout(resolve, ms)),
      ),
    ]);
  } finally {
    window.clearTimeout(timer);
  }
}

/** Load before recording so the start of the audio is not lost from the live path. */
export async function prepareLiveDictation(context: AudioContext) {
  if (context.sampleRate < 16_000) return false;
  return !!(await deadline(
    Promise.all([
      context.resume(),
      context.audioWorklet.addModule(
        new URL("./dictationWorklet.js?no-inline", import.meta.url).href,
      ),
    ]),
    1_500,
  ));
}

/** Stream PCM and flush the final word from that same live model state. */
export function liveDictation(
  context: AudioContext,
  stream: MediaStream,
  onText: (text: string) => void,
  onUnavailable: () => void,
) {
  const id = crypto.randomUUID();
  const endpoint = api.dictation.live[":id"];
  let closed = false;
  let uploaded = false;
  let finalized = false;
  const source = context.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(context, "live-dictation", {
    channelCount: 1,
  });
  const tail = Promise.withResolvers<boolean>();
  let sending: Promise<void> | undefined;
  let queued: ArrayBuffer[] = [];

  const close = () => {
    if (closed) return;
    closed = true;
    queued = [];
    tail.resolve(false);
    source.disconnect();
    node.disconnect();
    node.port.close();
    if (uploaded && !finalized)
      void Promise.resolve(sending).finally(() =>
        endpoint
          .$delete({ param: { id } })
          .then(() => {})
          .catch(() => {}),
      );
  };
  const fail = () => {
    if (closed) return;
    close();
    onUnavailable();
  };

  const flush = () => {
    if (closed || sending || !queued.length) return;
    const audio = new File(queued.splice(0, 5), "live.pcm");
    const start = uploaded ? "0" : "1";
    uploaded = true;
    sending = unwrap(endpoint.$post({ param: { id }, form: { audio, start } }))
      .then(({ text }) => {
        if (!closed) onText(text);
      })
      .catch(fail)
      .finally(() => {
        sending = undefined;
        flush();
      });
  };

  node.port.onmessage = ({ data }: MessageEvent<ArrayBuffer | "finished">) => {
    if (closed) return;
    if (data === "finished") {
      tail.resolve(true);
      return;
    }
    if (queued.length >= 15) {
      fail();
      return;
    }
    queued.push(data);
    flush();
  };
  node.onprocessorerror = fail;
  source.connect(node).connect(context.destination);

  return {
    close,
    async finish() {
      if (closed) return undefined;
      try {
        node.port.postMessage("finish");
        if (!(await deadline(tail.promise, 1_000))) return undefined;
        // The worklet posts its last PCM packet before acknowledging the tail.
        // Wait for that packet and all earlier ones before flushing the model.
        while (sending) await sending;
        if (closed || !uploaded) return undefined;
        const { text } = await unwrap(endpoint.finish.$post({ param: { id } }));
        finalized = true;
        return text.trim() || undefined;
      } catch {
        return undefined;
      } finally {
        close();
      }
    },
  };
}
