/*
 * Loon 定时任务。通过 node 为每次请求指定候选节点，不在测试期间切换策略。
 * 先核对实际出口，再按公开 AI 网页的可访问数量和响应头平均耗时排序。
 * 不携带账户凭据，不调用模型。配套参数见 plugins/AI-Node-Optimize.lpx。
 * 作者：chale
 */
(function () {
  var GROUP = "AI 优选节点";
  var GROUP_ALIASES = ["AI 优选节点", "AI 出口"];
  var STORE = "node_landing";
  var OPT = (typeof $argument === "object" && $argument !== null) ? $argument : {};
  var SKIP_BAD = OPT.skip_bad === true || String(OPT.skip_bad) === "true";
  var SKIP_HOURS = Number(OPT.skip_hours);
  if (!isFinite(SKIP_HOURS) || SKIP_HOURS <= 0) SKIP_HOURS = 48;
  var PREFERRED_COUNTRIES = { US: true, JP: true, SG: true, TW: true, KR: true };
  function isPreferred(country) {
    return !!(country && PREFERRED_COUNTRIES[String(country).toUpperCase()]);
  }
  var ENDPOINTS = [
    "https://ipinfo.io/json?t=",
    "https://ipapi.co/json/?t="
  ];

  function norm(s) {
    return String(s === undefined || s === null ? "" : s).replace(/[\s\u3000]+/g, "").toLowerCase();
  }

  function parse(text) {
    try { return JSON.parse(text || "null"); } catch (e) { return null; }
  }

  function log(msg) {
    try {
      console.log("[AI出口] " + (typeof msg === "string" ? msg : JSON.stringify(msg)));
    } catch (e) {}
  }

  function groupNames() {
    var names = [];
    try {
      var cfg = parse($config.getConfig() || "{}") || {};
      names = (cfg.all_policy_groups || []).map(function (g) {
        if (typeof g === "string") return g;
        return g && (g.name || g.policyName || g.title || g.groupName);
      }).filter(function (v) { return v; });
    } catch (e) { names = []; }
    return names;
  }

  function resolveName(target, names) {
    if (names.indexOf(target) >= 0) return target;
    var t = norm(target);
    for (var i = 0; i < names.length; i++) {
      if (norm(names[i]) === t) return names[i];
    }
    return null;
  }

  function orgOf(d) {
    if (!d) return "";
    var asn = d.asn ? (/^AS/i.test(String(d.asn)) ? String(d.asn) : "AS" + d.asn) : "";
    var org = d.org || d.organization || d.isp || d.asn_organization || "";
    if (asn && org && String(org).indexOf(asn) === 0) org = String(org).slice(asn.length).trim();
    return [asn, org].filter(function (v) { return v; }).join(" ");
  }

  function readStore() {
    var all = {};
    try { all = parse($persistentStore.read(STORE) || "{}") || {}; } catch (e) { all = {}; }
    return all;
  }

  if (typeof $config === "undefined" || typeof $config.getSubPolicies !== "function" ||
      typeof $httpClient === "undefined" || typeof $httpClient.head !== "function") {
    if (typeof $notification !== "undefined") {
      $notification.post("AI 落地自动切换", "脚本 API 不可用", "请确认 Loon 支持策略组查询与 HTTP HEAD 请求");
    }
    return $done();
  }

  var names = groupNames();
  var groupName = null;
  for (var ai = 0; ai < GROUP_ALIASES.length && !groupName; ai++) {
    groupName = resolveName(GROUP_ALIASES[ai], names);
  }
  log("目标组=" + GROUP_ALIASES.join(" / ") + " · 匹配到=" + (groupName || "无"));

  if (!groupName) {
    log("未找到目标策略组，退出");
    $notification.post(
      "AI 落地自动切换",
      "策略组「" + GROUP + "」不存在",
      names.length
        ? "现有策略组：" + names.slice(0, 8).join(" / ") + (names.length > 8 ? " …" : "")
        : "请先在配置 [Proxy Group] 添加：AI 优选节点 = select,美国节点,日本节点,狮城节点,台湾节点,韩国节点"
    );
    return $done();
  }

  var original = null;
  try { original = $config.getSelectedPolicy(groupName); } catch (e) { original = null; }

  function isGroupItem(it) {
    return it.type === "policy" || it.type === "group" || names.indexOf(it.name) >= 0;
  }

  function policyItems(text) {
    var arr = parse(text || "[]");
    if (!arr || !Array.isArray(arr)) return [];
    return arr.map(function (it) {
      if (typeof it === "string") return { name: it, type: "" };
      if (it && typeof it === "object") {
        return { name: it.name || it.policyName || "", type: String(it.type || "").toLowerCase() };
      }
      return null;
    }).filter(function (it) { return it && it.name; });
  }

  function collectNodes(items, callback) {
    var out = [];
    var groups = [];
    items.forEach(function (it) {
      if (isGroupItem(it)) {
        if (groups.indexOf(it.name) < 0) groups.push(it.name);
      } else if (out.indexOf(it.name) < 0) {
        out.push(it.name);
      }
    });
    if (!groups.length) return callback(out);
    log("展开子策略组：" + groups.join(" | "));
    var left = groups.length;
    groups.forEach(function (g) {
      $config.getSubPolicies(g, function (t2) {
        policyItems(t2).forEach(function (it) {
          if (out.indexOf(it.name) < 0) out.push(it.name);
        });
        left -= 1;
        if (left === 0) callback(out);
      });
    });
  }

  // 只访问公开页面。HEAD 用于计时，GET 只复核排名靠前的节点。
  var SERVICES = [
    { name: "Antigravity", url: "https://antigravity.google.com/" },
    { name: "Gemini", url: "https://gemini.google.com/app" },
    { name: "ChatGPT", url: "https://chatgpt.com/" },
    { name: "Claude", url: "https://claude.ai/" }
  ];
  var MIN_PASS = 3;
  var MAX_VERIFY = 3;
  var WORKERS = 8;
  var started = Date.now();
  var scanDeadline = started + 210000;
  var verifyDeadline = started + 265000; // 插件限时 300 秒，留出保存和通知时间

  function request(name, url, method, deadline, accept, done) {
    var start = Date.now();
    var remaining = deadline - start;
    if (remaining < 250) return done(null);
    var options = {
      url: url, node: name, timeout: Math.min(8000, remaining),
      "auto-redirect": false, "auto-cookie": false, insecure: false,
      headers: { "Accept": accept, "Cache-Control": "no-cache", "Accept-Language": "en-US,en;q=0.8" }
    };
    $httpClient[method](options, function (err, resp, body) {
      var headers = {};
      Object.keys((resp && resp.headers) || {}).forEach(function (key) {
        headers[key.toLowerCase()] = String(resp.headers[key]);
      });
      done({
        code: Number(resp && (resp.status || resp.statusCode)) || 0,
        error: !!err, headers: headers, body: typeof body === "string" ? body : "",
        ms: Math.max(0, Date.now() - start)
      });
    });
  }

  function exitInfo(name, index, done) {
    request(name, ENDPOINTS[index] + Date.now(), "get", scanDeadline, "application/json", function (r) {
      if (!r) return done(null);
      var data = !r.error && r.code === 200 && parse(r.body);
      var country = String(data && (data.country_code || data.country) || "").toUpperCase();
      if (!/^[A-Z]{2}$/.test(country) || !data.ip) {
        if (index + 1 < ENDPOINTS.length) return exitInfo(name, index + 1, done);
        return done({ country: "", ip: "", city: "", org: "" });
      }
      done({ country: country, ip: data.ip, city: data.city || data.region || "", org: orgOf(data) });
    });
  }

  // 只有核对过产品标题的页面才算通过。地区限制需要明确提示，不能从 403 直接推断。
  function classify(site, r, verify) {
    var location = r.headers.location || "";
    var title = (/<title\b[^>]*>([^<]*)<\/title>/i.exec(r.body) || [])[1] || "";
    var hint = location + " " + title + " " + (r.body.length < 4096 ? r.body : "");
    if (r.code === 429) return "RATE_LIMIT";
    if (/unsupported[_ -](country|region|location)|location_not_eligible|not (?:yet )?available in (?:your|this) (country|region|location)/i.test(hint)) return "REGION";
    if (r.headers["cf-mitigated"] === "challenge" || /just a moment|captcha|verify you are human/i.test(title)) return "CHALLENGE";
    if (r.code === 401 || /accounts\.google\.com|\/(?:login|signin|sign-in)\b/i.test(location)) return "LOGIN";
    if (r.code === 403) return "FORBIDDEN";
    if (r.code >= 300 && r.code < 400) return "REDIRECT";
    if (r.code && r.code !== 200) return "HTTP_" + r.code;
    if (r.error || !r.code) return "NETWORK";
    if (r.headers["content-type"] && !/text\/html/i.test(r.headers["content-type"])) return "CONTENT";
    if (!verify) return "HEAD_OK";
    if (/access denied|unavailable|blocked|error|sign in|log in/i.test(title)) return "BLOCKED";
    return title.toLowerCase().indexOf(site.name.toLowerCase()) >= 0 ? "OK" : "CONTENT";
  }

  function checkSite(row, site, verify, done) {
    request(row.name, site.url, verify ? "get" : "head", verify ? verifyDeadline : scanDeadline, "text/html", function (r) {
      if (!r) return done(false);
      var result = row.services[site.name] || {};
      result.state = classify(site, r, verify);
      result.code = r.code;
      if (verify) result.getMs = r.ms;
      else result.ms = r.ms;
      row.services[site.name] = result;
      done(true);
    });
  }

  function score(row, state) {
    var total = 0;
    row.passed = 0;
    Object.keys(row.services).forEach(function (key) {
      var test = row.services[key];
      if (test.state !== state) return;
      row.passed++;
      total += test.ms;
    });
    row.ms = row.passed ? Math.round(total / row.passed) : null;
  }

  function compare(a, b) {
    return b.passed - a.passed || a.ms - b.ms;
  }

  function screen(name, done) {
    exitInfo(name, 0, function (exit) {
      if (!exit) return done(null);
      var row = { name: name, exit: exit, services: {}, verified: false };
      var index = 0;
      function next(complete) {
        if (!complete) return done(null);
        if (!isPreferred(exit.country) || index >= SERVICES.length) {
          score(row, "HEAD_OK");
          return done(row);
        }
        checkSite(row, SERVICES[index++], false, next);
      }
      next(true);
    });
  }

  // 每个工作任务按顺序测一个节点，避免同时向所有服务发起整批请求。
  function scan(nodes, done) {
    var index = 0;
    var workers = Math.min(WORKERS, nodes.length);
    var results = [];
    function next(row) {
      if (row) results.push(row);
      if (index < nodes.length && Date.now() < scanDeadline - 250) {
        return screen(nodes[index++], next);
      }
      if (--workers === 0) done(results);
    }
    var count = workers;
    for (var i = 0; i < count; i++) next();
  }

  function confirmBest(rows, done) {
    var queue = rows.filter(function (r) { return r.passed >= MIN_PASS; }).sort(compare);
    var best = null;
    var attempts = 0;
    function next() {
      // 未复核的响应头只能给出可用服务数的上限。
      if (!queue.length || attempts >= MAX_VERIFY || Date.now() >= verifyDeadline - 250 ||
          (best && compare(best, queue[0]) <= 0)) return done(best);
      var row = queue.shift();
      attempts++;
      var sites = SERVICES.filter(function (s) { return row.services[s.name].state === "HEAD_OK"; });
      var left = sites.length;
      var complete = true;
      sites.forEach(function (site) {
        checkSite(row, site, true, function (ok) {
          if (!ok) complete = false;
          if (--left) return;
          row.verified = complete;
          score(row, "OK");
          if (complete && row.passed >= MIN_PASS && (!best || compare(row, best) < 0)) best = row;
          next();
        });
      });
    }
    next();
  }

  function saveResults(rows) {
    var history = readStore();
    var now = Date.now();
    rows.forEach(function (row) {
      var entry = history[row.name] || {};
      var exit = row.exit;
      // 清除旧版跳转判据留下的状态。AI 服务临时限流不会触发出口跳过。
      var failures = isPreferred(exit.country) ? 0 : (Number(entry.exitFailures) || 0) + 1;
      delete entry.google;
      delete entry.failStreak;
      delete entry.nonAllowedStreak;
      delete entry.nonUsStreak;
      entry.exitFailures = failures;
      entry.skipUntil = failures >= 2 ? now + SKIP_HOURS * 3600000 : 0;
      entry.ip = exit.ip;
      entry.country = exit.country;
      entry.city = exit.city;
      entry.org = exit.org;
      entry.ms = row.ms;
      entry.ai = { services: row.services, verified: row.verified, ts: now };
      entry.ts = now;
      history[row.name] = entry;
      var details = Object.keys(row.services).map(function (key) {
        var s = row.services[key];
        return key + "=" + s.state + "(" + s.code + "," + s.ms + "ms)";
      });
      log(row.name + " · " + (exit.country || "出口查询失败") + " · " + details.join(" "));
    });
    var keys = Object.keys(history);
    keys.sort(function (a, b) { return (history[b].ts || 0) - (history[a].ts || 0); })
      .slice(200).forEach(function (k) { delete history[k]; });
    try { $persistentStore.write(JSON.stringify(history), STORE); } catch (e) {}
  }

  function start(allNodes) {
    var history = readStore();
    var nodes = allNodes.filter(function (name) {
      var entry = history[name];
      return !(SKIP_BAD && entry && entry.exitFailures >= 2 && entry.skipUntil > Date.now());
    });
    if (!nodes.length) {
      $notification.post("AI 出口优选", "本轮没有可测试节点", "保留当前选择");
      return $done();
    }
    // 如果上一轮达到时间上限，未测节点在下一轮优先。
    function lastCheck(name) {
      var entry = history[name];
      return (entry && entry.ai && entry.ai.ts) || 0;
    }
    nodes.sort(function (a, b) { return lastCheck(a) - lastCheck(b); });
    scan(nodes, function (rows) {
      confirmBest(rows, function (best) {
        saveResults(rows);
        var summary = "检测 " + rows.length + "/" + nodes.length + " · 跳过 " + (allNodes.length - nodes.length);
        var message = "没有节点通过至少 " + MIN_PASS + " 项复核，保留当前选择";
        if (best) {
          var passed = SERVICES.filter(function (s) { return best.services[s.name].state === "OK"; });
          summary += "\n" + best.exit.country + " · 平均 " + best.ms + "ms · " +
            passed.map(function (s) { return s.name; }).join("、");
          if (original && $config.getSelectedPolicy(groupName) !== original) {
            message = "检测期间选择已变更，保留新选择";
          } else if (best.name === original) {
            message = "继续使用 " + best.name;
          } else if ($config.setSelectPolicy(groupName, best.name)) {
            message = "已选中 " + best.name;
          } else {
            message = "切换失败，保留当前选择";
          }
        }
        $notification.post("AI 出口优选", message, summary);
        $done();
      });
    });
  }

  $config.getSubPolicies(groupName, function (text) {
    var items = policyItems(text);
    if (!items.length) {
      log("节点为空，退出");
      $notification.post(
        "AI 落地自动切换",
        "策略组「" + groupName + "」没有可用节点",
        "getSubPolicies 返回：" + String(text || "空").slice(0, 60)
      );
      return $done();
    }
    collectNodes(items, function (nodes) {
      start(nodes);
    });
  });
})();
