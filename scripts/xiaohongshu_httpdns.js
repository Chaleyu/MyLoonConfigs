// Only the five API hosts already handled by Xiaohongshu.lpx. No IP-based rules.
(() => {
  const target = /^(?:edith|www|rec|so|ci)\.xiaohongshu\.com$/i;
  const endpoint = /^https:\/\/gslb\.xiaohongshu\.com(?::443)?\/api\/(httpdns\/v1\/domains|gslb\/v1\/domainNew)(?:\?|$)/;
  const addressList = v => v === null || (Array.isArray(v) && v.every(s => typeof s === "string"));

  let service, removed = 0;
  function rewrite() {
    const match = endpoint.exec($request.url);
    if (!match || Number($response.status) !== 200 || !$response.body) return {};
    service = match[1].startsWith("httpdns/") ? "HTTPDNS" : "GSLB";
    const payload = JSON.parse($response.body, (_, value) => {
      // Avoid rounding an unrelated identifier on reserialization.
      if (typeof value === "number" && (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER)) {
        throw Error("unsafe number");
      }
      return value;
    });
    if (payload?.success !== true || payload.code !== 0 || !Array.isArray(payload.data)) return {};

    let changed = false;
    for (const row of payload.data) {
      if (typeof row?.domain !== "string" || !target.test(row.domain)) continue;
      // domainNew also supports path-specific routing. Leave unfamiliar variants alone.
      if (row.paths != null && (!Array.isArray(row.paths) || row.paths.length)) continue;
      const pool = match[1] === "gslb/v1/domainNew" ? row.default_value : row;
      if (!pool || !addressList(pool.ip) || !addressList(pool.backup_ip)) continue;
      for (const key of ["ip", "backup_ip"]) {
        if (pool[key]?.length) {
          removed += pool[key].length;
          pool[key] = [];
          changed = true;
        }
      }
      if (row["if-speedtest"] === true) {
        row["if-speedtest"] = false;
        changed = true;
      }
    }
    return changed ? {body: JSON.stringify(payload)} : {};
  }

  let result = {};
  try { result = rewrite(); } catch {}
  try {
    const enabled = typeof $argument === "object" && $argument?.save_diagnostics;
    if (service && (enabled === true || enabled === "true")) {
      const key = "chale.xhs.notice." + service;
      const now = Date.now();
      if (!(Number($persistentStore.read(key)) > now)) {
        $notification.post("小红书保存诊断", service, result.body ? `已改写，清空 ${removed} 个地址项` : "脚本已执行，未改写");
        $persistentStore.write(String(now + 90000), key);
      }
    }
  } catch {}
  $done(result);
})();
