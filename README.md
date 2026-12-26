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
| 国内常用域名、局域网、中国大陆 IP | DIRECT | Domestic、LAN、CN REGION |
| 其他流量 | 兜底后备策略 | 依次检查香港、台湾、日本、韩国、新加坡和美国的时延优选组 |

## 规则顺序

- [秋风补充集](rules/AWAvenue-Supplement.lsr) 位于规则订阅首位，使用 `REJECT`，与可莉的广告平台拦截器配套。根据 [Loon 匹配优先级](https://nsloon.app/docs/Rule/)，本地和插件的域名规则可优先命中，京东、微博等插件的直连例外仍然有效。
- AI 排在 Google 和开发服务之前，保留 Gemini、Copilot 的专用出口。YouTube 排在 Google 之前，播放器、图片和视频可以一起切换。Google 使用域名和后缀匹配，避免误选仅在名字中含有 `google` 的站点。
- [Sukka 的国内域名表](https://ruleset.skk.moe/List/non_ip/domestic.conf) 放在业务规则之后。未命中域名时再判断局域网和中国大陆 IP，最后使用 `FINAL`。

分组参考 [ACL4SSR](https://github.com/ACL4SSR/ACL4SSR/blob/master/Clash/config/ACL4SSR_Online_Full.ini)，域名分类参考 [v2fly/domain-list-community](https://github.com/v2fly/domain-list-community)，域名与 IP 的分流顺序参考 [Loyalsoldier/clash-rules](https://github.com/Loyalsoldier/clash-rules) 和 [SukkaW/Surge](https://github.com/SukkaW/Surge)。AI、Google 的上游来源和许可见各自文件头。

## 秋风补充集

[GitHub Actions](https://github.com/Chaleyu/MyLoonConfigs/actions/workflows/awavenue.yml) 每天北京时间 04:23 拉取 [TG-Twilight 的秋风规则](https://github.com/TG-Twilight/AWAvenue-Ads-Rule)，也可以手动运行。上游新增的规则默认保留，删除的规则随之移除。仅当生成内容变化时提交。上游许可、格式或数量检查失败时保留上次发布的版本。补充集沿用 [GPL-3.0](LICENSE-GPL-3.0)。

工作流使用[本机核对记录](.github/awavenue-covered.sha256)，每行是一个已被可莉完整拦截的**秋风条目**的 SHA-256。仓库不保存可莉插件正文。其他插件命中、主动放行或仅覆盖部分子域的规则都会保留。

GitHub 托管运行器无法查看本机的可莉插件。可莉更新后，在连接 Loon 的 Mac 上重新核对，检查变化并提交核对记录和补充集，才能让后续定时任务使用新结果。

```sh
python3 scripts/awavenue.py --refresh-coverage
python3 -B -m unittest discover -s scripts -p 'test_awavenue.py'
python3 scripts/check_routes.py
```

如果停用可莉，请用[秋风完整 RULE-SET](https://raw.githubusercontent.com/TG-Twilight/AWAvenue-Ads-Rule/main/Filters/AWAvenue-Ads-Rule-Surge-RULE-SET.list)替换补充集，保留 `REJECT` 策略。按[秋风使用指南](https://awavenue.top/Loon.html)只启用一份秋风规则。

## 在 macOS 上验证

连接 Loon 并更新规则订阅后，在安装了 `loon-cli` 的 Mac 上运行以下命令。

```sh
python3 scripts/check_routes.py
```

脚本用 Loon 校验仓库模板，在当前运行的配置中检查订阅是否启用、规则是否加载、策略是否符合预期，并模拟常用域名和端口的匹配。它不会替换配置、切换节点或访问测试站点。要确认实际出口，可以在 Loon 请求记录中查看对应连接的策略路径。
