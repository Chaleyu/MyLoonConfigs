// Loon response script. Interface references and defaults are in README.md.
(() => {
  const args = typeof $argument === "object" && $argument || {};
  const opt = {};
  for (const k of Object.keys(args)) opt[k] = args[k] === true || args[k] === "true";
  const diagnostics = opt.save_diagnostics;
  delete opt.save_diagnostics;
  let largeNumbers = 0, images = 0, stage = "inactive", group = "other";
  const list = value => Array.isArray(value) ? value : [];
  const object = value => value && typeof value === "object" && !Array.isArray(value);
  const ad = x => !!(x?.ads_info || x?.ad_info || x?.is_ad === true ||
    ["ad", "ads", "advertisement"].includes(x?.model_type));

  // Keep only recent media URLs, never full notes, comments or user profiles.
  const key = "chale.xhs.media.v1";
  let cache, dirty = false;
  function media() {
    if (!cache) {
      try { cache = list(JSON.parse($persistentStore.read(key))); }
      catch { cache = []; }
      cache = cache.filter(row => row?.expires > Date.now());
    }
    return cache;
  }

  // Raw JSON values are objects. Use their exact digits across cache reads.
  function mediaId(id) {
    return JSON.isRawJSON?.(id) ? id.rawJSON : id;
  }

  function remember(kind, id, stream) {
    id = mediaId(id);
    if (!id || !stream) return;
    const best = [...list(stream.h265), ...list(stream.h264)]
      .filter(s => /^https?:\/\//i.test(s?.master_url))
      .sort((a, b) => (b.width * b.height - a.width * a.height) ||
        (b.avg_bitrate || b.video_bitrate || 0) - (a.avg_bitrate || a.video_bitrate || 0))[0];
    if (!best) return;
    cache = media().filter(row => row.kind !== kind || row.id !== id);
    cache.unshift({ kind, id, url: best.master_url, expires: Date.now() + 900000 });
    cache.length = Math.min(cache.length, 80);
    dirty = true;
  }

  function lookup(kind, id) {
    id = mediaId(id);
    return id && media().find(row => row.kind === kind && row.id === id)?.url;
  }

  function comment(c) {
    if (!object(c)) return;
    if (opt.media_save) {
      if (c.comment_type === 3) c.comment_type = 2;
      if (c.media_source_type === 1) c.media_source_type = 0;
      for (const item of [...list(c.pictures), ...list(c.videos)]) {
        let info = item?.video_info;
        if (typeof info === "string") {
          try { info = JSON.parse(info); } catch { continue; }
        }
        remember("comment", item?.video_id, info?.stream);
      }
    }
    list(c.sub_comments).forEach(comment);
  }

  function enhance(image) {
    if (!object(image)) return;
    for (const field of Object.keys(image)) {
      if (/^url/.test(field) && typeof image[field] === "string") {
        image[field] = image[field].replace(/(imageView2\/2\/[wh]\/)(\d+)(?=\/format)/g,
          (_, prefix, size) => prefix + Math.max(2160, Number(size)));
      }
    }
    list(image.info_list).forEach(enhance);
  }

  function note(n, video) {
    if (!object(n)) return;
    if (opt.media_save) {
      const isVideo = video || n.type === "video" || !!n.video_info_v2;
      const isImage = !isVideo && (n.type === "normal" || list(n.images_list).length > 0 ||
        list(n.function_switch).some(x => x?.type === "image_download"));
      if (isImage) {
        images++;
        if (n.media_save_config == null) n.media_save_config = {};
        if (n.function_switch == null) n.function_switch = [];
      }
      const config = n.media_save_config;
      if (object(config)) {
        config.disable_watermark = true;
        config.disable_save = false;
      }
      remember("note", n.id || n.note_id, n.video_info_v2?.media?.stream);
      const type = isVideo ? "video_download" : isImage ? "image_download" : null;
      for (const entries of [n.function_switch, n.share_info?.function_entries]) {
        if (!Array.isArray(entries)) continue;
        for (const item of entries) {
          if (["image_download", "video_download"].includes(item?.type)) {
            if (entries === n.function_switch || "enable" in item) item.enable = true;
            delete item.reason;
          }
        }
        if (type && !entries.some(x => x?.type === type)) {
          if (entries === n.function_switch) entries.push({ type, enable: true });
          else entries.unshift({ type });
        }
      }
    }
    const actions = n.note_text_press_options;
    if (opt.media_save && Array.isArray(actions) && !actions.some(x => x?.key === "copy")) {
      actions.push({ key: "copy", extra: "" });
    }
    if (opt.recommendations && Array.isArray(n.hash_tag)) n.hash_tag = n.hash_tag.filter(x => x?.type !== "interact_vote");
    for (const image of list(n.images_list)) {
      if (opt.quality) enhance(image);
      if (opt.media_save) remember("photo", image?.live_photo_file_id, image?.live_photo?.media?.stream);
    }
  }

  function notes(data, video = false) {
    const rows = Array.isArray(data) ? data : Array.isArray(data.items) ? data.items : [data];
    for (const row of rows) {
      if (!object(row)) continue;
      if (Array.isArray(row.note_list)) row.note_list.forEach(n => note(n, video));
      else note(row.note ?? row, video);
    }
  }

  function edit(obj, path) {
    const d = obj.data;
    function filter(keep) {
      if (Array.isArray(d)) obj.data = d.filter(keep);
      else if (Array.isArray(d.items)) d.items = d.items.filter(keep);
    }
    switch (path) {
      case "system_service/config":
        if (opt.ads) delete d.splash;
        if (opt.promos) {
          delete d.app_theme;
          delete d.loading_img;
          delete d.store;
        }
        break;
      case "system_service/splash_config":
        if (opt.ads && Array.isArray(d.ads_groups)) d.ads_groups = [];
        break;
      case "search/banner_list":
        if (opt.search_clean) obj.data = {};
        break;
      case "search/hot_list":
        if (opt.search_clean && Array.isArray(d.items)) d.items = [];
        break;
      case "search/hint":
        if (opt.search_clean && Array.isArray(d.hint_words)) d.hint_words = [];
        break;
      case "search/trending":
        if (opt.search_clean) {
          if (Array.isArray(d.queries)) d.queries = [];
          if (d.hint_word) d.hint_word = {};
        }
        break;
      case "search/notes":
        filter(x => !(opt.ads && ad(x)) && (!opt.search_clean || x?.model_type === "note"));
        break;
      case "homefeed":
      case "localfeed":
        filter(x => {
          if (opt.ads && ad(x)) return false;
          if (opt.commerce && ["live", "live_v2"].includes(x?.model_type)) return false;
          if (opt.commerce && (x?.card_icon || list(x?.note_attributes).includes("goods"))) return false;
          if (opt.pictures_only && x?.type !== "normal") return false;
          if (opt.recommendations && x) delete x.related_ques;
          return true;
        });
        break;
      case "followfeed":
      case "user/followings/followfeed":
        filter(x => !(opt.ads && ad(x)) && !(opt.recommendations && x?.recommend_reason === "recommend_user") &&
          !(opt.recommendations && path !== "followfeed" && x?.recommend_reason !== "friend_post"));
        break;
      case "recommend/user/follow_recommend":
        if (opt.recommendations && Array.isArray(d.rec_users)) d.rec_users = [];
        break;
      case "note/widgets":
        if (opt.recommendations) for (const field of ["cooperate_binds", "generic", "note_next_step", "widget_list"]) delete d[field];
        break;
      case "note/feed":
      case "note/imagefeed":
      case "note/videofeed":
        notes(d, path === "note/videofeed");
        break;
      case "note/video/save":
        if (opt.media_save) d.download_url = lookup("note", d.note_id) || d.download_url;
        if (opt.media_save && d.disable && d.download_url) {
          delete d.disable;
          delete d.msg;
          d.status = 2;
        }
        break;
      case "note/live_photo/save":
        if (opt.media_save) for (const row of list(d.datas)) {
          const url = lookup("photo", row?.file_id);
          if (url) row.url = url;
        }
        break;
      case "note/comment/list":
      case "note/comment/sub_comments":
        list(d.comments).forEach(comment);
        list(d.sub_comments).forEach(comment);
        break;
      case "interaction/comment/video/download":
        if (opt.media_save && d.video) d.video.video_url = lookup("comment", d.video.video_id) || d.video.video_url;
        break;
    }
  }

  function run() {
    const path = $request.url.split(/[?#]/)[0].match(/\/api\/sns\/v\d+\/(.+?)\/?$/i)?.[1];
    if (!path) return {};
    const route = path.toLowerCase();
    if (["note/feed", "note/imagefeed"].includes(route)) group = "detail";
    else if (["homefeed", "localfeed", "search/notes", "followfeed",
        "user/followings/followfeed"].includes(route)) group = "feed";
    if (!Object.values(opt).includes(true) || !$response.body || $response.status >= 400) return {};
    stage = "parse";
    const obj = JSON.parse($response.body, (_, value, context) => {
      if (typeof value !== "number" || Math.abs(value) <= Number.MAX_SAFE_INTEGER) return value;
      largeNumbers++;
      // Only the original token can be emitted without rounding. Fail closed on older engines.
      if (!context?.source || !JSON.rawJSON) {
        stage = "unsupported";
        throw Error("lossless number parsing unavailable");
      }
      return JSON.rawJSON(context.source);
    });
    stage = "invalid_response";
    if (!obj?.data || typeof obj.data !== "object" || obj.success === false ||
        (obj.code != null && Number(obj.code) !== 0)) return {};
    stage = "edit";
    const before = JSON.stringify(obj);
    edit(obj, route);
    if (opt.media_save && group === "feed") notes(obj.data);
    if (dirty) {
      try { $persistentStore.write(JSON.stringify(cache), key); } catch {}
    }
    const body = JSON.stringify(obj);
    stage = before === body ? "unchanged" : "modified";
    return before === body ? {} : { body };
  }

  let result = {};
  try { result = run(); } catch {}
  // Opt-in, time-limited counters only. Never store a URL, ID or response here.
  try {
    const key = "chale.xhs.probe.";
    if (Number($persistentStore.read(key + "until")) > Date.now()) {
      $persistentStore.write(JSON.stringify({stage, largeNumbers, images, save: !!opt.media_save}), key + group);
    }
  } catch {}
  try {
    if (diagnostics && group !== "other") {
      const key = "chale.xhs.notice." + group;
      const now = Date.now();
      if (!(Number($persistentStore.read(key)) > now)) {
        const label = {modified:"已改写", unchanged:"无需改写", parse:"解析失败", unsupported:"大整数不兼容",
          invalid_response:"响应异常", edit:"处理异常", inactive:"未处理"}[stage];
        $notification.post("小红书保存诊断", group === "detail" ? "笔记详情" : "信息流",
          `${label}，保存开关${opt.media_save ? "开" : "关"}，识别图文 ${images} 条`);
        $persistentStore.write(String(now + 90000), key);
      }
    }
  } catch {}
  $done(result);
})();
