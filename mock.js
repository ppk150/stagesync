export class Mock {
  constructor(v = 0) {
    this.lo = 700;
    this.hi = 2200;
    this.cap = 60;
    this.sid = 1;
    this.seq = 0;
    this.v = v;
    this.pos = 700 + 15 * v;
    this.f = 163;
    this.history = [];
  }
  reset(err = 0, event = 0) {
    this.event = event;
    this.sid++;
    this.seq = this.v = this.pos = 0;
    this.f = this.lo && this.hi ? 2 : 0;
    this.err = err;
    this.until = 0;
  }
  async readValue() {
    if (Date.now() >= this.until) this.f &= ~64;
    const p = new DataView(new ArrayBuffer(20));
    for (const [i, v] of [
      [0, 2],
      [3, this.err],
      [4, this.f],
      [5, this.v],
      [6, this.cap],
      [15, this.event],
    ])
      p.setUint8(i, v);
    for (const [i, v] of [
      [1, this.seq],
      [7, this.pos],
      [9, this.lo],
      [11, this.hi],
      [13, this.pos],
    ])
      p.setUint16(i, v, true);
    p.setUint32(16, this.sid, true);
    return p;
  }
  async writeValueWithResponse(p) {
    if (p.byteLength !== 10 || p.getUint8(0) !== 2) return this.reset(7);
    const op = p.getUint8(3),
      v = p.getUint16(4, true);
    if (op === 9) return this.reset(0, 9);
    if (p.getUint32(6, true) !== this.sid || p.getUint16(1, true) !== this.seq + 1) return;
    this.seq++;
    this.err = this.event = 0;
    if (op === 1 && !(this.f & 1) && v === 1234) {
      this.f |= 1;
      return;
    }
    if (!(this.f & 1)) return this.reset(1);
    if (op === 11 && !v) return;
    if (this.f & 64) return this.reset(2);
    if (op === 2 && !v && (this.f === 3 || this.f === 1)) {
      this.f |= 132;
      this.pos = 1500;
    } else if (op === 3 && this.f & 4 && v >= 500 && v <= 2500 && Math.abs(v - this.pos) <= 50) this.pos = v;
    else if (op === 4 && !v && this.f & 4) {
      this.first = this.pos;
      this.f |= 8;
      return;
    } else if (op === 5 && !v && this.f & 8 && Math.abs(this.first - this.pos) >= 50) {
      this.lo = this.first;
      this.hi = this.pos;
      return this.reset(0, 5);
    } else if (op === 6 && !v && this.f === 3) {
      this.pos = this.lo;
      this.f = 147;
    } else if (op === 7 && !v && this.f & 16) {
      this.f = 163;
      return;
    } else if (op === 8 && this.f & 32 && v <= this.cap) {
      this.v = v;
      this.pos = Math.round(this.lo + ((this.hi - this.lo) * v) / 100);
      this.history.push(v);
    } else if (op === 10 && v >= this.v && v <= 100) {
      this.cap = v;
      return;
    } else return this.reset(3);
    this.f |= 64;
    this.until = Date.now() + 35;
  }
}
