"""用 macOS 的 loon-cli 只读检查仓库模板和当前运行的分流策略。"""

import json
from pathlib import Path
import subprocess
import sys
import time


TEMPLATE = Path(__file__).resolve().parents[1] / "Loon_Auto_Select_Config.lcf"
CASES = {
    "全球手动策略": (
        "gsa.apple.com ani.iloader.app servers.sidestore.io new.ani.sidestore.io mac-ani.jkcoxson.com"
    ),
    "AI 优选节点": (
        "api.openai.com api.anthropic.com api.githubcopilot.com copilot-proxy.githubusercontent.com "
        "notebooklm.google.com aistudio.google.com gemini.google.com generativelanguage.googleapis.com "
        "ai.google.dev antigravity.google antigravity.google.com antigravity-pa.googleapis.com "
        "antigravity.googleapis.com cloudcode-pa.googleapis.com deepmind.google chatgpt.com claude.ai"
    ),
    "兜底后备策略": (
        "github.com github.githubassets.com api.github.com raw.githubusercontent.com "
        "objects.githubusercontent.com ghcr.io registry-1.docker.io "
        "pypi.org static.crates.io registry.npmjs.org proxy.golang.org sum.golang.org "
        "apps.apple.com iosapps.itunes.apple.com updates.cdn-apple.com swcdn.apple.com "
        "download.windowsupdate.com officecdn.microsoft.com dl.delivery.mp.microsoft.com "
        "www.youtube.com youtu.be i.ytimg.com youtubei.googleapis.com r2---sn-8xgp1vo.googlevideo.com "
        "www.youtube-nocookie.com withyoutube.com yt3.googleusercontent.com yt4.ggpht.com "
        "www.netflix.com edge.nflxvideo.net www.disneyplus.com open.spotify.com www.twitch.tv "
        "api.telegram.org t.me 149.154.167.50 "
        "www.speedtest.net www.ookla.com www.stvidtest.net accounts.google.com www.google.com "
        "about.google drive.google.com storage.googleapis.com lh3.googleusercontent.com golang.org"
    ),
    "REJECT": (
        "ads.youtube.com ad.qq.com api-adservices.apple.com ads.google.cn adservice.google.com "
        "gateway.im.weibo.cn shark-mt.meituan.com mquic-api.meituan.com "
        "httpdns.meituan.com 202.90.108.13 2405:1480:3000:303b::303b"
    ),
    "DIRECT": (
        "account.apple.com idmsa.apple.com captive.apple.com www.msftconnecttest.com "
        "www.jd.com www.taobao.com gitee.com www.baidu.com weixin.qq.com pay.weixin.qq.com "
        "www.bilibili.com www.gov.cn registry.npmmirror.com mirrors.tuna.tsinghua.edu.cn "
        "api.brew.sh www.mathworks.com www.speedtest.cn speedtest.hk.chinamobile.com "
        "apimobile.meituan.com feedguess.meituan.com mop.meituan.com "
        "mt-personalcenter.meituan.com assistify.meituan.com apihotel.meituan.com "
        "sample.orb.local router.home.arpa printer.local router.lan 223.5.5.5"
    ),
}
LAN = "10.1.2.3 100.64.0.1 172.16.0.1 192.0.0.1 192.168.1.1 198.18.0.1 ::1 fc00::1 fe80::1".split()


def loon(*args):
    command = " ".join(args[:2])
    for delay in (0, 0.2, 0.5):
        time.sleep(delay)
        proc = subprocess.run(["loon-cli", *args], capture_output=True, timeout=15)
        result = json.loads(proc.stdout or b"{}")
        if result.get("error") not in ("rule_match_busy", "rule_match_timeout"):
            if proc.returncode or result.get("error"):
                raise RuntimeError(f"{command} 失败，{result.get('error', proc.returncode)}")
            return result
    raise RuntimeError(f"{command} 持续繁忙或超时")


def subscriptions():
    section = None
    for line in TEMPLATE.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line.startswith("["):
            section = line
        if section != "[Remote Rule]" or not line.startswith(("https://", "http://")):
            continue
        fields = {}
        for item in line.split(",")[1:]:
            key, value = item.split("=", 1)
            fields[key.strip()] = value.strip()
        if fields.get("enabled", "true") == "true":
            yield fields["tag"], fields["policy"]


def main():
    if not loon("profile", "list").get("activeProfile"):
        raise RuntimeError("请先在 Loon 中启用配置")
    if not loon("profile", "validate", str(TEMPLATE)).get("valid"):
        raise RuntimeError("配置模板未通过 Loon 校验")
    revision = loon("doctor")["revision"]
    errors = []
    rules = dict(subscriptions())
    if not rules:
        raise RuntimeError("配置模板中未找到已启用的规则订阅")
    for name, policy in rules.items():
        sub = loon("rule", "list", "--source", "subscription", "--name", name, "--limit", "1")
        if not sub.get("enabled") or not sub.get("items") or sub["items"][0]["policy"] != policy:
            errors.append(f"{name} 未启用、为空或策略与模板不一致")

    https = ("--protocol", "https", "--port", "443")
    fallback_hosts = set(CASES["兜底后备策略"].split())
    samples = [(host, policy, https) for policy, hosts in CASES.items() for host in hosts.split()]
    samples.extend((host, "DIRECT", https) for host in LAN)
    # 测试专用地址用于模拟 DNS 结果，检查宽泛关键词和端口规则有没有误命中。
    samples.extend([
        ("5.249.163.88", "全球手动策略", ("--protocol", "tcp", "--port", "6969")),
        ("5.249.163.88", "兜底后备策略", https),
        ("notgoogle.example.org", "兜底后备策略", (*https, "--ip", "192.0.2.15")),
    ])
    for host, expected, options in samples:
        match = loon("rule", "match", host, *options, "--revision", revision)
        actual = match.get("policy") if match.get("status") == "matched" else match.get("status")
        if host in LAN and match.get("source") != "local":
            errors.append(f"{host} 未命中本地局域网规则")
        if host == "antigravity.google.com" and (match.get("type"), match.get("key")) != ("DOMAIN", host):
            errors.append(f"{host} 未命中 Antigravity 网页版精确规则")
        if host in fallback_hosts and match.get("type") == "FINAL":
            errors.append(f"{host} 仅命中 FINAL，未命中服务规则")
        if expected == "REJECT" and str(actual).startswith("REJECT-"):
            continue
        if actual != expected:
            errors.append(f"{host} {' '.join(options)} 预期 {expected}，实际 {actual}")
    if loon("doctor")["revision"] != revision:
        raise RuntimeError("运行中的配置已变更，请重新检查")
    if errors:
        raise RuntimeError("\n".join(errors))
    print(f"模板校验通过，当前配置的 {len(rules)} 个订阅和 {len(samples)} 项分流检查通过。")


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError, ValueError, KeyError, IndexError, subprocess.TimeoutExpired) as err:
        sys.exit(f"检查失败，{err}")
