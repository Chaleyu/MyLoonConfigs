const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const plugin = fs.readFileSync(__dirname + "/../plugins/Meituan.lpx", "utf8");
const script = new vm.Script(fs.readFileSync(__dirname + "/meituan.js", "utf8"));
const keys = [...plugin.matchAll(/^(\w+) = switch,true,type=boolean,tag=/gm)].map(m => m[1]);
assert.deepEqual(keys, ["hide_video", "hide_xiaotuan", "hide_cart", "hide_mine"]);
const rules = plugin.split("\n").filter(line => line.includes("/scripts/meituan.js")).map(line => ({
  regex: new RegExp(line.match(/~= \/(.+)\/ &&/)[1]),
  args: [...line.matchAll(/\$\{(hide_\w+)\}/g)].map(m => m[1])
}));
function run(url, input, flags) {
  url = "https://" + url + "?v=1";
  const matches = rules.filter(rule => rule.regex.test(url));
  assert.equal(matches.length, 1);
  const args = Object.fromEntries(matches[0].args.map(k => [k, flags[k]]));
  let result;
  script.runInNewContext({$request: {url}, $response: {body: JSON.stringify(input)},
    $argument: args, $done: value => { result = value; }});
  return result.body ? JSON.parse(result.body) : input;
}
const tabs = "apimobile.meituan.com/aggroup/indexTab";
const feed = "feedguess.meituan.com/lycoris/scene/";
for (let mask = 0; mask < 16; mask++) {
  const flags = Object.fromEntries(keys.map((key, i) => [key, !!(mask & (1 << i))]));
  const tabArea = ["homepage", "video", "xiaotuan", "mine"].map(tabName => ({tabName}));
  const names = run(tabs, {data: {resource: {tabArea}}}, flags).data.resource.tabArea.map(t => t.tabName);
  assert.deepEqual(names, ["homepage", ...mask & 1 ? [] : ["video"], ...mask & 2 ? [] : ["xiaotuan"], "mine"]);
  const input = {data: [1], ext: {id: 1}};
  const empty = {data: [], bottom: true, ext: {id: 1, forbidByExp: true}};
  assert.deepEqual(run(feed + "gwc_feed1_2265", input, flags), mask & 4 ? empty : input);
  assert.deepEqual(run(feed + "personalcenter_2154", input, flags), mask & 8 ? empty : input);
  const children = [{name: "orders"}, {name: "mine_cross_recommend"}];
  assert.deepEqual(run("mt-personalcenter.meituan.com/usercenter/display", {children}, flags).children,
    mask & 8 ? children.slice(0, 1) : children);
}
const partial = {data: {resource: {tabArea: [{tabName: "video"}]}}};
assert.deepEqual(run(tabs, partial, {}), partial);
