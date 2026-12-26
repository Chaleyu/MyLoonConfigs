# Loon 自动分流

[主配置](Loon_Auto_Select_Config.lcf) 是可公开分享的模板。首次使用时，在 Loon 中导入一份副本，补充自己的节点订阅，检查地区筛选结果，然后选择规则模式。更新已有配置时，保留本机的 `[Remote Proxy]`、节点和 `[Mitm]` 证书。请勿将这些内容提交到仓库。

## 默认出口

| 流量 | 默认策略 | 调整方式 |
| --- | --- | --- |
| Apple GrandSlam、iLoader 和 SideStore 的 Anisette | 全球手动策略 | 在同一组里选择节点，保持认证出口一致 |
| `account.apple.com`、`idmsa.apple.com` | DIRECT | 本地精确匹配 |
| [AI](rules/AI.lsr)，包括 Gemini、NotebookLM 和 Copilot | AI 优选节点 | [节点优选插件](plugins/AI-Node-Optimize.lpx) 默认每两小时检查一次 |
| [Google 搜索、账户和通用服务](rules/Google.lsr) | 兜底后备策略 | 跟随后备组切换，独立于 AI 优选节点 |
| [GitHub、Docker 和包仓库](rules/Development.lsr) | 兜底后备策略 | 开发服务组可切换地区或直连 |
| [Apple、Windows 和 Office 下载](rules/SystemDownloads.lsr) | DIRECT | 下载慢时可切换系统下载组 |
| [YouTube、Netflix、Disney+、Spotify、Twitch](rules/Media.lsr) | 兜底后备策略 | 在国际影音组统一切换地区，也可选 AI 优选节点 |
| Telegram | 兜底后备策略 | 在 Telegram 组独立选择 |
| Speedtest 国际版 | 兜底后备策略 | 本地匹配 `speedtest.net`、`ookla.com` 和 `stvidtest.net`，其他测速站按常规规则分流 |
| 局域网 | DIRECT | 本地 IP 规则带 `no-resolve`，不触发额外的 DNS 查询 |
| 国内常用域名、中国大陆 IP | DIRECT | Domestic 按域名匹配，CN REGION 最后按 IP 匹配 |
| 其他流量 | 兜底后备策略 | 依次检查香港、台湾、日本、韩国、新加坡和美国的时延优选组 |

## 规则顺序

- [秋风广告规则](https://github.com/TG-Twilight/AWAvenue-Ads-Rule) 位于规则订阅首位，按[作者的 Loon 指南](https://awavenue.top/Loon.html)使用 RULE-SET 和 `REJECT`。无需再装同源插件。根据 [Loon 匹配优先级](https://nsloon.app/docs/Rule/)，本地和插件的域名规则可优先命中。京东、微博等插件的直连例外仍然有效。
- AI、Media、Development 都排在 Google 之前。这样 `gemini.google.com` 走 AI，`youtubei.googleapis.com` 走国际影音，`proxy.golang.org` 和 `sum.golang.org` 走开发服务。共享后缀继续匹配其他 Google 请求。AI 排在 Development 之前，保留 Copilot 的专用出口。
- [Sukka 的国内域名表](https://ruleset.skk.moe/List/non_ip/domestic.conf) 直接跟随上游更新。CN REGION 紧随其后，是最后一份订阅，执行 `GEOIP,CN,DIRECT`。这样可以保留服务专用 IP 规则的优先级，无需为追加一行维护国内域名表的副本。未命中的流量使用 `FINAL`。

分组参考 [ACL4SSR](https://github.com/ACL4SSR/ACL4SSR/blob/master/Clash/config/ACL4SSR_Online_Full.ini)，域名分类参考 [v2fly/domain-list-community](https://github.com/v2fly/domain-list-community)，域名与 IP 的分流顺序参考 [Loyalsoldier/clash-rules](https://github.com/Loyalsoldier/clash-rules) 和 [SukkaW/Surge](https://github.com/SukkaW/Surge)。AI、Google 的上游来源和许可见各自文件头。

## 在 macOS 上验证

连接 Loon 并更新规则订阅后，在安装了 `loon-cli` 的 Mac 上运行以下命令。

```sh
python3 scripts/check_routes.py
```

脚本用 Loon 校验仓库模板，在当前运行的配置中检查订阅是否启用、规则是否加载、策略是否符合预期，并模拟常用域名和端口的匹配。它不会替换配置、切换节点或访问测试站点。要确认实际出口，可以在 Loon 请求记录中查看对应连接的策略路径。
