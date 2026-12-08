"""Punt 1: geen geheimen in de repo."""
import hashlib
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]

# SHA-256 of passwords that leaked earlier, so the test does not repeat them.
LEAKED = {
    "a3d77b1b41209e095518de6e0f6a3cfb02dcd2b08391335d911e47759faa1689",  # old System Administrator password
    "26aeef8033e8e5c78f760e597730311813f5cdc15c2410ac1e0cb16a4e5378f5",  # old presenter test password
    "82ebd6020392cf7030e7befe9b53d8d550f734ed2ca67381f7aaee59af0d3425",  # old permissions-test presenter password
}
# API keys of the old deploy service started with this prefix.
API_KEY = re.compile(r"\bclara_[A-Za-z0-9_-]{24,}")
WORD = re.compile(r"[A-Za-z0-9_\-!@#$%^&*+=.]{8,64}")


def _tracked_text_files():
    out = subprocess.check_output(["git", "ls-files"], cwd=ROOT, text=True).split()
    for name in out:
        path = ROOT / name
        if name.startswith("frontend/public/tinymce/") or not path.is_file():
            continue
        try:
            yield name, path.read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            continue


def test_no_leaked_password_or_deploy_key():
    hits = []
    for name, text in _tracked_text_files():
        if API_KEY.search(text):
            hits.append(f"{name}: deploy API key")
        for word in set(WORD.findall(text)):
            if hashlib.sha256(word.encode()).hexdigest() in LEAKED:
                hits.append(f"{name}: leaked password")
    assert not hits, hits


def test_agent_notes_and_test_reports_are_gone():
    tracked = subprocess.check_output(["git", "ls-files"], cwd=ROOT, text=True).split()
    for prefix in ("memory/", "test_reports/", ".screenshots/", "Rundown screen"):
        assert not any(t.startswith(prefix) for t in tracked), prefix
    assert not any(re.fullmatch(r"api_.*\.jpg", t) for t in tracked)
    assert "memory/" in (ROOT / ".gitignore").read_text()


def test_tests_take_credentials_from_the_environment():
    conftest = (ROOT / "backend/tests/conftest.py").read_text()
    assert "TEST_ADMIN_EMAIL" in conftest and "TEST_ADMIN_PASSWORD" in conftest


def test_secret_scan_runs_in_ci_and_pre_commit():
    assert "gitleaks" in (ROOT / ".github/workflows/security.yml").read_text()
    assert "gitleaks" in (ROOT / ".pre-commit-config.yaml").read_text()
