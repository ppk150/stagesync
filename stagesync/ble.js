import { packet, decode, uuid } from "./protocol.js";
export const delay = (t) => new Promise((r) => setTimeout(r, t));
export async function connect(device) {
  const server = await device.gatt.connect();
  try {
    const svc = await server.getPrimaryService(uuid(0));
    await delay(150);
    return await new Link(
      device.id,
      await svc.getCharacteristic(uuid(1)),
      await svc.getCharacteristic(uuid(2)),
      device,
    ).init();
  } catch (e) {
    server.disconnect();
    throw e;
  }
}
export class Link {
  constructor(id, cmd, state, device) {
    Object.assign(this, {
      id,
      cmd,
      state,
      device,
      epoch: 0,
      online: true,
      q: Promise.resolve(),
      selected: true,
    });
  }
  async init() {
    this.s = decode(await this.state.readValue());
    return this;
  }
  send(op, v = 0) {
    if (op === 8 && (!Number.isInteger(v) || v < 0 || v > this.s.cap || !(this.s.f & 32)))
      return Promise.reject(Error("비활성 또는 범위 초과"));
    const generation = this.epoch;
    const check = () => {
      if (!this.online || generation !== this.epoch) throw Error("연결 해제 또는 취소");
    };
    const job = async () => {
      check();
      const { seq, sid } = this.s;
      if (op === 8 && (!(this.s.f & 32) || v > this.s.cap)) throw Error("비활성 또는 상한 초과");
      if (op === 5) this.savedPos = this.s.pos;
      const p = packet(op === 9 ? 0 : seq + 1, op, v, sid);
      const end = Date.now() + 1800;
      await this.cmd.writeValueWithResponse(p);
      while (true) {
        check();
        const s = decode(await this.state.readValue());
        check();
        this.s = s;
        if (s.sid !== sid) {
          if (
            s.event === op &&
            !s.err &&
            !(s.f & 1) &&
            (op === 9 || (op === 5 && s.lo === this.first && s.hi === this.savedPos))
          )
            return s;
          throw Error("세션 종료 " + s.err);
        }
        if (s.seq === seq + 1 && op !== 9) {
          if (s.err) throw Error("ACK " + s.err);
          if (op === 4) this.first = s.pos;
          if (s.f & 64) this.onMoving?.(s);
          if (!(s.f & 64)) return s;
        } else if (Date.now() > end) throw Error("ACK 시간 초과");
        await delay(40);
      }
    };
    const run = async () => {
      let timer;
      try {
        return await Promise.race([
          job(),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(Error("통신 시간 초과")), 4200);
          }),
        ]);
      } catch (e) {
        if (this.epoch === generation) {
          this.epoch++;
          if (op !== 9 && this.online && this.s.f & 1) {
            this.stop()
              .then(() => this.refresh?.())
              .catch(() => {
                this.online = false;
                this.device?.gatt.disconnect();
                this.refresh?.();
              });
          }
        }
        throw e;
      } finally {
        clearTimeout(timer);
      }
    };
    const r = this.q.then(run);
    this.q = r.catch(() => {});
    return r;
  }
  stop() {
    this.epoch++;
    return this.send(9);
  }
}
export const group = (list, n, relative) =>
  Promise.allSettled(list.map((d) => d.send(8, relative ? d.s.v + n : n)));
