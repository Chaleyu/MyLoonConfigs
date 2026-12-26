"""在 GitHub Actions 和本机使用相同的离线测试。"""

import unittest
from unittest.mock import patch

import awavenue as awa


def upstream(*rules):
    return "\n".join(["#Title: AWAvenue Ads Rule", "#Version: test-1", f"#Total lines: {len(rules)}", *rules])


def covered(line, kind, key, **overrides):
    match = dict(status="matched", policy="REJECT", source="plugin", sourceName="test", type=kind, key=key)
    return awa.covers(line, {**match, **overrides}, "test")


class CoverageTests(unittest.TestCase):
    def test_domain_boundaries(self):
        self.assertTrue(covered("DOMAIN,ads.example.net", "DOMAIN-SUFFIX", "example.net"))
        self.assertFalse(covered("DOMAIN,noexample.net", "DOMAIN-SUFFIX", "example.net"))
        self.assertFalse(covered("DOMAIN-SUFFIX,example.net", "DOMAIN", "probe.example.net"))
        self.assertFalse(covered("DOMAIN-SUFFIX,example.net", "DOMAIN-SUFFIX", "probe.example.net"))
        self.assertTrue(covered("DOMAIN-SUFFIX,ads.example.net", "DOMAIN-SUFFIX", "example.net"))

    def test_keyword_must_cover_all_matches(self):
        self.assertTrue(covered("DOMAIN-KEYWORD,-ads-kit", "DOMAIN-KEYWORD", "ads-kit"))
        self.assertFalse(covered("DOMAIN-KEYWORD,ads-kit", "DOMAIN-KEYWORD", "more-ads-kit"))
        self.assertFalse(covered("DOMAIN-KEYWORD,ads-kit", "DOMAIN-SUFFIX", "ads-kit"))

    def test_keep_exceptions_and_other_plugins(self):
        for change in (dict(sourceName="other"), dict(source="subscription"), dict(policy="DIRECT"),
                       dict(status="needs_dns"), dict(policy="REJECT-NO-DROP")):
            self.assertFalse(covered("DOMAIN,ads.example.net", "DOMAIN", "ads.example.net", **change))

    def test_conditional_rules(self):
        line = "DOMAIN,ads.example.net"
        domain = "((DOMAIN-KEYWORD, ads), (DOMAIN-SUFFIX, example.net))"
        self.assertTrue(covered(line, "AND", domain))
        self.assertFalse(covered("DOMAIN-SUFFIX,ads.example.net", "AND", domain))
        self.assertFalse(covered(line, "AND", "((DOMAIN,ads.example.net),(DEST-PORT,443))"))

    def test_refresh_restores_previously_removed_rule(self):
        rule = "DOMAIN,ads.example.net"
        with patch.object(awa, "plugin_state", return_value=("test", 1, "v1")), patch.object(awa, "loon") as cli:
            cli.side_effect = [{"activeProfile": "active"}, {"revision": "id"},
                               {"status": "needs_dns"}, {"revision": "id"}]
            self.assertEqual(awa.refresh([rule]), set())


class GenerationTests(unittest.TestCase):
    def test_upstream_change_keeps_new_rules_and_removes_deleted(self):
        old = "DOMAIN,old.example.net"
        exact = "DOMAIN,ads.example.net"
        new = "DOMAIN-SUFFIX,ads.example.net"
        ip = "IP-CIDR,8.8.8.8/32,no-resolve"
        ids = {awa.digest(old), awa.digest(exact)}
        version, rules = awa.parse(upstream(exact, new, ip))
        output = awa.render(version, rules, ids)
        self.assertEqual([s for s in output.splitlines() if s and not s.startswith("#")], [new, ip])
        self.assertEqual(output, awa.render(version, rules, ids))
        self.assertIn(exact, awa.render(version, rules, set()).splitlines())

    def test_reject_broken_feeds(self):
        for line in ("FINAL,DIRECT", "DOMAIN,bad", "DOMAIN,test.example.org,REJECT", "[Plugin]",
                     "IP-CIDR,0.0.0.0/0,no-resolve", "IP-CIDR,8.8.8.8/32", "DOMAIN-KEYWORD,*"):
            with self.subTest(line=line), self.assertRaises(ValueError):
                awa.parse(upstream(line))
        for source in ("<html>Error</html>", upstream(), upstream("DOMAIN,a.test", "DOMAIN,a.test"),
                       upstream("DOMAIN,a.test").replace("lines: 1", "lines: 10")):
            with self.assertRaises(ValueError):
                awa.parse(source)
        with self.assertRaises(ValueError):
            awa.read_coverage("not a digest")
        with self.assertRaises(ValueError):
            awa.render("test", ["DOMAIN,a.test"], {awa.digest("DOMAIN,a.test")})


if __name__ == "__main__":
    unittest.main()
