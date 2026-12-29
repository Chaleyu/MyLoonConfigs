# Loon 自动分流

[主配置](Loon_Auto_Select_Config.lcf) 是可公开分享的模板。首次使用时，在 Loon 中导入一份副本，补充自己的节点订阅，检查地区筛选结果，然后选择规则模式。更新已有配置时，保留本机的 `[Remote Proxy]`、节点和 `[Mitm]` 证书。请勿将这些内容提交到仓库。

## 默认出口

| 流量 | 默认策略 | 调整方式 |
| --- | --- | --- |
| Apple GrandSlam、iLoader 和 SideStore 的 Anisette | 全球手动策略 | 在同一组里选择节点，保持认证出口一致 |
| `account.apple.com`、`idmsa.apple.com` | DIRECT | 本地精确匹配 |
| [AI](rules/AI.lsr)，包括 Antigravity、Gemini、ChatGPT、Claude 和 Copilot | AI 优选节点 | [节点优选插件](plugins/AI-Node-Optimize.lpx) 每两小时优先选择可访问服务更多的节点，数量相同时选择平均响应时间更短的节点 |
| [Google 通用服务](rules/Google.lsr)、[开发服务](rules/Development.lsr)、[YouTube 等国际影音](rules/Media.lsr)、Telegram | 兜底后备策略 | 共用后备组，按地区顺序自动切换 |
| [Apple、Windows 和 Office 下载](rules/SystemDownloads.lsr) | 兜底后备策略 | 更新和下载会消耗代理流量 |
| Speedtest 国际版 | 兜底后备策略 | 本地匹配 `speedtest.net`、`ookla.com` 和 `stvidtest.net`，其他测速站按常规规则分流 |
| 局域网 | DIRECT | 本地 IP 规则带 `no-resolve`，不触发额外的 DNS 查询 |
| 国内常用域名、中国大陆 IP | DIRECT | Domestic 按域名匹配，CN REGION 最后按 IP 匹配 |
| 其他流量 | 兜底后备策略 | 依次检查香港、台湾、日韩、新加坡和美国。日本与韩国节点在同一组内比较延迟 |

## Tailscale 远程访问

默认配置中的 `HomeTS` 仅用于访问组网设备。登录后，Loon 在规则模式下自动匹配设备 IP 和完整 MagicDNS 域名。公网 DNS 和代理策略沿用原配置，不使用 Tailscale 出口或子网路由。

普通域名优先使用 IPv4，TUN 按网络环境启用 IPv6，`HomeTS` 单独使用双栈。节点保持 `path-mode=auto`，可在直连、Peer Relay 和 DERP 之间切换。

STUN 例外只在**规则模式**下生效。请将 `disable-stun = false` 与 `[Rule]` 开头的规则一起使用。发往 `tailscale.com` 及其子域、香港、东京和新加坡中继地址的 UDP 3478 流量直连，其他识别为 STUN 的流量由 `PROTOCOL,STUN,REJECT` 拦截。中继的 HTTPS 流量沿用原分流。直接使用 IP 的探测依赖[官方中继目录](https://login.tailscale.com/derpmap/default)中 `hkg`、`tok` 和 `sin` 的地址，目录变更后需核对对应的单地址规则。

1. 在 Mac 和 iPhone 上分别启动 Loon VPN，打开 `HomeTS` 节点，点「登录」，通过浏览器加入同一个 Tailscale 网络。保留各自的设备身份，不要把授权密钥写入配置。
2. 仅在需要远程访问的 Mac 本地副本中将 `allow-inbound` 改为 `true`。iPhone 与共享模板保持 `false`。在 Mac 上按需启用目标服务，并在 Tailscale 访问控制中限制可访问的设备和端口。
3. 保持 Mac 唤醒并连接 Loon。将 iPhone 切到蜂窝网络，用 Mac 的组网地址访问服务，再到 `HomeTS` 运行状态页查看「连接方式」。`Direct` 表示点对点直连，`Peer Relay` 或 `DERP` 表示经中继转发。带「探测」的结果仅反映测试当时的路径。

具体参数见 [Loon 的 Tailscale 节点说明](https://nsloon.app/docs/Node/#tailscale)。

## AI 节点优选

[优选脚本](scripts/ai-exit-optimize.js) 默认每两小时运行一次。检测期间每个请求单独指定节点，当前出口保持不变。

1. 通过 `ipinfo.io` 查询出口，失败时再查询 `ipapi.co`。仅测试实际出口在美国、日本、新加坡、台湾或韩国的节点。可选的「跳过持续失败节点」只针对连续两轮出口检测失败或地区不符的节点，默认暂停 48 小时。
2. 对 [Antigravity](https://antigravity.google.com/)、[Gemini](https://gemini.google.com/app)、[ChatGPT](https://chatgpt.com/) 和 [Claude](https://claude.ai/) 的公开页面发起 HEAD 请求。按成功数降序、成功请求的平均耗时升序排列，IP 查询耗时不计入评分。
3. 按顺序复核最多 3 个候选节点。只对初测通过的服务发起 GET，检查 HTTP 200 和产品页面标题。登录跳转、验证页、地区限制、限流和网络错误均不计入通过数。复核后按通过数和对应的平均 HEAD 耗时重新比较，至少通过 3 项才可选中。
4. 没有合格节点或检测中用户已切换节点时保留当前选择。初测最多并行检测 8 个节点，达到时间上限时优先在下轮检测遗漏的节点。

脚本不发送登录凭据，不调用模型。结果衡量公开网页可达性，无法确认账户权益或模型可用性。通知列出最终通过的服务，脚本日志中的 `HEAD_OK` 表示仅通过初测，`OK` 表示已通过页面复核。

## 小红书精简

主配置默认启用[小红书精简](plugins/Xiaohongshu.lpx)。已有配置可单独添加[插件订阅](https://raw.githubusercontent.com/Chaleyu/MyLoonConfigs/main/plugins/Xiaohongshu.lpx)，停用同类插件，开启复写、脚本和 HTTPS 解密并信任本机证书。按 [Loon 插件文档](https://nsloon.app/docs/Plugin/)使用 3.5.1 (983) 起的布尔参数和脚本语法。在插件详情中调整开关后重新加载对应页面。开屏素材有缓存，必要时清理小红书缓存再重启。

| 开关 | 默认 | 功能 |
| --- | --- | --- |
| 去除广告 | 开 | 拦截广告素材和资源，过滤开屏、搜索结果及信息流广告 |
| 去除营销弹窗 | 开 | 隐藏惊喜盒子、弹窗、新手引导、活动主题、加载图和商城配置 |
| 精简搜索页 | 开 | 隐藏横幅、热搜、提示词和推荐查询，搜索结果只保留笔记。要搜索用户或话题，请关闭此项 |
| 精简推荐内容 | 开 | 隐藏相关问题、关注推荐、详情组件和投票，好友动态流只看好友。关闭详情预加载，下一篇笔记可能加载稍慢 |
| 隐藏直播和带货 | 关 | 过滤首页和同城的直播、带货卡片和商品笔记 |
| 首页仅看图文 | 关 | 首页和同城只保留类型为 `normal` 的条目 |
| 高清图片 | 关 | 提高笔记图片请求尺寸，可能增加流量 |
| 无水印保存与复制 | 关 | 开启长按复制、笔记图文和视频保存、实况照片及评论图片、视频和表情保存 |
| HTTPDNS 回退实验 | 关 | 仅改写小红书调度响应，尝试让客户端使用系统 DNS。与无水印保存开关相互独立 |
| 保存诊断通知 | 关 | 仅在本机报告 HTTPDNS、GSLB、信息流和笔记详情的处理结果，每类 90 秒内最多一次 |
| 关闭小红书 QUIC | 开 | 仅修改 iOS 启动响应中的网络开关，下一次冷启动生效 |

请仅保存有权使用的内容。开启「无水印保存与复制」后，首页、同城、搜索、关注流和笔记详情都会处理图文保存设置。图文详情接口会移除条件缓存请求头，避免 304 响应跳过处理。首次开启后请刷新列表，重新打开笔记。已下载的图片不会改变。

开启「无水印保存与复制」后，[本仓库脚本](scripts/xiaohongshu.js)在 Loon 本地缓存最多 80 条媒体 ID 和地址，15 分钟后不再使用，下次写入时清理。遇到未匹配的 ID 或错误响应时保留原地址或响应。超出安全整数范围的数字按原文写回，旧版 JS 引擎不支持无损写回时保留原响应。脚本不记录完整响应，不改用户标识。

**启动配置**。首次使用或更改「关闭小红书 QUIC」后，打开小红书停留约 45 秒，再从后台划掉并重开。主插件只在 `edith.xiaohongshu.com/api/sns/v1/system/switch_config` 的成功响应里，将 `data.configs.ios_crn_quic_param` 内层 JSON 的首字段 `enabled` 从 true 改成 false。关闭开关后需要再次收到原始配置。主插件保留 14 个域名的 QUIC 回退，不再拦截固定 IP。

若首次启动时一直无法命中上述接口，可临时添加[小红书启动备用 IP 回退](https://raw.githubusercontent.com/Chaleyu/MyLoonConfigs/main/plugins/Xiaohongshu-IP-Fallback.lpx)。它仅限制 12 个已知 IP 的 QUIC 443，可能影响使用相同地址的其他应用。收到启动配置并重启小红书后停用。主配置不加载该插件。

**5G 测试**。刷新「小红书精简」订阅，停用旧的独立「小红书 HTTPDNS 回退实验」和「国内 IP 的 QUIC 443 回退」插件。开启「无水印保存与复制」，再单独切换「HTTPDNS 回退实验」做对照。调度主机 `gslb.xiaohongshu.com` 始终在主插件的解密清单中，关闭实验开关时不执行调度脚本，不改变原有 QUIC 规则。开启后，脚本在 `/api/httpdns/v1/domains` 和 `/api/gslb/v1/domainNew` 的成功响应里清空 `edith`、`www`、`rec`、`so`、`ci` 五个小红书主机的主备地址，关闭这些条目的测速。不添加 IP 或协议拦截规则。脚本按接口和域名匹配，无法区分调用同一接口的不同 App。

排查时允许 Loon 发送通知，再打开「保存诊断通知」。调度通知需要同时打开「HTTPDNS 回退实验」。若调度已改写却没有笔记详情通知，请检查请求记录中是否出现直连 IP 的 QUIC。没有通知也可能是缓存、通知权限或限频所致。详情通知中的图文数是脚本识别的条目数，无法证明相册中的图片一定无水印。诊断不发送网络请求，限频只保存本地时间戳。用完请关闭。

这两个接口没有已确认的 QUIC 开关。客户端可能改用系统 DNS，也可能继续使用旧地址或加载失败。待旧缓存过期后重启小红书，检查新图文的保存按钮、相册水印和 Loon 详情请求的脚本标记。加载异常时关闭「HTTPDNS 回退实验」并重启小红书。运行 `node --test scripts/test_xiaohongshu_httpdns.js` 可检查改写范围。

**换网后保存按钮再次置灰或图片带 ID**，可单独试用[国内 IP 的 QUIC 443 回退](https://raw.githubusercontent.com/Chaleyu/MyLoonConfigs/main/plugins/CN-IP-QUIC-Fallback.lpx)。主配置默认不加载它。保留小红书主插件，添加后彻底退出小红书，再打开一篇新图文测试。按 [Loon IP 规则](https://nsloon.app/docs/Rule/ip_rule/)，`no-resolve` 不主动为域名查 DNS。规则只拒绝已有目标 IP 且 GEOIP 判定为中国大陆的 QUIC 443。它对所有应用和网络生效，不增加解密域名。若其他应用变慢或加载失败，停用此独立插件即可。

接口参考 [fmz200 插件](https://github.com/fmz200/wool_scripts/blob/main/Loon/plugin/split/partX/Xiaohongshu.lpx)和[响应脚本](https://github.com/fmz200/wool_scripts/blob/main/Scripts/xiaohongshu/xiaohongshu.js)，补接好友动态和关注推荐接口。首页和同城图文过滤参考 [ddgksf2013 规则的 Marsdlc 移植版](https://github.com/Marsdlc/loon-plugins/blob/main/plugins/XiaoHongShuBlockVideo.plugin)。仅解密插件列出的主机，其他子域名上的接口不处理。运行 `node --test scripts/test_xiaohongshu.js` 可离线检查开关、URL 匹配和媒体缓存。

## 美团精简

默认启用[美团精简插件](plugins/Meituan.lpx)。插件根据 [ZenMoFiShi 的美团 12.67.403 规则](https://github.com/ZenmoFeiShi/Qx/blob/a3caac4523ef9afafb5c71205d79a23d73a75c4f/MT.snippet)改写。在插件设置中可分别关闭「隐藏底栏视频」「隐藏底栏小团」「隐藏购物车推荐」「隐藏个人中心推荐」，四项默认开启。个人中心开关同时控制推荐列表和交叉推荐，购物车横幅单独去广告。更改后重启美团。

底栏和推荐由[本仓库脚本](scripts/meituan.js)处理，其余 5 条响应规则直接引用[上游 main 分支的 MT.js](https://raw.githubusercontent.com/ZenmoFeiShi/Qx/refs/heads/main/MT.js)，Loon 刷新脚本后即可使用上游更新。接口路径、拦截规则和 HTTPS 解密域名仍由本仓库维护。

参考 [xingjiu29 的插件](https://gist.githubusercontent.com/xingjiu29/64571d784c3bb043d0094db48d4d8949/raw/a91a464ba258b0b4f629939ea65ad332671261b5/Meituan.plugin)，对底栏、助手、购物车推荐和个人中心请求去掉条件缓存头，避免 304 响应跳过脚本。仅对相关主机限制 QUIC 或 443 端口的非 HTTPS 连接。

参考 [Xiang-0925 的插件](https://raw.githubusercontent.com/Xiang-0925/Loon-Plugins/main/meituan.plugin)，用内置 jq 过滤首页活动横幅、主题皮肤、酒旅首页营销模块和酒店详情直播入口。酒店广告、交通优惠推广和底部助手接口返回空内容。保留钱包、工具栏、搜索、订单、紧急通知和酒店问答。

维护时用 `node --test scripts/test_meituan.js` 检查四个开关的 16 种组合。用 `loon-cli profile validate` 校验主配置。macOS Loon 0.6.0（1030）的配置校验器会对含 `[Argument]` 的插件返回 `invalid_profile`。请通过插件入口加载候选文件，核对 `loaded=true`、`hasLoadError=false` 和该插件的规则列表，验证后移除临时副本。

建议使用 Loon 3.5.5 或更高版本。隐藏开屏广告、购物车横幅、推荐内容、视频和小团入口，以及清理搜索热词和助手技能，需要在 Loon 中开启复写、脚本和 HTTPS 解密，并信任本机证书。如需恢复美团原有界面，可在插件列表停用「美团精简」并重启美团。

## 规则顺序

- [秋风广告规则](https://github.com/TG-Twilight/AWAvenue-Ads-Rule) 位于规则订阅首位，按[作者的 Loon 指南](https://awavenue.top/Loon.html)使用 RULE-SET 和 `REJECT`。无需再装同源插件。根据 [Loon 匹配优先级](https://nsloon.app/docs/Rule/)，本地和插件的域名规则可优先命中。京东、微博等插件的直连例外仍然有效。
- AI 排在 Google 和 Development 之前，保留 Gemini、Copilot 的专用出口。Antigravity 网页版 `antigravity.google.com` 与 API 共用 AI 优选节点。影音、开发、Google、系统下载和 Telegram 各自保留规则订阅，直接使用兜底后备策略，即使域名解析到国内 IP 也能优先匹配。
- [Sukka 的国内域名表](https://ruleset.skk.moe/List/non_ip/domestic.conf) 直接跟随上游更新。CN REGION 紧随其后，是最后一份订阅，执行 `GEOIP,CN,DIRECT`。这样可以保留服务专用 IP 规则的优先级，无需为追加一行维护国内域名表的副本。未命中的流量使用 `FINAL`。

分组参考 [ACL4SSR](https://github.com/ACL4SSR/ACL4SSR/blob/master/Clash/config/ACL4SSR_Online_Full.ini)，域名分类参考 [v2fly/domain-list-community](https://github.com/v2fly/domain-list-community)，域名与 IP 的分流顺序参考 [Loyalsoldier/clash-rules](https://github.com/Loyalsoldier/clash-rules) 和 [SukkaW/Surge](https://github.com/SukkaW/Surge)。AI、Google 的上游来源和许可见各自文件头。

## 在 macOS 上验证

连接 Loon 并更新规则订阅后，在安装了 `loon-cli` 的 Mac 上运行以下命令。

```sh
python3 scripts/check_routes.py
```

脚本用 Loon 校验仓库模板，在当前运行的配置中检查订阅是否启用、规则是否加载、策略是否符合预期，并模拟常用域名和端口的匹配。它不会替换配置、切换节点或访问测试站点。要确认实际出口，可以在 Loon 请求记录中查看对应连接的策略路径。

安装 Node.js 后，运行 `node --test scripts/test_ai_optimizer.js` 可离线验证节点排名、异常响应、超时和保留当前选择的逻辑。
