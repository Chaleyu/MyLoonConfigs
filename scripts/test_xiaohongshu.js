const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const plugin = fs.readFileSync(__dirname + "/../plugins/Xiaohongshu.lpx", "utf8");
const script = new vm.Script(fs.readFileSync(__dirname + "/xiaohongshu.js", "utf8"));
const defaults = Object.fromEntries([...plugin.matchAll(/^(\w+) = switch,(true|false),type=boolean,/gm)]
  .map(([, name, value]) => [name, value === "true"]));
const hosts = plugin.split("hostname = ")[1].trim().split(", ");
const rules = plugin.split("\n").filter(line => /^(request|response) if/.test(line)).map(line => ({
  regex: new RegExp(line.match(/~= \/(.+)\/i then/)[1], "i"),
  keys: [...line.matchAll(/\$\{(\w+)\}/g)].map(m => m[1]).filter(k => k !== "url")
}));
const base = "https://edith.xiaohongshu.com/api/sns/v12/";
function match(url) {
  assert(hosts.includes(new URL(url).hostname));
  const matches = rules.filter(rule => rule.regex.test(url));
  assert.equal(matches.length, 1, url);
  return matches[0].keys;
}

let cache;
function run(path, data, flags, raw = JSON.stringify({ data })) {
  const url = base + path + "?next=/search/notes";
  const keys = match(url);
  const calls = [];
  script.runInNewContext({
    $request: { url }, $response: { body: raw },
    $argument: Object.fromEntries(keys.map(k => [k, flags ? flags.includes(k) : defaults[k]])),
    $persistentStore: { read: () => cache, write: s => { cache = s; } },
    $done: value => calls.push(value)
  });
  assert.equal(calls.length, 1);
  if (!calls[0].body) return data;
  assert.notDeepEqual(flags, [], "all switches off must pass through");
  return JSON.parse(calls[0].body).data;
}

test("plugin bindings, request scope and alternate hosts", () => {
  assert.deepEqual(new Set(rules.flatMap(r => r.keys)), new Set(Object.keys(defaults)));
  for (const [url, key] of [
    ["https://ads-video-al.xhscdn.com/a", "ad_hosts"],
    [base+"surprisebox/open", "box"], [base+"note/guide", "guide"],
    [base+"note/detailfeed/preload", "preload"],
    ["https://www.rnote.com/api/sns/v1/ads/resource", "resources"],
    ["https://www.rnote.com/api/marketing/box/trigger", "box"],
    ["https://ci.rnote.com/system_config/watermark", "comment_image"]
  ]) assert.deepEqual(match(url), [key]);
  assert(match("https://so.rnote.com/api/sns/v9/search/notes").includes("search_ads"));
  assert(match("https://rec.rnote.com/api/sns/v6/localfeed").includes("feed_ads"));
  for (const url of [base+"note/feed_extra", base+"other?url=/homefeed", base.replace(".com/", ".com.example/")+"homefeed"]) {
    assert(!rules.some(r => r.regex.test(url)));
  }
});

const ad = { ads_info: {}, model_type: "note" };
const live = { model_type: "live_v2" };
const goods = { note_attributes: ["goods"] };
const pic = { type: "normal", related_ques: [1] };
const user = { model_type: "user", recommend_reason: "recommend_user" };
const friend = { recommend_reason: "friend_post" };
const stream = { h264: [{ master_url: "https://example.org/clip" }] };
const clip = stream.h264[0].master_url;
const cases = [
  ["splash","system_service/splash_config",{ads_groups:[1]},{ads_groups:[]}],
  ["theme","system_service/config",{app_theme:1,store:2},{store:2}],
  ["store","system_service/config",{splash:1,store:2},{splash:1}],
  ["banner","search/banner_list",{items:[1]},{}],
  ["hot","search/hot_list",{items:[1]},{items:[]}],
  ["hint","search/hint",{hint_words:[1]},{hint_words:[]}],
  ["trending","search/trending",{queries:[1]},{queries:[]}],
  ["search_ads","search/notes",{items:[ad,user]},{items:[user]}],
  ["notes_only","search/notes",{items:[ad,user]},{items:[ad]}],
  ["feed_ads","localfeed",[ad,pic,live],[pic,live]],
  ["live","homefeed",[live,goods],[goods]],
  ["goods","homefeed",[live,goods],[live]],
  ["questions","localfeed",[pic],[{type:"normal"}]],
  ["pictures_only","homefeed",[pic,live],[pic]],
  ["follow","followfeed",{items:[friend,user]},{items:[friend]}],
  ["follow","recommend/user/follow_recommend",{rec_users:[1]},{rec_users:[]}],
  ["friends","user/followings/followfeed",[friend,user],[friend]],
  ["widgets","note/widgets",{generic:1,other:2},{other:2}],
  ["vote","note/feed",[{hash_tag:[{type:"interact_vote"}]}],[{hash_tag:[]}]],
  ["copy_text","note/imagefeed",[{note_text_press_options:[]}],[{note_text_press_options:[{key:"copy",extra:""}]}]],
  ["save","note/videofeed",[{media_save_config:{disable_save:true}}],[{media_save_config:{disable_save:false}}]],
  ["watermark","note/feed",[{media_save_config:{}}],[{media_save_config:{disable_watermark:true}}]],
  ["quality","note/feed",[{images_list:[{url:"?imageView2/2/w/800/format/webp"}]}],
    [{images_list:[{url:"?imageView2/2/w/2160/format/webp"}]}]],
  ["stickers","note/comment/list",{comments:[{comment_type:3,red_id:"abc"}]},{comments:[{comment_type:2,red_id:"abc"}]}]
];
for (const [key,path,input,expected] of cases) test(key+" "+path, () => {
  assert.deepEqual(run(path,input,[]),input);
  assert.deepEqual(run(path,input,[key]),expected);
});

test("defaults, malformed and failed responses", () => {
  assert.deepEqual(run("homefeed",[ad,live,goods,pic]),[live,goods,pic]);
  for (const raw of ["", "bad", '{"code":1,"data":[{"ads_info":{}}]}', '{"data":[{"ads_info":{},"id":9007199254740993}]}']) {
    assert.equal(run("homefeed",null,undefined,raw),null);
  }
});

test("media matching by kind and ID across pages, comments and cache misses", () => {
  cache = "bad";
  for (const id of ["a","b"]) run("note/videofeed",[{id,video_info_v2:{media:{stream}}}],["watermark"]);
  assert.equal(run("note/video/save",{note_id:"a"},["watermark"]).download_url,clip);
  assert.equal(run("note/video/save",{note_id:"c"},["watermark"]).download_url,undefined);
  assert.equal(run("note/video/save",{note_id:"a"},[]).download_url,undefined);
  const photos = {datas:[{file_id:"a"}]};
  assert.deepEqual(run("note/live_photo/save",photos,["photo"]),photos);
  run("note/feed",[{note_list:[{images_list:[{live_photo_file_id:"a",live_photo:{media:{stream}}}]}]}],["photo"]);
  assert.equal(run("note/live_photo/save",photos,["photo"]).datas[0].url,clip);
  run("note/comment/sub_comments",{comments:[{sub_comments:[{videos:[
    {video_info:"bad"},{video_id:"v",video_info:JSON.stringify({stream})}
  ]}]}]},["comment_video"]);
  assert.equal(run("interaction/comment/video/download",{video:{video_id:"v"}},["comment_video"]).video.video_url,clip);
});
