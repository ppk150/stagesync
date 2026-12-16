class PCM extends AudioWorkletProcessor {
  constructor() {
    super();
    this.port.onmessage = (e) => (this.id = e.data);
  }
  process(inputs) {
    const x = inputs[0]?.[0];
    if (this.id && x) this.port.postMessage({ id: this.id, frame: currentFrame, x });
    return true;
  }
}
registerProcessor("pcm", PCM);
