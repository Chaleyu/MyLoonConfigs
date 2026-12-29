const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const read = file => fs.readFileSync(__dirname + "/" + file, "utf8");
const script = new vm.Script(read("xiaohongshu_httpdns.js"));
const plugin = read("../plugins/Xiaohongshu-HTTPDNS.lpx");
const main = read("../plugins/Xiaohongshu.lpx");
const gate = "${httpdns_fallback} == true && ";
const rule = main.split("\n").find(line => line.includes("xiaohongshu_httpdns.js"));
const match = new RegExp(rule.match(/~= \/(.+)\/ &&/)[1]);
const base = "https://gslb.xiaohongshu.com";
const dns = base + "/api/httpdns/v1/domains";
const gslb = base + "/api/gslb/v1/domainNew";
const pool = {ip:["192.0.2.1","2001:db8::1"],backup_ip:["192.0.2.2"],ttl:300};
const row = {domain:"edith.xiaohongshu.com",...pool,"if-speedtest":true};
const ok = data => ({success:true,code:0,data});

function run(url, payload, status = 200, runtime = {}) {
  const calls = [];
  const body = typeof payload === "string" ? payload : JSON.stringify(payload);
  script.runInNewContext({$request:{url},$response:{status,body},...runtime,$done:r=>calls.push(r)});
  assert.equal(calls.length,1);
  return calls[0].body && JSON.parse(calls[0].body);
}

test("main plugin gates only the legacy HTTPDNS response rule, independently of media_save", () => {
  assert(main.includes("httpdns_fallback = switch,false,type=boolean,"));
  assert.equal(main.split("${httpdns_fallback}").length, 2);
  assert(rule.startsWith("response if " + gate));
  assert(rule.includes('xiaohongshu_httpdns.js?v=diag1", {${save_diagnostics}}'));
  assert.equal(rule.replace(gate,"").replace('?v=diag1", {${save_diagnostics}}','"'),plugin.split("\n").find(line => line.startsWith("response if ")));
  assert(main.split("hostname = ")[1].trim().split(", ").includes("gslb.xiaohongshu.com"));
});

test("HTTPDNS rewrite only touches the two exact HTTPS paths", () => {
  assert.deepEqual(plugin.match(/^\[.*\]$/gm), ["[Script]","[Mitm]"]);
  assert.equal(plugin.split("hostname = ")[1].trim(),"gslb.xiaohongshu.com");
  assert.match(plugin,/response\.status\} == 200 then script\(".*\/scripts\/xiaohongshu_httpdns\.js"\)/);
  assert(!read("../Loon_Auto_Select_Config.lcf").includes("Xiaohongshu-HTTPDNS"));
  for (const url of [dns,gslb,dns+"?domains=www",gslb.replace(".com/",".com:443/")]) assert(match.test(url));
  for (const url of [dns+"x",gslb+"/other",dns.replace("https:","http:"),dns.replace(".com/",".com.example/"),
    dns.replace("gslb.","edith."),base+"/?url="+dns,dns.replace("v1","v2")]) {
    assert(!match.test(url));
    assert.equal(run(url,ok([row])),undefined);
  }
});

test("mixed HTTPDNS responses preserve unrelated entries, TTL and metadata", () => {
  const targets = ["edith","rec","www","so","ci"].map(host=>({...row,domain:host+".xiaohongshu.com"}));
  const other = ["search.xiaohongshu.com","mall.xiaohongshu.com","www.example.org",
    "edith.xiaohongshu.com.example.org","sub.edith.xiaohongshu.com"].map(domain=>({...row,domain}));
  const payload = {...ok([...targets,...other]),client_info:{platform:"test"}};
  const out = run(dns+"?domains=edith.xiaohongshu.com",payload);
  assert.deepEqual(out,{...payload,data:[...targets.map(r=>({...r,ip:[],backup_ip:[],"if-speedtest":false})),...other]});
  assert.equal(run(dns,out),undefined);
  assert.equal(run(dns,ok(other)),undefined);
});

test("GSLB changes nested defaults only, including null primary pools", () => {
  const input = {domain:row.domain,paths:[],ttl:600,default_value:{...pool,ip:null},"if-speedtest":true};
  const out = run(gslb,ok([input]));
  assert.deepEqual(out,ok([{...input,"if-speedtest":false,default_value:{...pool,ip:null,backup_ip:[]}}]));
  assert.equal(run(gslb,out),undefined);
  assert.equal(run(gslb,ok([{...input,paths:[{path:"/special"}]}])),undefined);
  assert.equal(run(gslb,ok([row])),undefined);
  assert.equal(run(dns,ok([input])),undefined);
});

test("failed, malformed or unknown payloads pass through", () => {
  for (const value of ["","bad",null,{...ok([row]),success:false},{...ok([row]),code:400},
    ok([null,{...row,ip:123},{...row,backup_ip:[{}]}]),ok({row}),
    JSON.stringify(ok([row])).replace("300","9007199254740993")]) assert.equal(run(dns,value),undefined);
  assert.equal(run(dns,ok([row]),403),undefined);
});

test("dispatch diagnostics count cleared addresses locally, independently per service", () => {
  const messages=[], store={};
  const runtime={
    $argument:{save_diagnostics:"false"},
    $notification:{post:(...args)=>messages.push(args)},
    $persistentStore:{read:k=>store[k],write:(v,k)=>{store[k]=v;}}
  };
  const original=run(dns,ok([row]),200,runtime);
  assert.equal(messages.length,0);
  runtime.$argument.save_diagnostics=true;
  for (let i=0;i<2;i++) assert.deepEqual(run(dns,ok([row]),200,runtime),original);
  run(gslb,ok([{domain:row.domain,default_value:pool}]),200,runtime);
  assert.deepEqual(messages.map(m=>m[1]),["HTTPDNS","GSLB"]);
  assert.match(messages[0][2],/清空 3 个/);
  assert.doesNotMatch(JSON.stringify([messages,store]),/192\.0|2001:|xiaohongshu/);
});
