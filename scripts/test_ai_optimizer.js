// 用虚拟时钟模拟 Loon 的异步回调，全程不访问网络或修改真实策略。
const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

const source = readFileSync(join(__dirname, "ai-exit-optimize.js"), "utf8");
const sites = {
  "antigravity.google.com": "Antigravity",
  "gemini.google.com": "Gemini",
  "chatgpt.com": "ChatGPT",
  "claude.ai": "Claude"
};

function simulate(nodes, options = {}) {
  let now = 1000000, done = 0, peak = 0, reads = 0;
  const queue = [], calls = [], selections = [], notices = [];
  let store = JSON.stringify(options.history || {});
  const http = method => (req, callback) => {
    const { hostname } = new URL(req.url);
    const node = nodes[req.node];
    assert.ok(node);
    assert.equal(req["auto-redirect"], false);
    assert.equal(req["auto-cookie"], false);
    assert.equal(req.insecure, false);
    assert.ok(req.timeout > 0 && req.timeout <= 8000);
    const site = sites[hostname];
    const ip = hostname === "ipinfo.io" || hostname === "ipapi.co";
    assert.ok(site || ip, "unexpected host: " + hostname);
    calls.push({ name: req.node, method, hostname, site });
    const spec = (ip ? node[hostname] : node[method]?.[site]) || {};
    const delay = spec.ms ?? (ip ? node.ipMs : node.ms) ?? 50;
    const title = "<title>Google " + site + "</title>";
    const json = JSON.stringify({ country_code: node.country || "US", ip: "192.0.2.1" });
    const body = spec.body ?? (ip ? json : method === "head" ? "" : title);
    queue.push({ at: now + Math.min(req.timeout, delay), run() {
      if (spec.network || delay > req.timeout) return callback("timeout");
      callback(null, { status: spec.code ?? 200, headers: spec.headers || {} }, body);
    } });
    peak = Math.max(peak, queue.length);
  };
  vm.runInNewContext(source, {
    Date: { now: () => now }, console: { log() {} }, $argument: options.args || {},
    $config: {
      getConfig: () => '{"all_policy_groups":["AI 优选节点"]}',
      getSelectedPolicy: () => reads++ && options.changed ? "manual" : "original",
      getSubPolicies: (_, cb) => cb(JSON.stringify(Object.keys(nodes))),
      setSelectPolicy: (_, name) => { selections.push(name); return !options.refused; }
    },
    $persistentStore: { read: () => store, write(value) { store = value; } },
    $httpClient: { head: http("head"), get: http("get") },
    $notification: { post: (_, msg) => notices.push(msg) },
    $done: () => { done++; }
  }, { timeout: 1000 });
  while (queue.length) {
    assert.equal(done, 0);
    queue.sort((a, b) => a.at - b.at);
    const event = queue.shift();
    now = event.at;
    event.run();
  }
  assert.equal(done, 1);
  assert.ok(selections.length <= 1);
  return { selected: selections[0], history: JSON.parse(store), calls, peak, notices, elapsed: now - 1000000 };
}

test("更多服务优先，同等可用性按网页延迟排序，出口查询耗时不参与", () => {
  const r = simulate({
    US: { ms: 1, head: { Claude: { code: 403 } } },
    JP: { country: "JP", ms: 100, ipMs: 1 },
    TW: { country: "tw", ms: 40, ipMs: 500, head: { Gemini: { ms: 80 } } },
    SG: { country: "SG", ms: 200 }, KR: { country: "KR", ms: 300 }
  });
  assert.equal(r.selected, "TW");
  assert.equal(r.history.TW.ms, 50);
  assert.equal(r.history.TW.ai.verified, true);
  assert.equal(r.calls.filter(c => c.site && c.method === "get").length, 4);
});

test("请求错误、登录、限流、地区限制和验证页分别记录，不以 HTTP 200 直接判定成功", () => {
  const r = simulate({
    denied: { head: { Claude: { code: 403 }, ChatGPT: { code: 429 }, Gemini: { code: 503 },
      Antigravity: { code: 302, headers: { Location: "https://accounts.google.com/" } } } },
    invalid: { get: { Gemini: { body: "<title>Just a moment...</title>" },
      Claude: { body: "<title>Other site</title>" }, ChatGPT: { body: "unsupported_country_region_territory" },
      Antigravity: { network: true } } }
  });
  assert.equal(r.selected, undefined);
  const errors = Object.values(r.history).flatMap(n => Object.values(n.ai.services).map(x => x.state));
  assert.deepEqual(errors.sort(), ["FORBIDDEN","RATE_LIMIT","HTTP_503","LOGIN","CHALLENGE","CONTENT","REGION","NETWORK"].sort());
  assert.equal(r.history.denied.skipUntil, 0);
});

test("页面复核失败后重新比较，只有通过复核的服务才参与选择", () => {
  const r = simulate({
    a: { ms: 5, get: { Gemini: { code: 403 } } },
    b: { ms: 20 }, c: { ms: 1, head: { Claude: { code: 401 }, Gemini: { code: 302 } } }
  });
  assert.equal(r.selected, "b");
  assert.equal(r.history.a.ai.services.Gemini.state, "FORBIDDEN");
  assert.equal(r.history.c.ai.verified, false);
  const three = simulate({ a: { head: { Claude: { code: 403, headers: { "CF-Mitigated": "challenge" } } } } });
  assert.equal(three.selected, "a");
  assert.equal(three.history.a.ai.services.Claude.state, "CHALLENGE");
});

test("失败回退到第二个 IP 库，旧跳转记录不导致跳过，新出口失败按设置暂停", () => {
  const nodes = { good: { "ipinfo.io": { network: true } }, excluded: { country: "HK" } };
  const opts = { args: { skip_bad: true, skip_hours: 1 }, history: {
    good: { skipUntil: 9000000, google: "HK", entrance: "local" }, excluded: { exitFailures: 1 }
  } };
  const r = simulate(nodes, opts);
  assert.equal(r.selected, "good");
  assert.equal(r.history.good.entrance, "local");
  assert.equal(r.history.good.google, undefined);
  assert.equal(r.history.excluded.skipUntil - r.history.excluded.ts, 3600000);
  assert.ok(!r.calls.some(c => c.name === "excluded" && c.site));
  const again = simulate(nodes, { ...opts, history: r.history });
  assert.ok(!again.calls.some(c => c.name === "excluded"));
});

test("不覆盖手动选择，切换被拒时如实提示", () => {
  assert.equal(simulate({ a: {} }, { changed: true }).selected, undefined);
  assert.equal(simulate({ original: {} }).selected, undefined);
  assert.match(simulate({ a: {} }, { refused: true }).notices[0], /切换失败/);
  assert.equal(simulate({}).calls.length, 0);
});

test("数量较大和慢网下限制并发、复核次数和总时长，下一轮优先未测节点", () => {
  const slow = { ipMs: 7000, ms: 7000, get: { Claude: { code: 403 }, ChatGPT: { code: 429 } } };
  const nodes = Object.fromEntries(Array.from({ length: 76 }, (_, i) => ["n" + i, slow]));
  const r = simulate(nodes);
  assert.ok(r.peak <= 8);
  assert.equal(r.selected, undefined);
  assert.ok(r.elapsed <= 265000);
  assert.equal(r.calls.filter(c => c.site && c.method === "get").length, 12);
  const next = simulate(nodes, { history: r.history });
  assert.ok(!r.history[next.calls[0].name]);
});
