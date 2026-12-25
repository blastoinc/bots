"""Tests for blastospec_coverage.py. Run: python3 scripts/test_blastospec_coverage.py"""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
import blastospec_coverage as coverage

REPO = Path(__file__).resolve().parent.parent
SCRIPT = REPO / "scripts" / "blastospec_coverage.py"


def found(source):
    return {(method + " " + path).strip() for method, path in coverage.blasto_routes(source)}


class BlastoRoutes(unittest.TestCase):
    def test_absolute_routes(self):
        cases = {
            '@GET("/reports")': "GET /reports",
            '@post("/api/reports")': "POST /api/reports",
            'if (action === "PUT /api/reports") {}': "PUT /api/reports",
            'if (action === "GET /device") {}': "GET /device",
            'if (path == "/api/reports") {}': "/api/reports",
            'if (path === "/reports") {}': "/reports",
            'if (url.pathname === "/reports") {}': "/reports",
            'return `/icons/${name}.svg` === path;': "/icons/${name}.svg",
            'const paths = ["/api/reports"];': "/api/reports",
        }
        for source, route in cases.items():
            with self.subTest(source):
                self.assertIn(route, found(source))

    def test_match_arms(self):
        source = 'match (path) { "/api/a" => one(), "/b" | "/c" => two(), _ => none() }'
        self.assertEqual(found(source), {"/api/a", "/b", "/c"})

    def test_prefixes(self):
        source = '''
            if (path.startsWith("/api/v1/files/")) {}
            if (action.startsWith("POST /api/totp/")) {}
            const file = action.stripPrefix("GET packages/");
            if (value.startsWith("https://") || value.startsWith("bearer ")) {}
        '''
        self.assertEqual(found(source), {"/api/v1/files/*", "POST /api/totp/*", "GET packages/*"})

    def test_guarded_roots_and_path_lists(self):
        self.assertEqual(found('if (under(path, "/api/email")) {}'), {"/api/email/**"})
        self.assertEqual(found('if (["/a", "/b/c"].includes(path)) {}'), {"/a", "/b/c"})

    def test_method_lists_are_not_routes(self):
        self.assertEqual(found('if (path === "/secrets") return "GET POST";'), {"/secrets"})

    def test_relative_tables(self):
        self.assertEqual(found('if (key === "POST audit/:id/undo") {}'), {"POST audit/:id/undo"})

    def test_comments_and_assertions_are_not_routes(self):
        source = '''
            /// Answers "GET /api/comment".
            /* path === "/api/block" */
            const link = "https://example.test"; if (path === "/api/real") {}
test(command("route.resolve", ["GET", "/api/absent; still a string"]) ===
    "missing /api/absent");
test(route("GET /api/absent") === "missing");
if (path === "/api/after") {}
        '''
        self.assertEqual(found(source), {"/api/real", "/api/after"})

    def test_repository_route_tables_are_scanned(self):
        routes = coverage.code_routes(REPO)
        for route in ["GET /healthz", "/api/workers", "/api/email/**", "/api/vcs/*", "POST /api/trust/approvals/{}/approve",
                      "/api/secrets/match", "/api/connectors/1password/vaults"]:
            with self.subTest(route):
                self.assertTrue(routes.get(route, "").endswith(".blasto"))

    def test_code_routes_ignores_commented_out_routes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "blasto").mkdir()
            (root / "blasto/routes.blasto").write_text('''
// path === "/api/retired"
// if (request === "GET /api/retired-too") return "old";
/* url.pathname === "/api/retired-block" */
if (path === "/api/live") return "live"; // path === "/api/retired-inline"
''', encoding="utf-8")
            self.assertEqual(coverage.code_routes(root), {"/api/live": "blasto/routes.blasto"})

    def test_mounted_tables_use_the_public_path(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "blasto").mkdir()
            (root / "blasto/trust.blasto").write_text('if (route === "GET /usage") {}', encoding="utf-8")
            self.assertEqual(set(coverage.code_routes(root)), {"GET /api/trust/usage"})


class Enforcement(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.write("CLAUDE.md", "Read spec/service.blastospec.")
        self.write("AGENTS.md", "Read spec/service.blastospec.")
        self.write(coverage.SETTINGS_FILE, (REPO / coverage.SETTINGS_FILE).read_text(encoding="utf-8"))
        self.spec("/api/listed")

    def write(self, name, text):
        file = self.root / name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(text, encoding="utf-8")

    def spec(self, *paths):
        self.write("spec/service.blastospec", json.dumps({"endpoints": [{"method": "GET", "path": p} for p in paths]}))

    def check(self, **variables):
        env = {k: v for k, v in os.environ.items() if not k.startswith("BLASTOSPEC_") and k != "GITHUB_ACTIONS"}
        done = subprocess.run([sys.executable, str(SCRIPT), "--root", str(self.root)], env={**env, **variables}, capture_output=True, text=True)
        return done.returncode, done.stdout

    def test_repository_requires_coverage_and_spec(self):
        level = json.loads((REPO / coverage.SETTINGS_FILE).read_text(encoding="utf-8"))
        self.assertEqual((level["coverage_check"], level["require_spec"]), ("required", "required"))

    def test_listed_route_passes(self):
        self.write("blasto/routes.blasto", 'if (action === "GET /api/listed") {}')
        # The workflow passes unset repository variables as empty strings.
        self.assertEqual(self.check(BLASTOSPEC_COVERAGE_CHECK="", BLASTOSPEC_REQUIRE_SPEC="")[0], 0)

    def test_unlisted_routes_fail(self):
        for source in ['if (action === "GET /api/extra") {}', 'if (action === "GET /extra") {}', 'if (path.startsWith("/api/extra/")) {}',
                       'if (under(path, "/api/extra")) {}', 'if (["/extra"].includes(path)) {}']:
            with self.subTest(source):
                self.write("blasto/routes.blasto", source)
                code, output = self.check()
                self.assertEqual(code, 1, output)
                self.assertIn("extra", output)
                self.assertIn("(blasto/routes.blasto) is not listed", output)

    def test_unlisted_command_fails(self):
        self.write("blasto/help.blasto", "const help = `\n  blasto extra\n`;")
        code, output = self.check()
        self.assertEqual(code, 1, output)
        self.assertIn("CLI command 'blasto extra'", output)

    def test_guarded_root_needs_whole_segments(self):
        self.write("blasto/routes.blasto", 'if (under(path, "/api/email")) {}')
        self.spec("/api/emails")
        self.assertEqual(self.check()[0], 1)
        for path in ["/api/email", "/api/email/status"]:
            self.spec(path)
            self.assertEqual(self.check()[0], 0)

    def test_relative_route_needs_an_entry_under_its_prefix(self):
        self.write("blasto/routes.blasto", 'if (path.startsWith("/api/vcs/")) {}')
        self.write("blasto/vcs.blasto", 'if (key === "GET usage") {}')
        self.spec("/api/vcs/repos", "/api/other/usage")
        self.assertEqual(self.check()[0], 1)
        self.spec("/api/vcs/usage")
        self.assertEqual(self.check()[0], 0)

    def test_missing_spec_or_pointer_fails(self):
        self.write("AGENTS.md", "No pointer.")
        self.assertEqual(self.check()[0], 1)
        self.write("AGENTS.md", "Read spec/service.blastospec.")
        (self.root / "spec/service.blastospec").unlink()
        self.assertEqual(self.check()[0], 1)


if __name__ == "__main__":
    unittest.main()
