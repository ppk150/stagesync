export const uuid = (n) => "5e7a100" + n + "-9b28-4f2e-9e31-3418da006001";
export function packet(seq, op, v, sid) {
  if (!Number.isInteger(v) || v < 0 || v > 65535 || seq > 65535) throw Error("값 또는 순번 오류");
  const p = new DataView(new ArrayBuffer(10));
  p.setUint8(0, 2);
  p.setUint16(1, seq, true);
  p.setUint8(3, op);
  p.setUint16(4, v, true);
  p.setUint32(6, sid, true);
  return p;
}
export function decode(p) {
  if (p.byteLength !== 20 || p.getUint8(0) !== 2) throw Error("V0.2 전용");
  const u = (i) => p.getUint16(i, true),
    b = (i) => p.getUint8(i);
  return {
    event: b(15),
    seq: u(1),
    err: b(3),
    f: b(4),
    v: b(5),
    cap: b(6),
    pos: u(7),
    lo: u(9),
    hi: u(11),
    goal: u(13),
    sid: p.getUint32(16, true),
  };
}
