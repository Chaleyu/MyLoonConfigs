// Only the five API hosts already handled by Xiaohongshu.lpx. No IP-based rules.
(() => {
  const target = /^(?:edith|www|rec|so|ci)\.xiaohongshu\.com$/i;
  const endpoint = /^https:\/\/gslb\.xiaohongshu\.com(?::443)?\/api\/(httpdns\/v1\/domains|gslb\/v1\/domainNew)(?:\?|$)/;
  const addressList = v => v === null || (Array.isArray(v) && v.every(s => typeof s === "string"));

  function rewrite() {
    const match = endpoint.exec($request.url);
    if (!match || Number($response.status) !== 200 || !$response.body) return {};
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
  $done(result);
})();
