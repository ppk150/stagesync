import { Link, connect, group, delay } from "./ble.js";
import { uuid } from "./protocol.js";
import { Mock } from "./mock.js";
import { microphone, validate } from "./audio.js";
import { match } from "./soundcheck.js";
const $ = (id) => document.getElementById(id),
  devices = [],
  fmt = (v) => (v / 10).toFixed(1);
let demo = false,
  busy = false,
  session,
  answer,
  stopping = false;
function log(t) {
  $("notice").textContent = t;
  $("log").textContent = (new Date().toLocaleTimeString() + " " + t + "\n" + $("log").textContent).slice(
    0,
    16000,
  );
}
function value(el) {
  const n = el.valueAsNumber * 10;
  if (!Number.isInteger(n) || !el.checkValidity()) throw Error("입력 범위 확인");
  return n;
}
function ask(t, yes = "확인", no = "취소", entry = null) {
  $("yes").textContent = yes;
  $("no").textContent = no;
  const input = $("direct");
  input.hidden = !entry;
  if (entry) {
    input.max = fmt(entry.cap);
    input.value = fmt(entry.v);
  }
  $("ask").hidden = false;
  if (!session) $("ask").scrollIntoView({ block: "center" });
  if (entry) {
    input.focus();
    input.select();
  }
  $("ask").querySelector("strong").textContent = t;
  return new Promise((r) => {
    answer = (x) => {
      if (x && entry && !input.reportValidity()) return;
      input.hidden = true;
      answer = null;
      $("ask").hidden = true;
      r(x);
    };
  });
}
$("direct").onkeydown = (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    answer?.(true);
  }
  if (e.key === "Escape") answer?.(false);
};
$("yes").onclick = () => answer?.(true);
$("no").onclick = () => answer?.(false);
function lock() {
  $("panel").disabled = $("setup").disabled = busy || stopping;
  $("cancel").disabled = !session;
  $("listen").disabled = !!session || stopping;
  $("demo").disabled = devices.length > 0;
  $("add").disabled = busy || stopping || devices.length >= 3;
  $("add").hidden = devices.length >= 3;
  $("demo").hidden = demo || !!devices.length;
  $("groupNav").hidden = devices.filter(active).length < 2;
  $("together").hidden = devices.filter(active).length < 2;
  if (demo) $("mode").textContent = "체험 · 앰프 " + devices.length + "대";
}
async function run(fn) {
  if (busy || stopping) return;
  busy = true;
  lock();
  try {
    await fn();
  } catch (e) {
    log(e.message);
    if (session && !session.signal.aborted) await emergency();
    if (zeroFlow && !(zeroFlow.d.s.f & 1) && zeroFlow.saved && zeroFlow.d.s.err)
      log("PIN 확인 필요 · " + e.message);
  } finally {
    session?.abort();
    if (session) {
      wave();
      $("scope").classList.remove("checking");
    }
    session = null;
    busy = false;
    draw();
  }
}
async function emergency() {
  if (stopping) return;
  stopping = true;
  zeroFlow = null;
  endPreview();
  session?.abort();
  answer?.(false);
  lock();
  await Promise.all(
    devices.map(async (d) => {
      if (!d.online) return log(d.name + " 연결 없음 · STOP 미확인");
      try {
        await d.stop();
        log(d.name + " STOP ACK");
      } catch {
        log(d.name + " STOP 미확인");
        disconnect(d);
      }
    }),
  );
  stopping = false;
  draw();
}
function disconnect(d) {
  if (zeroFlow?.d === d) {
    zeroFlow = null;
    answer?.(false);
  }
  d.online = false;
  d.epoch++;
  d.device?.gatt.disconnect();
  if (d.cmd instanceof Mock) d.cmd.reset();
}
$("stop").onclick = $("cancel").onclick = emergency;
document.addEventListener("visibilitychange", () => {
  if (document.hidden) emergency();
});
window.addEventListener("pagehide", emergency);
setInterval(() => {
  if (!document.hidden && !stopping)
    for (const d of devices)
      if (d.online && d.s.f & 1 && !d.ping) {
        d.ping = true;
        d.send(11)
          .catch((e) => {
            if (!stopping) {
              log(d.name + " " + e.message);
              if (session) emergency();
              if (!busy) draw();
            }
          })
          .finally(() => (d.ping = false));
      }
}, 1000);
function storedName(id) {
  try {
    return localStorage.getItem("name:" + id) || "";
  } catch {
    return "";
  }
}
function saveName(d, name) {
  d.name = name;
  try {
    localStorage.setItem("name:" + d.id, name);
  } catch {
    log("이 브라우저에서는 이름이 이번 사용 중에만 유지됩니다.");
  }
}
function duplicate(name, id) {
  return devices.some(
    (d) => d.id !== id && d.name.normalize().toLowerCase() === name.normalize().toLowerCase(),
  );
}
async function requestName(id, title, initial, action = "등록") {
  const input = $("ampName");
  input.value = initial;
  input.hidden = false;
  input.setCustomValidity("");
  input.oninput = () => input.setCustomValidity("");
  const pending = ask(title, action, "취소");
  input.focus();
  input.select();
  const resolve = answer;
  answer = (ok) => {
    if (ok) {
      const name = input.value.trim();
      input.setCustomValidity(
        !name
          ? "앰프 이름을 입력하세요."
          : duplicate(name, id)
            ? "이미 사용 중인 이름입니다. 다른 이름을 입력하세요."
            : "",
      );
      if (!input.reportValidity()) return;
    }
    input.hidden = true;
    resolve(ok);
  };
  return (await pending) ? input.value.trim() : null;
}
$("ampName").onkeydown = (e) => {
  if (e.isComposing) return;
  if (e.key === "Enter") {
    e.preventDefault();
    answer?.(true);
  }
  if (e.key === "Escape") answer?.(false);
};
function rename(d) {
  return run(async () => {
    const name = await requestName(d.id, "앰프 이름 변경", d.name, "저장");
    if (name) saveName(d, name);
  });
}
function register(d, name) {
  d.refresh = () => {
    if (!busy) draw();
  };
  const i = devices.findIndex((x) => x.id === d.id);
  if (i >= 0) d.selected = devices[i].selected;
  saveName(d, name || devices[i]?.name || storedName(d.id));
  if (i < 0) devices.push(d);
  else devices[i] = d;
  d.device?.addEventListener(
    "gattserverdisconnected",
    () => {
      if (!devices.includes(d) || !d.online) return;
      disconnect(d);
      log(d.name + " 연결 끊김");
      if (session) emergency();
      draw();
    },
    { once: true },
  );
}
async function addVirtual(first = false) {
  const slot = [0, 1, 2].find((i) => !devices.some((d) => d.id === "SIM-" + i));
  if (slot === undefined) return;
  const id = "SIM-" + slot;
  const saved = storedName(id);
  const initial = saved && !duplicate(saved, id) ? saved : "";
  const name = first ? initial || "앰프 1" : await requestName(id, "추가할 앰프 이름", initial);
  if (!name) return;
  const m = new Mock([40, 30, 50][slot]);
  register(await new Link(id, m, m).init(), name);
  log(name + " · 체험 모드");
  window.scrollTo(0, 0);
}
$("add").onclick = () =>
  run(async () => {
    if (devices.length >= 3) return;
    if (demo) return addVirtual();
    if (!navigator.bluetooth) throw Error("Android Chrome HTTPS 필요");
    const dev = await navigator.bluetooth.requestDevice({ filters: [{ services: [uuid(0)] }] });
    const prior = devices.find((d) => d.id === dev.id);
    if (prior?.online) throw Error("이미 연결됨");
    const name = await requestName(
      dev.id,
      (dev.name || "BLE 장치") + " · 앰프 이름",
      prior?.name || storedName(dev.id),
    );
    if (!name) return;
    register(await connect(dev), name);
    log(name + " 연결됨 · PIN 인증 필요");
    requestAnimationFrame(() => $("cards").lastElementChild?.scrollIntoView({ block: "center" }));
  });
$("demo").onclick = () =>
  run(async () => {
    demo = true;
    endPreview();
    $("mode").className = "mock";
    await addVirtual(true);
  });

$("reset").onclick = async () => {
  await emergency();
  devices.forEach(disconnect);
  location.reload();
};
const active = (d) => d.online && d.s.f & 32;
// Bench coordinates are UI tenths, 0..100 => 1450..1550 us. Never issue VOL or save limits.
async function moveBench(d, v) {
  if (!Number.isInteger(v) || v < 0 || v > 100) throw Error("시험 범위 초과");
  const epoch = d.epoch,
    sid = d.s.sid;
  const check = () => {
    if (
      stopping ||
      document.hidden ||
      !d.online ||
      d.epoch !== epoch ||
      d.s.sid !== sid ||
      !(d.s.f & 1) ||
      d.s.f & (16 | 32 | 8)
    )
      throw Error("시험 취소 · 연결 확인");
  };
  check();
  if (!d.bench) {
    if (d.s.f & 4) throw Error("보정 중");
    if (
      !(await ask(
        d.name +
          " · 무부하 시험입니다. 앰프 OFF, 벨트와 노브 분리, 별도 서보 전원과 회전 공간을 확인하세요. 중앙으로 이동한 뒤 " +
          fmt(v) +
          " 위치로 움직입니다.",
        "확인 후 이동",
      ))
    )
      return;
    check();
    await d.send(2);
    check();
    if (!(d.s.f & 4) || d.s.pos !== 1500) throw Error("중앙 명령 미확인");
    d.bench = true;
  }
  const target = 1450 + v;
  for (let step = 0; step < 2; step++) {
    check();
    const pos = d.s.pos;
    if (!(d.s.f & 4) || pos < 1450 || pos > 1550) throw Error("시험 위치 확인 필요");
    if (pos === target) break;
    const next = Math.abs(target - pos) > 50 ? 1500 : target;
    log(d.name + " · 시험 이동 중");
    await d.send(3, next);
    check();
    if (d.s.pos !== next) throw Error("시험 명령 미확인");
  }
  log(d.name + " · 시험 위치 " + fmt(v));
}
function makeChannel(d, send, button, bench = false) {
  const s = bench ? { v: d.bench ? d.s.pos - 1450 : 50, cap: 100 } : d.s,
    strip = document.createElement("div");
  strip.className = "strip";
  strip.style.setProperty("--accent", ["#6ce3ca", "#94c7ff", "#ffc37a"][devices.indexOf(d)]);
  strip.innerHTML =
    '<button class="channelName"></button><button class="edit"><output class="out"></output>직접 입력</button><span>상한 ' +
    fmt(s.cap) +
    '</span><div class="rail"><input class="slider" type="range" min="0" step=".1"></div><div class="steps"></div>';
  const slider = strip.querySelector("input"),
    out = strip.querySelector("output"),
    member = document.createElement("label"),
    sel = document.createElement("input");
  if (bench) {
    strip.classList.add("bench");
    strip.querySelector("span").textContent = "무부하 시험 · 중앙 5.0";
    send = (_, v) => moveBench(d, v);
  }
  sel.type = "checkbox";
  sel.className = "sel";
  member.append(sel, document.createTextNode(d.name));
  if (!bench) $("members").append(member);
  strip.querySelector(".edit").onclick = () =>
    run(async () => {
      if (
        await ask(d.name + (bench ? " 시험 위치 · 0 ~ " : " 볼륨 · 0 ~ ") + fmt(s.cap), "적용", "취소", s)
      ) {
        const n = value($("direct"));
        if (n !== s.v) await send(8, n);
      }
    });
  const heading = strip.querySelector(".channelName");
  heading.textContent = d.name;
  heading.setAttribute("aria-label", d.name + " 이름 변경");
  heading.onclick = () => rename(d);
  slider.max = fmt(s.cap);
  slider.value = fmt(s.v);
  slider.setAttribute("aria-label", d.name + (bench ? " 무부하 시험 위치" : " 볼륨"));
  sel.checked = d.selected;
  sel.onchange = () => (d.selected = sel.checked);
  const display = (v) => {
    out.textContent = fmt(v);
    strip.style.setProperty("--fill", (s.cap ? (v / s.cap) * 100 : 0) + "%");
  };
  display(s.v);
  slider.oninput = () => {
    display(value(slider));
    strip.classList.add("preview");
  };
  slider.onchange = () => run(() => send(8, value(slider)));
  slider.onkeydown = (e) => {
    const delta = { ArrowUp: 1, ArrowRight: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (!delta) return;
    e.preventDefault();
    if (e.repeat || s.v + delta < 0 || s.v + delta > s.cap) return;
    run(async () => {
      await send(8, s.v + delta);
    }).then(() => {
      if (active(d))
        $("mixer")
          .querySelectorAll(".strip:not(.bench) .slider")
          [[...devices.filter(active)].indexOf(d)]?.focus({ preventScroll: true });
    });
  };
  const steps = strip.querySelector(".steps");
  for (const n of [1, -1]) {
    button(steps, n > 0 ? "＋" : "−", () => send(8, s.v + n));
    const btn = steps.lastChild;
    btn.disabled = s.v + n < 0 || s.v + n > s.cap;
    btn.setAttribute("aria-label", d.name + (n > 0 ? " 0.1 올리기" : " 0.1 내리기"));
  }
  d.onMoving = (m) => {
    out.textContent = fmt(bench ? m.goal - 1450 : m.v);
    strip.classList.add("moving");
  };
  if (bench) {
    const reset = document.createElement("div");
    reset.className = "benchTools";
    button(reset, "중앙", () => moveBench(d, 50));
    if (d.bench) button(reset, "시험 종료", () => d.stop());
    strip.append(reset);
  }
  $("mixer").append(strip);
}
let monitor, frameId;
function wave(source) {
  cancelAnimationFrame(frameId);
  const canvas = $("wave"),
    ctx = canvas.getContext("2d"),
    samples = new Float32Array(1024);
  $("source").textContent = source ? "마이크 입력" : demo ? "예시 파형" : "마이크 꺼짐";
  let last = -100;
  function drawWave(t) {
    if (source || demo) frameId = requestAnimationFrame(drawWave);
    if (t - last < 33) return;
    last = t;
    if (source) source.getFloatTimeDomainData(samples);
    else if (demo)
      for (let i = 0; i < samples.length; i++) {
        const x = i * 0.051 - t * 0.004;
        samples[i] =
          0.14 *
          (0.6 + 0.35 * Math.sin(x * 0.22 + t * 0.002)) *
          (Math.sin(x) + 0.46 * Math.sin(x * 2.02) + 0.2 * Math.sin(x * 5));
      }
    let power = 0,
      peak = 0;
    ctx.clearRect(0, 0, 1024, 200);
    ctx.beginPath();
    for (let i = 0; i < samples.length; i++) {
      const v = samples[i];
      peak = Math.max(peak, Math.abs(v));
      power += v * v;
      ctx.lineTo(i, 100 - Math.max(-96, Math.min(96, v * 400)));
    }
    ctx.strokeStyle = peak >= 0.98 ? "#ff8676" : "#65ffd4";
    ctx.lineWidth = 5;
    ctx.stroke();
    $("level").textContent =
      peak >= 0.98 ? "과입력" : power > 1e-9 ? Math.round(10 * Math.log10(power / 1024)) + " dBFS" : "—";
  }
  drawWave(0);
}
function endPreview() {
  monitor?.abort();
  monitor = null;
  $("listen").textContent = "마이크 켜기";
  wave();
}
$("listen").onclick = async () => {
  if (monitor) return endPreview();
  const owner = (monitor = new AbortController());
  $("listen").textContent = "입력 취소";
  try {
    const mic = await microphone(
      owner.signal,
      () => {
        if (owner === monitor) endPreview();
      },
      true,
    );
    if (owner !== monitor) return;
    wave(mic.analyser);
    $("listen").textContent = "마이크 끄기";
  } catch (e) {
    if (owner === monitor) {
      endPreview();
      log("마이크 권한과 보안 연결을 확인하세요. " + e.message);
    }
  }
};
wave();
// Calibration lives on one device at a time. Always derive the next action from its ACK.
let zeroFlow = null;
function openZero(d, fresh) {
  if (!d.online || !(d.s.f & 1) || d.s.f & (4 | 16 | 32 | 64))
    throw Error("먼저 시험 종료 후 다시 인증하세요.");
  endPreview();
  zeroFlow = { d, fresh, saved: false };
  log(d.name + " · " + (fresh ? "처음 보정" : "저장된 영점 확인"));
  window.scrollTo(0, 0);
}
function renderZero() {
  const home = $("zeroHome"),
    box = $("zeroFlow");
  home.replaceChildren();
  box.replaceChildren();
  if (zeroFlow && (!zeroFlow.d.online || (!(zeroFlow.d.s.f & 1) && !zeroFlow.saved))) zeroFlow = null;
  document.body.classList.toggle("zeroing", !!zeroFlow);
  if (!zeroFlow) {
    for (const d of devices) {
      if (!d.online || !(d.s.f & 1) || d.s.f & (4 | 16 | 32 | 64)) continue;
      const open = document.createElement("button");
      open.textContent = d.name + " · " + (d.s.f & 2 ? "영점 확인" : "처음 영점 잡기");
      open.onclick = () => run(() => openZero(d, !(d.s.f & 2)));
      home.append(open);
    }
    return;
  }
  const flow = zeroFlow,
    { d } = flow,
    { f, pos, lo, hi } = d.s;
  const add = (tag, text, cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    box.append(el);
    return el;
  };
  const action = (label, fn, cls = "primary") => {
    const b = add("button", label, cls);
    b.onclick = () =>
      run(async () => {
        if (zeroFlow !== flow || !d.online || document.hidden) return;
        await fn();
        window.scrollTo(0, 0);
      });
    return b;
  };
  async function command(op, v = 0) {
    if (zeroFlow !== flow || stopping || document.hidden || !d.online) throw Error("보정 취소");
    log(d.name + " · 명령 처리 중");
    await d.send(op, v);
    if (zeroFlow !== flow) throw Error("보정 중단");
    log(d.name + " · 명령 완료");
  }
  const stage = (n, title, help) => {
    const count = flow.fresh ? 6 : 2;
    add("div", n + " / " + count + " 단계", "counter");
    const meter = add("progress", "");
    meter.max = count;
    meter.value = n;
    add("h2", title);
    add("p", help);
  };
  add("strong", d.name + " · " + (d.device?.name || d.id));
  if (!(f & 1)) {
    stage(
      4,
      "범위 저장 완료",
      "출력이 꺼졌습니다. 앰프를 끈 채 벨트를 분리하세요. 영점 복귀를 위해 PIN을 다시 입력하세요.",
    );
    add("p", "최소 " + lo + " / 최대 " + hi + " μs · " + (hi < lo ? "역방향" : "정방향"));
    const pin = add("input", "", "zeroPin");
    Object.assign(pin, {
      type: "password",
      inputMode: "numeric",
      maxLength: 4,
      placeholder: "PIN 4자리",
      autocomplete: "off",
    });
    action("다시 인증", async () => {
      if (!/^\d{4}$/.test(pin.value)) throw Error("PIN 4자리 입력 필요");
      await command(1, +pin.value);
      flow.saved = false;
    });
  } else if (f & 16) {
    stage(
      flow.fresh ? 6 : 2,
      "노브 0에서 벨트 연결",
      "서보가 멈춘 것을 눈으로 확인하세요. 앰프 전원을 끈 상태에서 노브를 손으로 0에 맞추고 벨트를 연결하세요.",
    );
    add("p", "영점 명령 " + pos + " μs · 실제 위치 센서 없음");
    action("0 확인 후 활성화", async () => {
      if (!(await ask(d.name + " · 노브 0과 벨트 결합을 확인했나요?", "활성화"))) return;
      await command(7);
      if (!(d.s.f & 32) || d.s.v !== 0) throw Error("활성 상태 확인 실패");
      zeroFlow = null;
      log(d.name + " · 영점 확인 완료 · 볼륨 0.0");
    });
  } else if (f & 4) {
    const max = !!(f & 8);
    stage(
      max ? 3 : 2,
      max ? "안전 최대점 찾기" : "최소점 맞추기",
      max
        ? "벨트를 연결한 상태에서 작은 단위로 올려 보세요. 기계적 끝에 닿기 전에 멈추세요. 반대 방향도 저장됩니다."
        : "벨트를 분리한 채 서보의 회전 여유를 확보하세요. 노브를 손으로 0에 맞추고 벨트를 결합한 다음 최소점을 저장하세요.",
    );
    add("div", pos + " μs", "position");
    add(
      "p",
      max
        ? "최소 " + d.first + " μs · 차이 " + Math.abs(pos - d.first) + " μs (최소 50)"
        : "한 번에 10 또는 50 μs씩 이동합니다.",
    );
    const jog = add("div", "", "jog");
    for (const n of [-50, -10, 10, 50]) {
      const b = action((n > 0 ? "+" : "") + n, () => command(3, pos + n), "");
      b.disabled = pos + n < 500 || pos + n > 2500;
      jog.append(b);
    }
    if (!max)
      action("최소점 저장", async () => {
        if (await ask("노브가 0이고 벨트를 결합했나요?", "최소점 확인")) await command(4);
      });
    else {
      action("최대점 저장", async () => {
        if (
          !(await ask(
            "최소 " +
              d.first +
              " → 최대 " +
              pos +
              " μs · " +
              (pos < d.first ? "역방향" : "정방향") +
              "으로 저장하고 출력을 끕니다. 앰프 전원은 계속 꺼 두세요.",
            "저장",
          ))
        )
          return;
        await command(5);
        flow.saved = true;
        flow.savedOnce = true;
      }).disabled = !Number.isInteger(d.first) || Math.abs(pos - d.first) < 50;
      action(
        "최소점부터 다시 설정",
        async () => {
          if (await ask("현재 보정을 취소하고 출력을 끕니다. 재인증 후 처음부터 진행하세요.", "보정 종료")) {
            await d.stop();
            zeroFlow = null;
          }
        },
        "",
      );
    }
  } else if (flow.fresh && !flow.savedOnce) {
    stage(
      1,
      "서보 중앙 맞추기",
      "앰프 전원을 끄고 벨트를 분리하세요. 축이 자유롭게 돌 수 있어야 합니다. 첫 이동은 현재 위치에 따라 클 수 있습니다.",
    );
    action("중앙으로 이동", async () => {
      if (await ask("앰프 OFF · 벨트 분리와 회전 공간을 확인했나요?", "중앙 이동")) await command(2);
    });
  } else {
    stage(
      flow.savedOnce ? 5 : 1,
      "저장된 영점으로 이동",
      "앰프를 끄고 벨트를 분리하세요. 저장된 최소점으로 이동합니다. 노브는 아직 연결하지 마세요.",
    );
    add("p", "최소 " + lo + " / 최대 " + hi + " μs · " + (hi < lo ? "역방향" : "정방향"));
    action("영점 준비", async () => {
      if (await ask("앰프 OFF · 벨트를 분리했나요?", "영점 이동")) await command(6);
    });
    action(
      "최소·최대 다시 잡기",
      () => {
        flow.fresh = true;
        flow.savedOnce = false;
      },
      "",
    );
  }
  action(
    "취소 및 이 장치 정지",
    async () => {
      try {
        await d.stop();
        log(d.name + " · 출력 해제");
      } catch (e) {
        disconnect(d);
        throw Error("정지 응답 없음 · 전원 확인");
      } finally {
        zeroFlow = null;
      }
    },
    "exitZero",
  );
}

function draw() {
  renderZero();
  $("mixer").replaceChildren();
  $("members").replaceChildren();
  lock();
  const old = $("ref").value;
  $("ref").replaceChildren();
  $("cards").replaceChildren();
  $("reset").hidden = !devices.length;
  for (const d of devices) {
    const s = d.s,
      f = s.f,
      a = document.createElement("article"),
      q = (k) => a.querySelector("." + k);
    $("cards").append(a);
    d.onMoving = (m) => {
      q("status").textContent = d.name + " · 이동 중 " + m.pos + " → " + m.goal + " μs";
    };
    if (active(d)) $("ref").add(new Option(d.name, d.id));
    a.innerHTML =
      '<div class="row"><button class="name"></button><span class="out"></span></div><p class="status"></p><div class="buttons row"></div>';

    q("name").textContent = d.name;
    q("name").onclick = () => rename(d);
    q("out").textContent = active(d) ? fmt(s.v) + " / " + fmt(s.cap) : "—";
    q("status").textContent =
      (d.device?.name || d.id) +
      " · " +
      (!d.online
        ? "연결 끊김"
        : (f & 1 ? "인증됨" : "잠금") +
          (f & 2 ? " · 보정됨" : " · 미보정") +
          (f & 4
            ? d.bench
              ? " · 시험 중"
              : " · 보정 중"
            : f & 16
              ? " · 영점 준비"
              : f & 32
                ? " · 활성"
                : " · 비활성") +
          " · " +
          s.pos +
          " μs" +
          (s.err ? " 오류 " + s.err : ""));
    function button(root, t, fn) {
      const b = document.createElement("button");
      b.textContent = t;
      b.onclick = () => run(fn);
      root.append(b);
    }
    const buttons = q("buttons");
    if (!d.online) {
      button(buttons, "재연결", async () =>
        register(d.device ? await connect(d.device) : await new Link(d.id, d.cmd, d.cmd).init(), d.name),
      );
      button(buttons, "목록에서 빼기", async () => {
        if (await ask(d.name + "을 목록에서 뺄까요? 저장된 이름은 유지됩니다.", "빼기")) {
          devices.splice(devices.indexOf(d), 1);
        }
      });
      continue;
    }
    async function send(op, v = 0) {
      if (op === 8 && (!Number.isInteger(v) || v < 0 || v > d.s.cap)) throw Error("범위 초과");
      log(d.name + " 명령 처리 중");
      await d.send(op, v);
      log(d.name + " ACK · 명령 완료");
    }
    if (active(d)) {
      const box = document.createElement("div");
      box.innerHTML =
        '<div class="row"><input class="num" aria-label="숫자 볼륨" type="number" min="0" step=".1"></div>';
      a.append(box);
      for (const el of box.querySelectorAll("input")) {
        el.max = fmt(s.cap);
        el.value = fmt(s.v);
      }
      makeChannel(d, send, button);

      const r = box.querySelector(".row");
      button(r, "적용", () => send(8, value(q("num"))));
    }
    if (!(f & 4)) d.bench = false;
    if (!demo && f & 1 && !(f & (16 | 32)) && (!(f & 4) || d.bench)) makeChannel(d, send, button, true);
    if (f & 1 && !(f & (4 | 16 | 32))) {
      button(buttons, "서보 시험", async () => {
        if (
          !(await ask(
            "앰프 OFF · 벨트와 노브 분리 · 서보 별도 전원과 회전 공간을 확인하세요. 중앙으로 이동할까요?",
            "중앙 이동",
          ))
        )
          return;
        await send(2);
        d.bench = true;
      });
    }
    if (d.bench && f & 4) {
      const panel = document.createElement("section");
      panel.innerHTML =
        "<h2>무부하 서보 시험</h2><p>중앙에서 한쪽으로 약 7.5°씩 움직입니다. 반대쪽은 중앙을 거쳐 이동하세요. 시험값은 저장하지 않습니다.</p>";
      for (const [label, to] of [
        ["−7.5°", 1450],
        ["중앙", 1500],
        ["＋7.5°", 1550],
      ]) {
        button(panel, label, () => send(3, to));
        panel.lastChild.disabled = to === s.pos || Math.abs(to - s.pos) > 50;
      }
      button(panel, "시험 종료", async () => {
        await d.stop();
        log(d.name + " 출력 해제");
      });
      a.append(panel);
      continue;
    }
    if (!(f & 1)) {
      buttons.innerHTML =
        '<input class="pin" type="password" inputmode="numeric" placeholder="PIN" maxlength="4">';
      button(buttons, "인증", () => {
        if (!/^\d{4}$/.test(q("pin").value)) throw Error("PIN 4자리");
        return send(1, +q("pin").value).then(() => {
          if (!demo) {
            log(d.s.f & 2 ? "저장한 영점을 확인하세요" : "처음 영점을 잡거나 벨트 없이 페이더를 시험하세요");
            requestAnimationFrame(() => window.scrollTo(0, 0));
          }
        });
      });
    } else {
      const details = document.createElement("details");
      a.append(details);
      details.open = d.open || !active(d);
      details.ontoggle = () => (d.open = details.open);
      details.innerHTML =
        "<summary>영점 · 보정 · 안전 상한</summary><p>앰프 OFF · 최소/최대 " +
        s.lo +
        " / " +
        s.hi +
        " μs</p>";
      if (!active(d)) button(details, f & 2 ? "영점 확인" : "처음 영점 잡기", () => openZero(d, !(f & 2)));
      if (demo && active(d))
        button(details, "영점 연습", async () => {
          await d.stop();
          await d.send(1, 1234);
          openZero(d, true);
        });
      if (f & 2) {
        const c = document.createElement("input");
        Object.assign(c, { type: "number", min: 0, max: 10, step: 0.1, value: fmt(s.cap) });
        details.append(c);
        button(details, "상한 저장", () =>
          confirmSend("상한 " + c.value + " 승인 (안전 음압 보장 없음)", 10, value(c))(),
        );
      }
    }
    button(buttons, "연결 해제", async () => {
      try {
        await d.stop();
      } finally {
        disconnect(d);
      }
    });
  }
  if ([...$("ref").options].some((o) => o.value === old)) $("ref").value = old;
  $("hint").textContent = $("mixer").querySelector(".bench")
    ? "무부하 시험은 0~10 위치 눈금입니다. 중앙 5.0 기준 약 ±7.5° 범위만 움직이며 손을 놓을 때 적용됩니다."
    : "이름을 누르면 이름 변경, 큰 숫자를 누르면 직접 입력할 수 있습니다.";
  showOrder();
}
function multi(n, relative = false, all = false) {
  return run(async () => {
    const list = devices.filter((d) => active(d) && (all || d.selected));
    if (!list.length) throw Error("활성 장치 선택 필요");
    log("그룹 이동 중");
    const results = await group(list, n, relative);
    log(results.map((r, i) => list[i].name + " " + (r.reason?.message || "ACK")).join(" · "));
  });
}
document.querySelectorAll("[data-step]").forEach((b) => (b.onclick = () => multi(+b.dataset.step, true)));
$("set").onclick = () => {
  try {
    multi(value($("gv")));
  } catch (e) {
    log(e.message);
  }
};
$("zero").onclick = () => multi(0, false, true);
function showOrder() {
  const names = devices.filter((d) => active(d) && d.id !== $("ref").value).map((d) => d.name);
  $("order").textContent = !$("ref").value
    ? "먼저 장치를 연결하고 활성화하세요."
    : names.length
      ? "다음 순서  " + names.join(" → ") + " (각각 건너뛰기 가능)"
      : "현재는 기준 소리만 측정합니다.";
  $("start").disabled = !$("ref").value;
}
$("ref").onchange = showOrder;
$("auto").onchange = () => {
  $("method").textContent = $("auto").checked
    ? "각 앰프 시작 시 한 번 승인하면 측정과 조절을 반복합니다."
    : "기본은 추천할 때마다 직접 승인합니다.";
};
const progress = (t) => ($("progress").textContent = t);
function result(t) {
  const row = document.createElement("p");
  row.textContent = t;
  $("results").append(row);
}
function finishGuide() {
  document.body.classList.remove("guiding");
  $("guide").hidden = true;
  $("sound").append($("cancel"));
  $("back").hidden = true;
  window.scrollTo(0, 0);
}
$("back").onclick = finishGuide;
$("start").onclick = () =>
  run(async () => {
    const ref = devices.find((d) => active(d) && d.id === $("ref").value);
    if (!ref) throw Error("기준 앰프를 활성화하세요.");
    const list = devices.filter((d) => active(d) && d !== ref);
    const cap = value($("cap")),
      rise = value($("rise")),
      auto = $("auto").checked;
    endPreview();
    session = new AbortController();
    const signal = session.signal;
    $("guide").hidden = false;
    $("results").replaceChildren();
    $("ask").after($("cancel"));
    document.body.classList.add("guiding");
    lock();
    window.scrollTo(0, 0);
    const phase = (t) => ($("phase").textContent = t);
    const step = async (t, yes, no = "건너뛰기") => {
      signal.throwIfAborted();
      const ok = await ask(t, yes, no);
      signal.throwIfAborted();
      return ok;
    };
    try {
      phase("준비 · 주변 소음 확인");
      progress(demo ? "체험 모드에서는 가상 소리로 빠르게 진행합니다." : "휴대폰을 같은 위치에 두세요.");
      if (!(await step("모든 앰프의 연주를 잠시 멈춰 주세요.", "소음 측정 시작", "취소"))) {
        finishGuide();
        return;
      }
      progress("주변 소음 측정 중 · 2초간 조용히 해 주세요.");
      let source = null;
      const mic = demo
        ? {
            auto: true,
            check: () => signal.throwIfAborted(),
            read: async () => {
              await delay(350);
              return {
                db: source
                  ? [-24, -30, -20][Number(source.id.slice(4))] +
                    (5 * (source.s.v - [40, 30, 50][Number(source.id.slice(4))])) / 10
                  : -65,
                clip: 0,
                spread: 0,
              };
            },
          }
        : await microphone(signal, emergency);
      signal.throwIfAborted();
      wave(mic.analyser);
      if (!mic.auto) {
        if (auto) throw Error("마이크 자동 게인 설정을 확인할 수 없습니다. 수동 승인으로 진행하세요.");
        if (
          !(await step("마이크 처리 설정이 확인되지 않아 비교가 부정확할 수 있습니다.", "수동 비교", "취소"))
        ) {
          finishGuide();
          return;
        }
      }
      const noise = validate(await mic.read(2));
      phase("1단계 · " + ref.name + " 기준 측정");
      progress("기준 볼륨 " + fmt(ref.s.v) + "은 그대로 유지합니다.");
      if (!(await step(ref.name + "만 일정하게 연주하세요.", "기준 측정 시작", "취소"))) {
        finishGuide();
        return;
      }
      source = ref;
      progress("기준 소리 측정 중 · 5초간 계속 연주하세요.");
      const target = validate(await mic.read(5), noise);
      signal.throwIfAborted();
      log(ref.id + " 기준 " + target.toFixed(2) + " dBFS");
      result(ref.name + " · 기준 " + target.toFixed(1) + " dBFS · 볼륨 " + fmt(ref.s.v));
      for (const [i, d] of list.entries()) {
        source = d;
        phase(i + 2 + "단계 · " + d.name + " 맞추기");
        const limit = Math.min(cap, d.s.cap, d.s.v + rise);
        progress(
          (auto ? "자동 반복" : "매번 승인") +
            " · 현재 " +
            fmt(d.s.v) +
            " / 최대 " +
            fmt(limit) +
            " / 최대 상승 +" +
            fmt(Math.max(0, limit - d.s.v)),
        );
        if (limit < d.s.v) {
          result(d.name + " · 현재 볼륨이 세션 상한보다 높아 제외");
          continue;
        }
        if (
          !(await step(
            "다른 연주는 멈추고 " + d.name + "만 일정하게 연주하세요.",
            auto ? "자동 조절 시작" : "측정 시작",
          ))
        ) {
          result(d.name + " · 건너뜀");
          continue;
        }
        const timeout = setTimeout(() => {
          log("90초 제한 · 중단");
          emergency();
        }, 90000);
        try {
          const reason = await match({
            mic,
            d,
            signal,
            cap,
            rise,
            auto,
            noise,
            target,
            log,
            progress,
            approve: (v) =>
              step(d.name + " 볼륨 " + fmt(d.s.v) + " → " + fmt(v), "적용 후 다시 측정", "이 앰프 종료"),
          });
          signal.throwIfAborted();
          log(d.name + " " + reason);
          result(d.name + " · " + (reason === "음량 기준 만족" ? "완료" : reason) + " · 볼륨 " + fmt(d.s.v));
        } finally {
          clearTimeout(timeout);
        }
      }
      phase("측정 종료");
      progress("연주를 멈추고 아래 결과를 확인하세요.");
    } catch (e) {
      phase("측정 중단");
      progress(signal.aborted ? "조절을 취소했습니다. 장치 상태를 확인하세요." : e.message);
      throw e;
    } finally {
      if (!$("guide").hidden) {
        $("back").hidden = false;
        $("sound").append($("cancel"));
      }
    }
  });

draw();
if (location.protocol !== "file:" && "serviceWorker" in navigator)
  navigator.serviceWorker.register("./sw.js").catch((e) => log(e.message));
