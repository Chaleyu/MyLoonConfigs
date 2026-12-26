# Loon 自动分流

[主配置](Loon_Auto_Select_Config.lcf) 是可公开分享的模板。首次使用时，在 Loon 中导入一份副本，补充自己的节点订阅，检查地区筛选结果，然后选择规则模式。更新已有配置时，保留本机的 `[Remote Proxy]`、节点和 `[Mitm]` 证书。请勿将这些内容提交到仓库。

## 默认出口

| 流量 | 默认策略 | 调整方式 |
| --- | --- | --- |
| Apple GrandSlam、iLoader 和 SideStore 的 Anisette | 全球手动策略 | 在同一组里选择节点，保持认证出口一致 |
| `account.apple.com`、`idmsa.apple.com` | DIRECT | 本地精确匹配 |
| [AI](rules/AI.lsr)、[Google](rules/Google.lsr) | AI 优选节点 | [节点优选插件](plugins/AI-Node-Optimize.lpx) 默认每两小时检查一次 |
| [YouTube 和播放资源](rules/YouTube.lsr) | AI 优选节点 | 可在 YouTube 组单独切换 |
| [GitHub、Docker 和包仓库](rules/Development.lsr) | 兜底后备策略 | 开发服务组可切换地区或直连 |
| [Apple、Windows 和 Office 下载](rules/SystemDownloads.lsr) | DIRECT | 下载慢时可切换系统下载组 |
| [Netflix、Disney+、Spotify、Twitch](rules/Media.lsr) | 兜底后备策略 | 在国际影音组选择地区 |
| Telegram | 兜底后备策略 | 在 Telegram 组独立选择 |
| Speedtest 国际版 | 兜底后备策略 | 本地匹配 `speedtest.net`、`ookla.com` 和 `stvidtest.net`，其他测速站按常规规则分流 |
| 国内常用域名、局域网、中国大陆 IP | DIRECT | Domestic、LAN、CN REGION |
| 其他流量 | 兜底后备策略 | 依次检查香港、台湾、日本、韩国、新加坡和美国的时延优选组 |

## 规则顺序

- [秋风广告规则](https://github.com/TG-Twilight/AWAvenue-Ads-Rule) 位于规则订阅首位，按[作者的 Loon 指南](https://awavenue.top/Loon.html)使用 RULE-SET 和 `REJECT`。无需再装同源插件。根据 [Loon 匹配优先级](https://nsloon.app/docs/Rule/)，本地和插件的域名规则可优先命中。京东、微博等插件的直连例外仍然有效。
- AI 排在 Google 和开发服务之前，保留 Gemini、Copilot 的专用出口。YouTube 排在 Google 之前，播放器、图片和视频可以一起切换。Google 使用域名和后缀匹配，避免误选仅在名字中含有 `google` 的站点。
- [Sukka 的国内域名表](https://ruleset.skk.moe/List/non_ip/domestic.conf) 放在业务规则之后。未命中域名时再判断局域网和中国大陆 IP，最后使用 `FINAL`。

分组参考 [ACL4SSR](https://github.com/ACL4SSR/ACL4SSR/blob/master/Clash/config/ACL4SSR_Online_Full.ini)，域名分类参考 [v2fly/domain-list-community](https://github.com/v2fly/domain-list-community)，域名与 IP 的分流顺序参考 [Loyalsoldier/clash-rules](https://github.com/Loyalsoldier/clash-rules) 和 [SukkaW/Surge](https://github.com/SukkaW/Surge)。AI、Google 的上游来源和许可见各自文件头。

## 在 macOS 上验证

连接 Loon 并更新规则订阅后，在安装了 `loon-cli` 的 Mac 上运行以下命令。

```sh
python3 scripts/check_routes.py
```

脚本用 Loon 校验仓库模板，在当前运行的配置中检查订阅是否启用、规则是否加载、策略是否符合预期，并模拟常用域名和端口的匹配。它不会替换配置、切换节点或访问测试站点。要确认实际出口，可以在 Loon 请求记录中查看对应连接的策略路径。
