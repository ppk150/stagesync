import { validate } from "./audio.js";
import { delay } from "./ble.js";
export async function match({
  d,
  target,
  noise,
  mic,
  signal,
  cap,
  rise,
  auto,
  approve,
  log,
  progress = () => {},
  wait = delay,
  clock = Date.now,
}) {
  if (auto && !mic.auto) throw Error("AGC 등 미확인");
  const limit = Math.min(d.s.cap, cap, d.s.v + Math.min(20, rise)),
    end = clock() + 90000;
  if (!Number.isInteger(limit) || limit < d.s.v || !Number.isFinite(target) || !Number.isFinite(noise))
    throw Error("상한 또는 기준 오류");
  let hits = 0,
    bad = 0,
    last,
    dir = 0,
    turns = 0,
    n = 0;
  function guard() {
    signal.throwIfAborted();
    mic.check();
    if (clock() >= end || !d.online || !(d.s.f & 32)) throw Error("시간 초과 또는 비활성");
  }
  while (true) {
    guard();
    progress(
      hits
        ? "목표 범위에 들어왔습니다. 5초 더 확인합니다."
        : (n ? "다시 측정 중" : "첫 측정 중") + " · 5초간 계속 연주하세요.",
    );
    const m = await mic.read(5);
    guard();
    const e = target - validate(m, noise),
      a = Math.abs(e);
    log(d.id + " #" + n + " 명령 " + d.s.v / 10 + " · " + m.db.toFixed(2) + " dBFS · 오차 " + e.toFixed(2));
    if (a <= 1.5) {
      if (++hits === 2) return "음량 기준 만족";
      continue;
    }
    hits = 0;
    if (last !== undefined && a >= last - 0.05) {
      if (++bad >= 2) throw Error("반대 응답 또는 개선 없음");
    } else bad = 0;
    last = a;
    if (dir && dir !== Math.sign(e) && ++turns >= 2) throw Error("진동");
    dir = Math.sign(e);
    if (n >= 8) return "8회 제한 · 미달";
    const delta = dir * (a < 3 ? 1 : Math.min(3, Math.round(0.8 * a)));
    const v = Math.max(0, Math.min(limit, d.s.v + delta));
    if (v === d.s.v) return "상하한 도달 · 미달";
    log("추천 " + v / 10);
    if (!auto && !(await approve(v))) return "추천 적용 보류";
    guard();
    log(d.id + " 전송 " + v / 10);
    progress(
      "소리가 " +
        Math.abs(e).toFixed(1) +
        " dB " +
        (e > 0 ? "작습니다. " : "큽니다. ") +
        "볼륨 " +
        (d.s.v / 10).toFixed(1) +
        " → " +
        (v / 10).toFixed(1) +
        " 조절 중",
    );
    await d.send(8, v);
    n++;
    log("ACK · 명령 " + v / 10);
    guard();
    await wait(1000);
  }
}
