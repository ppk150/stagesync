export function meter(rate, seconds) {
  let sum = 0,
    sq = 0,
    count = 0,
    clip = 0,
    total = 0,
    blocks = [];
  return (samples) => {
    for (const x of samples) {
      sum += x;
      sq += x * x;
      count++;
      total++;
      clip += Math.abs(x) >= 0.98;
      if (count === Math.round(rate / 2)) {
        blocks.push(Math.max(0, sq / count - (sum / count) ** 2));
        sum = sq = count = 0;
        if (total >= seconds * rate) {
          const db = (p) => 10 * Math.log10(Math.max(1e-12, p));
          return {
            db: db(blocks.reduce((a, b) => a + b) / blocks.length),
            spread: db(Math.max(...blocks)) - db(Math.min(...blocks)),
            clip: clip / total,
          };
        }
      }
    }
  };
}
export function validate(m, noise) {
  if (!m || !Number.isFinite(m.db) || m.clip >= 0.001 || m.db >= -6) throw Error("과입력 또는 클립");
  if (noise !== undefined && (m.db < -80 || m.db - noise < 10 || m.spread > 6))
    throw Error("무음 / 잡음 / 불안정");
  return m.db;
}
export const clean = (s) =>
  ["autoGainControl", "noiseSuppression", "echoCancellation"].every((k) => s[k] === false);
export async function microphone(signal, stop, preview = false) {
  const ctx = new AudioContext();
  let stream, node, rejectPending;
  const close = () => {
    rejectPending?.(Error("취소"));
    stream?.getTracks().forEach((t) => t.stop());
    node?.disconnect();
    if (ctx.state !== "closed") ctx.close();
  };
  signal.addEventListener("abort", close, { once: true });
  try {
    await ctx.resume();
    const support = navigator.mediaDevices.getSupportedConstraints();
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { autoGainControl: false, noiseSuppression: false, echoCancellation: false, channelCount: 1 },
      video: false,
    });
    signal.throwIfAborted();
    const track = stream.getAudioTracks()[0],
      settings = track.getSettings(),
      signature = JSON.stringify(settings);
    track.onended = track.onmute = stop;
    const input = ctx.createMediaStreamSource(stream),
      analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    input.connect(analyser);
    if (preview) return { close, analyser };
    await ctx.audioWorklet.addModule("./pcm.js");
    signal.throwIfAborted();
    node = new AudioWorkletNode(ctx, "pcm", { numberOfOutputs: 0 });
    input.connect(node);
    const check = () => {
      signal.throwIfAborted();
      if (
        track.muted ||
        track.readyState !== "live" ||
        ctx.state !== "running" ||
        JSON.stringify(track.getSettings()) !== signature
      )
        throw Error("마이크 경로 또는 설정 변경");
    };
    let id = 0;
    return {
      close,
      analyser,
      check,
      auto:
        clean(settings) &&
        ["autoGainControl", "noiseSuppression", "echoCancellation"].every((k) => support[k]),
      read: (seconds) =>
        new Promise((resolve, reject) => {
          check();
          const feed = meter(ctx.sampleRate, seconds);
          let next;
          const timer = setTimeout(() => fail(Error("PCM 지연")), seconds * 1000 + 2000);
          function finish() {
            clearTimeout(timer);
            node.port.onmessage = null;
            rejectPending = null;
            node.port.postMessage(0);
          }
          function fail(e) {
            finish();
            reject(e);
          }
          rejectPending = fail;
          node.port.onmessage = ({ data }) => {
            if (data.id !== id) return;
            try {
              check();
              if (next !== undefined && next !== data.frame) throw Error("PCM 불연속");
              next = data.frame + data.x.length;
              const m = feed(data.x);
              if (m) {
                finish();
                resolve(m);
              }
            } catch (e) {
              fail(e);
            }
          };
          node.port.postMessage(++id);
        }),
    };
  } catch (e) {
    close();
    throw e;
  }
}
