// Downsample the microphone to 16 kHz, keeping fractional positions between
// render blocks. Transfer roughly 200 ms of mono PCM per message.
class LiveDictation extends AudioWorkletProcessor {
  constructor() {
    super();
    this.position = 0;
    this.sum = 0;
    this.count = 0;
    this.finished = false;
    this.resetChunk();
    this.port.onmessage = ({ data }) => {
      if (data !== "finish" || this.finished) return;
      this.finished = true;
      if (this.offset > 0) {
        const tail = this.chunk.buffer.slice(0, this.offset);
        this.port.postMessage(tail, [tail]);
      }
      this.port.postMessage("finished");
    };
  }

  resetChunk() {
    this.chunk = new DataView(new ArrayBuffer(6400));
    this.offset = 0;
  }

  process(inputs) {
    if (this.finished) return false;
    const channel = inputs[0]?.[0];
    if (!channel || sampleRate < 16000) return true;
    for (const sample of channel) {
      this.sum += sample;
      this.count++;
      this.position += 16000;
      if (this.position < sampleRate) continue;
      this.position -= sampleRate;
      const value = Math.max(-1, Math.min(1, this.sum / this.count));
      this.sum = 0;
      this.count = 0;
      this.chunk.setInt16(
        this.offset,
        value * (value < 0 ? 32768 : 32767),
        true,
      );
      this.offset += 2;
      if (this.offset === this.chunk.byteLength) {
        this.port.postMessage(this.chunk.buffer, [this.chunk.buffer]);
        this.resetChunk();
      }
    }
    return true;
  }
}

registerProcessor("live-dictation", LiveDictation);
