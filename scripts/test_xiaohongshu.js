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
  refresh: line.includes("request.header.del"),
  regex: new RegExp(...line.match(/~= \/(.+)\/(i?) (?:then|&&)/).slice(1)),
  keys: [...line.matchAll(/\$\{(\w+)\}/g)].map(m => m[1]).filter(k => k !== "url")
}));
const base = "https://edith.xiaohongshu.com/api/sns/v12/";
function match(url) {
  assert(hosts.includes(new URL(url).hostname));
  const matches = rules.filter(rule => !rule.refresh && rule.regex.test(url));
  assert.equal(matches.length, 1, url);
  return matches[0].keys;
}

let cache;
function execute(path, flags, raw, runtime = {}) {
  const url = base + path + "?next=/search/notes";
  const keys = match(url);
  const calls = [];
  script.runInNewContext({
    $request: { url }, $response: { body: raw },
    $argument: Object.fromEntries(keys.map(k => [k, flags ? flags.includes(k) : defaults[k]])),
    $persistentStore: { read: () => cache, write: s => { cache = s; } },
    ...runtime,
    $done: value => calls.push(value)
  });
  assert.equal(calls.length, 1);
  return calls[0];
}

function run(path, data, flags, raw = JSON.stringify({ data })) {
  const result = execute(path, flags, raw);
  if (!result.body) return data;
  assert.notDeepEqual(flags, [], "all switches off must pass through");
  return JSON.parse(result.body).data;
}

test("plugin bindings, request scope and alternate hosts", () => {
  assert.deepEqual(new Set(rules.flatMap(r => r.keys)), new Set(Object.keys(defaults)));
  for (const [url, key] of [
    ["https://ads-video-al.xhscdn.com/a", "ads"],
    [base+"surprisebox/open", "promos"], [base+"note/guide", "promos"],
    [base+"note/detailfeed/preload", "recommendations"],
    ["https://www.rnote.com/api/sns/v1/ads/resource", "ads"],
    ["https://www.rnote.com/api/marketing/box/trigger", "promos"],
    ["https://ci.rnote.com/system_config/watermark", "media_save"],
    ["https://gslb.xiaohongshu.com/api/httpdns/v1/domains?domains=example", "httpdns_fallback"],
    ["https://gslb.xiaohongshu.com/api/gslb/v1/domainNew", "httpdns_fallback"]
  ]) assert.deepEqual(match(url), key === "httpdns_fallback" ? [key,"save_diagnostics"] : [key]);
  assert(match("https://so.rnote.com/api/sns/v9/search/notes").includes("ads"));
  assert(match("https://rec.rnote.com/api/sns/v6/localfeed").includes("ads"));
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
  ["ads","system_service/splash_config",{ads_groups:[1]},{ads_groups:[]}],
  ["promos","system_service/config",{app_theme:1,store:2},{}],
  ["promos","system_service/config",{splash:1,store:2},{splash:1}],
  ["search_clean","search/banner_list",{items:[1]},{}],
  ["search_clean","search/hot_list",{items:[1]},{items:[]}],
  ["search_clean","search/hint",{hint_words:[1]},{hint_words:[]}],
  ["search_clean","search/trending",{queries:[1]},{queries:[]}],
  ["ads","search/notes",{items:[ad,user]},{items:[user]}],
  ["search_clean","search/notes",{items:[ad,user]},{items:[ad]}],
  ["ads","localfeed",[ad,pic,live],[pic,live]],
  ["commerce","homefeed",[live,goods,pic],[pic]],
  ["commerce","localfeed",[live,goods,pic],[pic]],
  ["recommendations","localfeed",[pic],[{type:"normal"}]],
  ["pictures_only","homefeed",[pic,live],[pic]],
  ["recommendations","followfeed",{items:[friend,user]},{items:[friend]}],
  ["recommendations","recommend/user/follow_recommend",{rec_users:[1]},{rec_users:[]}],
  ["recommendations","user/followings/followfeed",[friend,user],[friend]],
  ["recommendations","note/widgets",{generic:1,other:2},{other:2}],
  ["recommendations","note/feed",[{hash_tag:[{type:"interact_vote"}]}],[{hash_tag:[]}]],
  ["media_save","note/imagefeed",[{note_text_press_options:[]}],[{note_text_press_options:[{key:"copy",extra:""}]}]],
  ["media_save","note/videofeed",[{media_save_config:{disable_save:true}}],[{media_save_config:{disable_save:false,disable_watermark:true}}]],
  ["media_save","note/feed",[{media_save_config:{}}],[{media_save_config:{disable_save:false,disable_watermark:true}}]],
  ["quality","note/feed",[{images_list:[{url:"?imageView2/2/w/800/format/webp"}]}],
    [{images_list:[{url:"?imageView2/2/w/2160/format/webp"}]}]],
  ["media_save","note/comment/list",{comments:[{comment_type:3,red_id:"abc"}]},{comments:[{comment_type:2,red_id:"abc"}]}]
];
for (const [key,path,input,expected] of cases) test(key+" "+path, () => {
  assert.deepEqual(run(path,input,[]),input);
  assert.deepEqual(run(path,input,[key]),expected);
});

test("defaults, malformed and failed responses", () => {
  assert.deepEqual(run("homefeed",[ad,live,goods,pic]),[live,goods,{type:"normal"}]);
  for (const raw of ["", "bad", '{"code":1,"data":[{"ads_info":{}}]}']) {
    assert.equal(run("homefeed",null,undefined,raw),null);
  }
});

test("media matching by kind and ID across pages, comments and cache misses", () => {
  cache = "bad";
  for (const id of ["a","b"]) run("note/videofeed",[{id,video_info_v2:{media:{stream}}}],["media_save"]);
  assert.equal(run("note/video/save",{note_id:"a"},["media_save"]).download_url,clip);
  assert.equal(run("note/video/save",{note_id:"c"},["media_save"]).download_url,undefined);
  assert.equal(run("note/video/save",{note_id:"a"},[]).download_url,undefined);
  const photos = {datas:[{file_id:"a"}]};
  assert.deepEqual(run("note/live_photo/save",photos,["media_save"]),photos);
  run("note/feed",[{note_list:[{images_list:[{live_photo_file_id:"a",live_photo:{media:{stream}}}]}]}],["media_save"]);
  assert.equal(run("note/live_photo/save",photos,["media_save"]).datas[0].url,clip);
  run("note/comment/sub_comments",{comments:[{sub_comments:[{videos:[
    {video_info:"bad"},{video_id:"v",video_info:JSON.stringify({stream})}
  ]}]}]},["media_save"]);
  assert.equal(run("interaction/comment/video/download",{video:{video_id:"v"}},["media_save"]).video.video_url,clip);
});

test("eleven switches, domain fallback and optional IP fallback", () => {
  assert.deepEqual(defaults, {
    ads: true, promos: true, search_clean: true, recommendations: true,
    commerce: false, pictures_only: false, quality: false, media_save: false, httpdns_fallback: false, save_diagnostics: false, disable_quic: true
  });
  const network = plugin.split("[Rule]")[1].split("[Rewrite]")[0].split("\n")
    .filter(line => line && !line.startsWith("#"));
  const fallback = fs.readFileSync(__dirname + "/../plugins/Xiaohongshu-IP-Fallback.lpx", "utf8");
  const endpoints = [
    "117.88.123.99", "119.45.249.52", "101.227.133.99", "81.69.116.86", "1.13.111.59",
    "36.155.184.99", "212.64.115.100", "212.64.115.101", "212.64.115.118",
    "81.69.116.102", "81.69.116.87", "47.97.64.97"
  ];
  assert.deepEqual(network, [
    ...hosts.filter(host => host !== "gslb.xiaohongshu.com").map(host => `AND,((PROTOCOL,QUIC),(DOMAIN,${host})),REJECT`),
  ]);
  assert.deepEqual(fallback.split("\n").filter(line => line && !line.startsWith("#")), [
    "[Rule]",
    ...endpoints.map(ip => `AND,((PROTOCOL,QUIC),(DEST-PORT,443),(IP-CIDR,${ip}/32,no-resolve)),REJECT`)
  ]);
  assert(endpoints.every(ip => !hosts.includes(ip)));
  const config = fs.readFileSync(__dirname + "/../Loon_Auto_Select_Config.lcf", "utf8");
  assert.doesNotMatch(config, /Xiaohongshu-(?:QUIC|IP-Fallback)/);
  assert.match(config, /Xiaohongshu\.lpx, enabled=true/);
});

test("combined defaults keep ordinary notes and leave media untouched", () => {
  const normal = {model_type:"note"};
  assert.deepEqual(run("search/notes",[user,normal,ad]),[normal]);
  assert.deepEqual(run("system_service/config",{app_theme:1,loading_img:1,store:1,splash:1,other:1}),{other:1});
  const note = {media_save_config:{disable_save:true},note_text_press_options:[]};
  assert.deepEqual(run("note/feed",[note]),[note]);
});

test("first image save works directly from feeds and nested detail responses", () => {
  const image = {type:"normal", images_list:[{url:"https://example.org/img"}],
    media_save_config:{disable_save:true,disable_watermark:false},
    function_switch:[{type:"image_download",enable:false,reason:"disabled"}],
    share_info:{function_entries:[{type:"share"}]},user:{red_id:"abc"}};
  for (const path of ["homefeed","localfeed","search/notes","followfeed","user/followings/followfeed",
      "note/feed","note/imagefeed"]) {
    for (const item of [image,{note:image},{note_list:[image]}]) {
      const input = {items:[item]};
      assert.deepEqual(run(path,input,[]),input);
      const result = run(path,input,["media_save"]);
      const row = result.items[0];
      const n = row.note || row.note_list?.[0] || row;
      assert.equal(n.media_save_config.disable_watermark,true,path);
      assert.equal(n.media_save_config.disable_save,false);
      assert.deepEqual(n.function_switch,[{type:"image_download",enable:true}]);
      assert.deepEqual(n.share_info.function_entries,[{type:"image_download"},{type:"share"}]);
      assert.deepEqual(n.user,image.user);
      assert.deepEqual(run(path,result,["media_save"]),result);
    }
  }
});

test("missing image save settings and disabled menu entry", () => {
  const image = {images_list:[{}],
    share_info:{function_entries:[{type:"image_download",enable:false,reason:"disabled"}]}};
  const [n] = run("note/imagefeed",[image],["media_save"]);
  assert.equal(n.media_save_config.disable_watermark,true);
  assert.equal(n.media_save_config.disable_save,false);
  assert.deepEqual(n.function_switch,[{type:"image_download",enable:true}]);
  assert.deepEqual(n.share_info.function_entries,[{type:"image_download",enable:true}]);
  assert.deepEqual(run("homefeed",[live,user],["media_save"]),[live,user]);
});

test("conditional cache refresh only for image detail with media_save", () => {
  const refresh = rules.filter(r => r.refresh);
  assert.equal(refresh.length,1);
  assert.deepEqual(refresh[0].keys,["media_save"]);
  for (const path of ["note/feed","note/imagefeed"]) {
    const url = base.replace(".com/",".com:443/") + path + "?id=1";
    assert(refresh[0].regex.test(url));
    assert(match(url).includes("media_save"));
  }
  for (const path of ["homefeed","note/feed_extra","note/video/save","note/videofeed"])
    assert(!refresh[0].regex.test(base + path));
});

test("unsafe integers survive image edits as exact JSON numbers", () => {
  for (const id of ["123", "9007199254740993", "-9223372036854775808", "18446744073709551615"]) {
    const raw = `{"trace":${id},"data":[{"id":${id},"type":"normal","text":"${id}","media_save_config":{"disable_save":true,"disable_watermark":false},"function_switch":[{"type":"image_download","enable":false}]}]}`;
    const {body} = execute("note/imagefeed", ["media_save"], raw);
    assert(body?.includes(`"trace":${id},`));
    assert(body.includes(`"id":${id},`));
    const n = JSON.parse(body).data[0];
    assert.equal(n.text, id);
    assert.deepEqual(n.media_save_config, {disable_save:false,disable_watermark:true});
    assert.equal(n.function_switch[0].enable, true);
    assert.equal(execute("note/imagefeed", [], raw).body, undefined);
  }
});

test("adjacent large numeric video IDs have distinct stable cache keys", () => {
  cache = undefined;
  for (const id of ["9007199254740992","9007199254740993"]) {
    execute("note/videofeed", ["media_save"], `{"data":[{"id":${id},"video_info_v2":{"media":{"stream":{"h264":[{"master_url":"https://example.org/${id}"}]}}}}]}`);
  }
  for (const id of ["9007199254740992","9007199254740993"]) {
    const {body} = execute("note/video/save", ["media_save"], `{"data":{"note_id":${id}}}`);
    assert.equal(JSON.parse(body).data.download_url, "https://example.org/" + id);
  }
});

test("diagnostics expire, exclude payload data and report lossless parsing fallback", () => {
  const raw = '{"trace":9007199254740993,"data":[{"type":"normal","text":"private"}]}';
  const writes = {};
  const runtime = {$persistentStore:{
    read: key => key === "chale.xhs.probe.until" ? String(Date.now()+60000) : null,
    write: (value,key) => { writes[key] = JSON.parse(value); }
  }};
  const key = "chale.xhs.probe.detail";
  assert(execute("note/feed",["media_save"],raw,runtime).body);
  assert.deepEqual(writes[key], {stage:"modified",largeNumbers:1,images:1,save:true});
  const legacy = {parse: (body, fn) => JSON.parse(body,(k,v)=>fn(k,v)), stringify:JSON.stringify};
  assert.equal(execute("note/feed",["media_save"],raw,{...runtime,JSON:legacy}).body,undefined);
  assert.equal(writes[key].stage,"unsupported");
  runtime.$persistentStore.read = () => "1";
  delete writes[key];
  assert(execute("note/feed",["media_save"],raw,runtime).body);
  assert.deepEqual(writes,{});
});

test("boolean strings do not enable disabled switches", () => {
  const raw = '{"data":[{"type":"normal"}]}';
  for (const media_save of ["true","false"]) {
    const {body} = execute("note/imagefeed", undefined, raw, {$argument:{media_save,quality:"false"}});
    assert.equal(!!body,media_save === "true");
  }
});

test("optional domestic QUIC fallback is separate and limited to port 443", () => {
  const name = "CN-IP-QUIC-Fallback.lpx";
  const fallback = fs.readFileSync(__dirname + "/../plugins/" + name, "utf8");
  assert.deepEqual(fallback.split(/\r?\n/).filter(line => line && !line.startsWith("#")), [
    "[Rule]", "AND,((PROTOCOL,QUIC),(DEST-PORT,443),(GEOIP,CN,no-resolve)),REJECT"
  ]);
  assert(!fs.readFileSync(__dirname + "/../Loon_Auto_Select_Config.lcf", "utf8").includes(name));
  assert(!plugin.includes("GEOIP,CN"));
});

test("local diagnostics never opt into saving, disclose content or change the response", () => {
  const messages = [], store = {};
  const runtime = {
    $notification:{post:(...args)=>messages.push(args)},
    $persistentStore:{read:k=>store[k], write:(v,k)=>{store[k]=v;}}
  };
  const raw='{"data":[{"type":"normal","id":"private-id","text":"private-text"}]}';
  const expected=execute("note/imagefeed",["media_save"],raw,runtime);
  assert.equal(messages.length,0);
  for (const route of ["note/imagefeed","note/imagefeed","homefeed"]) {
    assert.equal(execute(route,["media_save","save_diagnostics"],raw,runtime).body,expected.body);
  }
  assert.equal(messages.length,2);
  assert.match(messages[0][2],/已改写.*保存开关开.*1 条/);
  store["chale.xhs.notice.detail"]="0";
  assert(!execute("note/imagefeed",["save_diagnostics"],raw,runtime).body);
  assert.match(messages[2][2],/保存开关关/);
  assert.doesNotMatch(JSON.stringify([store,messages]),/private|https?:/);
  runtime.$notification.post=()=>{throw Error("denied");};
  store["chale.xhs.notice.detail"]="0";
  assert.equal(execute("note/imagefeed",["media_save","save_diagnostics"],raw,runtime).body,expected.body);
});

test("iOS startup rewrite changes only the leading QUIC enabled flag", () => {
  const rule = plugin.split("\n").find(line => line.includes("ios_crn_quic_param"));
  assert(rule.startsWith("response if ${disable_quic} == true && "));
  assert(rule.includes("&& ${response.status} == 200 then response.body.replace("));
  const path = base.replace("v12/", "v1/") + "system/switch_config";
  for (const url of [path,path+"?version=1",path.replace(".com/",".com:443/")])
    assert.deepEqual(match(url),["disable_quic"]);
  for (const url of [path+"_other",path.replace("edith.","www."),path.replace("v1/","v2/"),
    path.replace("https:","http:"),path.replace(".com/",".com.example/")])
    assert(!rules.some(r=>r.regex.test(url)));
  const [,pattern,repl] = rule.match(/body\.replace\(\/(.+)\/, "([^"]+)"\)$/);
  const rewrite = body => body.replace(new RegExp(pattern),repl);
  for (const indent of [0,4]) {
    const make = enabled => JSON.stringify({data:{configs:{
      unrelated:'{"enabled":true}',ios_crn_quic_param:JSON.stringify({enabled,xhs_host_conf:{enabled:true}},null,indent)
    }}},null,indent);
    assert.equal(rewrite(make(true)),make(false));
    assert.equal(rewrite(make(false)),make(false));
  }
  for (const value of [{enabled:true},'{"other":{"enabled":true}}','{"enabled":"true"}',null]) {
    const raw = JSON.stringify({ios_crn_quic_param:value});
    assert.equal(rewrite(raw),raw);
  }
});
