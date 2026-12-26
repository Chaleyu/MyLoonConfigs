"""生成秋风补充集。只有 --refresh-coverage 在本机调用 Loon，CI 只读取秋风条目的摘要。"""

import argparse
import hashlib
import ipaddress
from pathlib import Path
import re
import subprocess
import sys
from urllib.request import urlopen

from check_routes import loon


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "rules/AWAvenue-Supplement.lsr"
COVERAGE = ROOT / ".github/awavenue-covered.sha256"
REPO = "TG-Twilight/AWAvenue-Ads-Rule"
RAW = f"https://raw.githubusercontent.com/{REPO}/main"
SOURCE = f"{RAW}/Filters/AWAvenue-Ads-Rule-Surge-RULE-SET.list"
PLUGIN = "https://kelee.one/Tool/Loon/Lpx/BlockAdvertisers.lpx"
LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
TERM = r"\(DOMAIN(?:-SUFFIX|-KEYWORD)?,[a-z0-9.-]+\)"


def download(url):
    with urlopen(url, timeout=30) as response:
        data = response.read(2_000_001)
        if response.status != 200 or len(data) > 2_000_000:
            raise ValueError("上游响应状态或大小异常")
        return data


def parse(source):
    """严格解析上游无策略的 RULE-SET，禁止把任意配置指令带入订阅。"""
    count = re.search(r"^#Total lines: (\d+)$", source, re.M)
    version = re.search(r"^#Version: ([\w.-]+)$", source, re.M)
    if not count or not version or not source.startswith("#Title: AWAvenue Ads Rule\n"):
        raise ValueError("秋风元数据缺失")
    rules = []
    for line in source.splitlines():
        if not line or line.startswith("#"):
            continue
        kind, _, value = line.partition(",")
        if kind in ("DOMAIN", "DOMAIN-SUFFIX"):
            valid = len(value) <= 253 and re.fullmatch(rf"{LABEL}(?:\.{LABEL})+", value)
        elif kind == "DOMAIN-KEYWORD":
            valid = re.fullmatch(r"[a-z0-9.-]{3,253}", value)
        elif kind in ("IP-CIDR", "IP-CIDR6"):
            network, _, flag = value.partition(",")
            ip = ipaddress.ip_network(network)
            valid = (flag == "no-resolve" and ip.version == (6 if kind == "IP-CIDR6" else 4)
                     and ip.prefixlen == ip.max_prefixlen and ip.is_global)
        else:
            valid = False
        if not valid:
            raise ValueError(f"不支持的规则，序号 {len(rules) + 1}")
        rules.append(line)
    if not rules or len(rules) != int(count[1]) or len(rules) != len(set(rules)):
        raise ValueError("秋风规则为空、有重复或与上游声明数量不符")
    return version[1], rules


def digest(rule):
    return hashlib.sha256(rule.encode("ascii")).hexdigest()


def probe(rule):
    kind, key = rule.split(",")[:2]
    if kind == "DOMAIN-KEYWORD":
        return "example" + key
    if kind == "DOMAIN-SUFFIX":
        return "probe." + key
    return key.split("/")[0]


def covers(rule, match, name):
    """只接受来自指定插件的完整域名覆盖。命中单个子域不能证明整条后缀已覆盖。"""
    if (match.get("status") != "matched" or match.get("source") != "plugin"
            or match.get("sourceName") != name or match.get("policy") != "REJECT"):
        return False
    kind, value = rule.split(",")[:2]
    pattern, key = match["type"], match["key"].lower()
    if pattern == kind and key == value:
        return True
    if kind not in ("DOMAIN", "DOMAIN-SUFFIX", "DOMAIN-KEYWORD"):
        return False
    if pattern == "DOMAIN-KEYWORD":
        return bool(key) and key in value
    if kind == "DOMAIN-KEYWORD":
        return False
    if pattern == "DOMAIN-SUFFIX":
        return value == key or value.endswith("." + key)
    # 精确域名已由 Loon 匹配。仅允许纯域名条件的 AND，排除端口、协议、路径等条件。
    return (kind == "DOMAIN" and pattern == "AND"
            and bool(re.fullmatch(rf"\({TERM}(?:,{TERM})+\)", match["key"].replace(" ", ""))))


def plugin_state():
    info = loon("rule", "list", "--source", "plugin", "--url", PLUGIN, "--limit", "1")
    plugin = next((p for p in loon("plugin", "list")["items"] if p["name"] == info["name"]), None)
    if not (info.get("enabled") and info.get("count") and plugin and plugin.get("loaded")
            and plugin.get("enabled") and not plugin.get("hasLoadError")):
        raise RuntimeError("可莉广告平台拦截器未正常加载")
    return info["name"], info["count"], plugin.get("updatedAt")


def refresh(rules):
    if not loon("profile", "list").get("activeProfile"):
        raise RuntimeError("请先启用 Loon 配置")
    revision = loon("doctor")["revision"]
    state = plugin_state()
    covered = set()
    for rule in rules:
        result = loon("rule", "match", probe(rule), "--protocol", "https", "--port", "443",
                      "--revision", revision)
        if result.get("status") not in ("matched", "needs_dns"):
            raise RuntimeError("Loon 未能完成匹配")
        if covers(rule, result, state[0]):
            covered.add(digest(rule))
    if plugin_state() != state or loon("doctor")["revision"] != revision:
        raise RuntimeError("核对期间配置或插件已更新，请重试")
    return covered


def read_coverage(text):
    rows = text.splitlines()
    if rows != sorted(set(rows)) or any(not re.fullmatch("[0-9a-f]{64}", row) for row in rows):
        raise ValueError("覆盖记录损坏")
    return set(rows)


def render(version, rules, covered):
    keep = [rule for rule in rules if digest(rule) not in covered]
    if not keep:
        raise ValueError("补充集为空")
    header = [
        "# 秋风广告规则补充集 · Loon Remote Rule · REJECT",
        f"# 上游 TG-Twilight/AWAvenue-Ads-Rule  {version}",
        f"# {SOURCE}",
        "# 本仓库自 2026-12-26 起按本机 Loon 核验结果移除可莉已完整拦截的条目。",
        f"# 上游 {len(rules)} 条，排除 {len(rules) - len(keep)} 条，保留 {len(keep)} 条。",
        "# 与可莉广告平台拦截器配套使用。单独使用请订阅上方的完整上游。",
        "# GPL-3.0  https://github.com/Chaleyu/MyLoonConfigs/blob/main/LICENSE-GPL-3.0",
        "# 由 scripts/awavenue.py 生成，请勿直接修改。",
    ]
    return "\n".join([*header, "", *keep, ""])


def write(path, content):
    if path.exists() and content == path.read_text(encoding="utf-8"):
        return
    temp = path.with_suffix(path.suffix + ".tmp")
    temp.write_text(content, encoding="utf-8")
    temp.replace(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--refresh-coverage", action="store_true", help="用本机 Loon 重新核对全部秋风条目")
    args = parser.parse_args()
    if download(f"{RAW}/LICENSE") != (ROOT / "LICENSE-GPL-3.0").read_bytes():
        raise ValueError("上游许可有变化，请先核对")
    source = download(SOURCE).decode("utf-8-sig").replace("\r\n", "\n")
    version, rules = parse(source)
    if args.refresh_coverage:
        covered = refresh(rules)
    else:
        covered = read_coverage(COVERAGE.read_text(encoding="ascii"))
    content = render(version, rules, covered)
    if OUTPUT.exists():
        previous = sum(1 for line in OUTPUT.read_text(encoding="utf-8").splitlines()
                       if line and not line.startswith("#"))
        current = sum(digest(rule) not in covered for rule in rules)
        if current < previous * 0.7:
            raise ValueError("补充集数量减少超过 30%，暂停更新以便检查上游")
    if args.refresh_coverage:
        write(COVERAGE, "".join(item + "\n" for item in sorted(covered)))
    write(OUTPUT, content)
    print(version, content.splitlines()[4])


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError, ValueError, KeyError, subprocess.TimeoutExpired) as err:
        sys.exit(f"生成失败，{err}")
