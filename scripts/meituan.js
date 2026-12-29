// Loon switches for the tab and feed filters documented in README.md.
(() => {
  const opt = typeof $argument === "object" && $argument || {};
  const enabled = key => opt[key] !== false && opt[key] !== "false";
  const path = $request.url.split("?")[0];
  let body;
  try { body = JSON.parse($response.body); }
  catch { return $done({}); }

  if (path.includes("/aggroup/indexTab")) {
    const tabs = body?.data?.resource?.tabArea;
    if (!Array.isArray(tabs)) return $done({});
    // Avoid modifying partial or unfamiliar navigation layouts.
    if (!["homepage", "mine"].every(name => tabs.some(t => t?.tabName === name)))
      return $done({});
    const kept = tabs.filter(t =>
      !(t?.tabName === "video" && enabled("hide_video")) &&
      !(t?.tabName === "xiaotuan" && enabled("hide_xiaotuan")));
    if (kept.length === tabs.length) return $done({});
    body.data.resource.tabArea = kept;
  } else if (path.includes("/usercenter/display")) {
    if (!enabled("hide_mine") || !Array.isArray(body?.children)) return $done({});
    const kept = body.children.filter(c => c?.name !== "mine_cross_recommend");
    if (kept.length === body.children.length) return $done({});
    body.children = kept;
  } else {
    const key = path.endsWith("/gwc_feed1_2265") ? "hide_cart" :
      path.endsWith("/personalcenter_2154") ? "hide_mine" : null;
    if (!key || !enabled(key) || !Array.isArray(body?.data)) return $done({});
    body.data = [];
    body.bottom = true;
    if (!body.ext || typeof body.ext !== "object" || Array.isArray(body.ext)) body.ext = {};
    body.ext.forbidByExp = true;
  }
  $done({body: JSON.stringify(body)});
})();
