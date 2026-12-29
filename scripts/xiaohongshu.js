// Loon response script. Interface references and defaults are in README.md.
(() => {
  const opt = typeof $argument === "object" && $argument || {};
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

  function remember(kind, id, stream) {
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
    return id && media().find(row => row.kind === kind && row.id === id)?.url;
  }

  function comment(c) {
    if (!object(c)) return;
    if (opt.stickers) {
      if (c.comment_type === 3) c.comment_type = 2;
      if (c.media_source_type === 1) c.media_source_type = 0;
    }
    if (opt.comment_video) {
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
    const config = n.media_save_config;
    if (opt.watermark) {
      if (object(config)) config.disable_watermark = true;
      remember("note", n.id || n.note_id, n.video_info_v2?.media?.stream);
    }
    if (opt.save) {
      if (object(config)) config.disable_save = false;
      for (const item of list(n.function_switch)) {
        if (["image_download", "video_download"].includes(item?.type)) {
          item.enable = true;
          delete item.reason;
        }
      }
      const entries = n.share_info?.function_entries;
      if ((video || n.video_info_v2) && Array.isArray(entries) &&
          !entries.some(x => x?.type === "video_download")) entries.push({ type: "video_download" });
    }
    const actions = n.note_text_press_options;
    if (opt.copy_text && Array.isArray(actions) && !actions.some(x => x?.key === "copy")) {
      actions.push({ key: "copy", extra: "" });
    }
    if (opt.vote && Array.isArray(n.hash_tag)) n.hash_tag = n.hash_tag.filter(x => x?.type !== "interact_vote");
    for (const image of list(n.images_list)) {
      if (opt.quality) enhance(image);
      if (opt.photo) remember("photo", image?.live_photo_file_id, image?.live_photo?.media?.stream);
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
        if (opt.splash) delete d.splash;
        if (opt.theme) { delete d.app_theme; delete d.loading_img; }
        if (opt.store) delete d.store;
        break;
      case "system_service/splash_config":
        if (opt.splash && Array.isArray(d.ads_groups)) d.ads_groups = [];
        break;
      case "search/banner_list":
        if (opt.banner) obj.data = {};
        break;
      case "search/hot_list":
        if (opt.hot && Array.isArray(d.items)) d.items = [];
        break;
      case "search/hint":
        if (opt.hint && Array.isArray(d.hint_words)) d.hint_words = [];
        break;
      case "search/trending":
        if (opt.trending) {
          if (Array.isArray(d.queries)) d.queries = [];
          if (d.hint_word) d.hint_word = {};
        }
        break;
      case "search/notes":
        filter(x => !(opt.search_ads && ad(x)) && (!opt.notes_only || x?.model_type === "note"));
        break;
      case "homefeed":
      case "localfeed":
        filter(x => {
          if (opt.feed_ads && ad(x)) return false;
          if (opt.live && ["live", "live_v2"].includes(x?.model_type)) return false;
          if (opt.goods && (x?.card_icon || list(x?.note_attributes).includes("goods"))) return false;
          if (opt.pictures_only && x?.type !== "normal") return false;
          if (opt.questions && x) delete x.related_ques;
          return true;
        });
        break;
      case "followfeed":
      case "user/followings/followfeed":
        filter(x => !(opt.feed_ads && ad(x)) && !(opt.follow && x?.recommend_reason === "recommend_user") &&
          !(opt.friends && path !== "followfeed" && x?.recommend_reason !== "friend_post"));
        break;
      case "recommend/user/follow_recommend":
        if (opt.follow && Array.isArray(d.rec_users)) d.rec_users = [];
        break;
      case "note/widgets":
        if (opt.widgets) for (const field of ["cooperate_binds", "generic", "note_next_step", "widget_list"]) delete d[field];
        break;
      case "note/feed":
      case "note/imagefeed":
      case "note/videofeed":
        for (const group of Array.isArray(d) ? d : [d]) {
          for (const n of Array.isArray(group?.note_list) ? group.note_list : [group]) {
            note(n, path === "note/videofeed");
          }
        }
        break;
      case "note/video/save":
        if (opt.watermark) d.download_url = lookup("note", d.note_id) || d.download_url;
        if (opt.save && d.disable && d.download_url) {
          delete d.disable;
          delete d.msg;
          d.status = 2;
        }
        break;
      case "note/live_photo/save":
        if (opt.photo) for (const row of list(d.datas)) {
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
        if (opt.comment_video && d.video) d.video.video_url = lookup("comment", d.video.video_id) || d.video.video_url;
        break;
    }
  }

  function run() {
    if (!Object.values(opt).includes(true) || !$response.body || $response.status >= 400) return {};
    const path = $request.url.split(/[?#]/)[0].match(/\/api\/sns\/v\d+\/(.+?)\/?$/i)?.[1];
    if (!path) return {};
    const obj = JSON.parse($response.body, (_, value) => {
      // Re-serializing an unsafe numeric ID can silently change it.
      if (Number.isInteger(value) && !Number.isSafeInteger(value)) throw Error("unsafe integer");
      return value;
    });
    if (!obj?.data || typeof obj.data !== "object" || obj.success === false ||
        (obj.code != null && Number(obj.code) !== 0)) return {};
    const before = JSON.stringify(obj);
    edit(obj, path.toLowerCase());
    if (dirty) {
      try { $persistentStore.write(JSON.stringify(cache), key); } catch {}
    }
    const body = JSON.stringify(obj);
    return before === body ? {} : { body };
  }

  let result = {};
  try { result = run(); } catch {}
  $done(result);
})();
