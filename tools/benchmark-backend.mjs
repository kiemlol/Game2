/** Local-only synthetic protocol28 benchmark. Never contacts production.
 * Usage: node tools/benchmark-backend.mjs --duration=5000 --players=1,4,12 --modes=idle,moving,interaction --out=/tmp/tutien-perf.json
 * Mutation fixtures are installed directly into a temporary AuthStore; they are
 * not exposed as HTTP endpoints. Startup/auth costs are excluded from samples.
 */
import { performance, monitorEventLoopDelay } from "node:perf_hooks";
import { Session } from "node:inspector";
import { mkdtemp, rm, writeFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "../server/node_modules/ws/index.js";
import { createGameServer } from "../server/index.mjs";
const options = Object.fromEntries(
  process.argv
    .slice(2)
    .filter((x) => x.startsWith("--"))
    .map((x) => x.slice(2).split("=")),
);
const duration = Number(options.duration) || 5000;
const counts = (options.players || "1,4,12").split(",").map(Number);
const modes = (options.modes || "idle,moving,interaction").split(",");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function summarize(samples) {
  const sorted = samples.toSorted((a, b) => a - b);
  return {
    n: sorted.length,
    mean: sorted.reduce((a, b) => a + b, 0) / (sorted.length || 1),
    p50: sorted[Math.floor(sorted.length * 0.5)] || 0,
    p95:
      sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ||
      0,
    max: sorted.at(-1) || 0,
  };
}
function wrap(object, name, samples) {
  const original = object[name];
  object[name] = async function (...args) {
    const start = performance.now();
    try {
      return await original.apply(this, args);
    } finally {
      samples.push(performance.now() - start);
    }
  };
}
async function connect(base, token, name) {
  const ws = new WebSocket(base.replace("http:", "ws:") + "/ws", {
    origin: base,
  });
  const bot = {
    ws,
    name,
    bytes: {},
    packets: {},
    acks: [],
    pending: new Map(),
    snapTimes: [],
    rid: 0,
    seq: 0,
  };
  let welcome, resolveWelcome;
  welcome = new Promise((r) => (resolveWelcome = r));
  ws.on("message", (buffer) => {
    const packet = JSON.parse(buffer),
      now = performance.now();
    bot.bytes[packet.op] = (bot.bytes[packet.op] || 0) + buffer.length;
    bot.packets[packet.op] = (bot.packets[packet.op] || 0) + 1;
    if (packet.op === "welcome") resolveWelcome(packet);
    if (packet.op === "snap") bot.snapTimes.push(now);
    if (packet.op === "ack" && bot.pending.has(packet.rid)) {
      bot.acks.push(now - bot.pending.get(packet.rid));
      bot.pending.delete(packet.rid);
      if (!packet.ok) bot.rejections = (bot.rejections || 0) + 1;
    }
  });
  await new Promise((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("error", reject);
  });
  ws.send(JSON.stringify({ op: "hello", proto: 28, token }));
  await welcome;
  bot.cmd = (cmd, fields = {}) => {
    const rid = ++bot.rid;
    bot.pending.set(rid, performance.now());
    ws.send(JSON.stringify({ op: "cmd", cmd, rid, ...fields }));
  };
  return bot;
}
async function scenario(count, mode) {
  const directory = await mkdtemp(join(tmpdir(), "tutien-perf-")),
    file = join(directory, "world.json");
  const app = await createGameServer({ dataFile: file });
  let bots = [];
  let timer;
  const cpu = new Session();
  let profile;
  try {
    const address = await app.listen(0),
      base = `http://127.0.0.1:${address.port}`;
    const accounts = [];
    for (let i = 0; i < count; i++) {
      const response = await fetch(base + "/api/auth/guest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: "perf_" + i,
          password: "only-a-temporary-test-password",
        }),
      });
      const session = (await response.json()).data.session;
      accounts.push(session);
    }
    await app.store.transaction((draft) => {
      for (const [i, session] of accounts.entries())
        draft.characters[session.user.id] = {
          appearance: {
            ...structuredClone(app.world.data.defaultCharacter),
            name: "PerfHero" + i,
          },
          mapId: "tan_vien",
          ...app.world.spawn("tan_vien"),
          dir: 0,
          hp: 100,
          mp: 100,
          sp: 30,
          bp: 50,
          save: {
            ...structuredClone(app.world.data.defaultSave),
            realm: mode === "meditate" ? "luyen_khi_1" : "pham_nhan",
            stones: 10000000,
            bag: { truc_kiem: 1 },
          },
          createdAt: Date.now(),
        };
    });
    for (const session of accounts)
      bots.push(await connect(base, session.access_token, session.user.id));
    if (mode === "meditate")
      for (const bot of bots) bot.cmd("meditate", { on: 1 });
    await sleep(350);
    for (const bot of bots) {
      bot.bytes = {};
      bot.packets = {};
      bot.snapTimes = [];
      bot.acks = [];
    }
    const tick = [],
      save = [],
      transactions = [],
      handle = [],
      queueWait = [],
      queueRun = [];
    wrap(app.world, "tickNow", tick);
    wrap(app.world, "save", save);
    wrap(app.store, "transaction", transactions);
    wrap(app.world, "handlePacket", handle);
    const exclusive = app.world.exclusive;
    app.world.exclusive = function (operation) {
      const enqueued = performance.now();
      return exclusive.call(this, async () => {
        queueWait.push(performance.now() - enqueued);
        const begin = performance.now();
        try {
          return await operation();
        } finally {
          queueRun.push(performance.now() - begin);
        }
      });
    };
    const hist = monitorEventLoopDelay({ resolution: 10 });
    hist.enable();
    cpu.connect();
    const post = (method, params = {}) =>
      new Promise((resolve, reject) =>
        cpu.post(method, params, (error, result) =>
          error ? reject(error) : resolve(result),
        ),
      );
    await post("Profiler.enable");
    await post("Profiler.setSamplingInterval", { interval: 1000 });
    await post("Profiler.start");
    const cpuStart = process.cpuUsage(),
      start = performance.now();
    let step = 0;
    timer = setInterval(() => {
      step++;
      for (const bot of bots) {
        if (mode === "moving" || mode === "interaction") {
          const p = [...app.world.players.values()].find(
            (p) => p.account.id === bot.name,
          );
          if (p?.character)
            bot.ws.send(
              JSON.stringify({
                op: "move",
                seq: ++bot.seq,
                ep: p.epoch,
                x: p.character.x + (step % 2 ? 1 : -1),
                y: p.character.y,
                dir: 2,
                st: "walk",
              }),
            );
        }
        if (step % 2 === 0) bot.cmd("ui.mo", { bang: "benchmark" });
        if (mode === "interaction" && step % 5 === 0)
          bot.cmd(
            step % 10 === 5 ? "item.equip" : "item.unequip",
            step % 10 === 5 ? { itemId: "truc_kiem" } : { slotId: "vu_khi" },
          );
      }
    }, 100);
    await sleep(duration);
    clearInterval(timer);
    timer = null;
    await app.world.operationQueue;
    await sleep(80);
    const elapsed = performance.now() - start,
      used = process.cpuUsage(cpuStart);
    profile = (await post("Profiler.stop")).profile;
    cpu.disconnect();
    hist.disable();
    const byFunction = new Map(),
      nodes = new Map(profile.nodes.map((n) => [n.id, n]));
    for (let i = 0; i < (profile.samples || []).length; i++) {
      const node = nodes.get(profile.samples[i]);
      const frame = node.callFrame;
      const key = `${frame.functionName || "(anonymous)"} ${frame.url.replace("file:///workspace/Game2-push/", "")}:${frame.lineNumber + 1}`;
      byFunction.set(
        key,
        (byFunction.get(key) || 0) + (profile.timeDeltas[i] || 1000) / 1000,
      );
    }
    const bytes = {},
      packets = {},
      intervals = [];
    for (const bot of bots) {
      for (const [op, n] of Object.entries(bot.bytes))
        bytes[op] = (bytes[op] || 0) + n;
      for (const [op, n] of Object.entries(bot.packets))
        packets[op] = (packets[op] || 0) + n;
      for (let i = 1; i < bot.snapTimes.length; i++)
        intervals.push(bot.snapTimes[i] - bot.snapTimes[i - 1]);
    }
    const result = {
      players: count,
      mode,
      elapsedMs: elapsed,
      ackMs: summarize(bots.flatMap((b) => b.acks)),
      pendingAcks: bots.reduce((sum, b) => sum + b.pending.size, 0),
      rejections: bots.reduce((sum, b) => sum + (b.rejections || 0), 0),
      tickMs: summarize(tick),
      snapshotIntervalMs: summarize(intervals),
      transactionMs: summarize(transactions),
      saveMs: summarize(save),
      handleMs: summarize(handle),
      queueWaitMs: summarize(queueWait),
      queueRunMs: summarize(queueRun),
      eventLoopDelayMs: {
        mean: hist.mean / 1e6,
        p95: hist.percentile(95) / 1e6,
        max: hist.max / 1e6,
      },
      cpuPercent: ((used.user + used.system) / 1000 / elapsed) * 100,
      bytes,
      packets,
      bytesPerSecond:
        (Object.values(bytes).reduce((a, b) => a + b, 0) / elapsed) * 1000,
      stateFileBytes: (await stat(file)).size,
      cpuTop: [...byFunction].sort((a, b) => b[1] - a[1]).slice(0, 18),
    };
    if (options.profile)
      await writeFile(
        `${options.profile}-${count}-${mode}.cpuprofile`,
        JSON.stringify(profile),
      );
    return result;
  } finally {
    if (timer) clearInterval(timer);
    try {
      cpu.disconnect();
    } catch {}
    for (const bot of bots) bot.ws.terminate();
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
}
const results = [];
for (const count of counts)
  for (const mode of modes) {
    const result = await scenario(count, mode);
    results.push(result);
    console.log(JSON.stringify(result));
    if (options.out)
      await writeFile(
        options.out,
        JSON.stringify(
          { runtime: process.version, duration, results },
          null,
          2,
        ),
      );
  }
