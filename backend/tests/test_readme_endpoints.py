import re
from pathlib import Path

from app.main import app


def test_documented_endpoints_match_openapi():
    readme = (Path(__file__).resolve().parents[2] / "README.md").read_text(encoding="utf-8")
    paths = app.openapi()["paths"]
    examples = re.findall(r"^(GET|POST|PATCH|DELETE) +(/\S+)$", readme, re.MULTILINE)
    tables = re.findall(r"^\| `(GET|POST|PATCH|DELETE)` \| `(/[^ `]+)` \|", readme, re.MULTILINE)
    assert examples and tables
    for method, path in examples + tables:
        assert method.lower() in paths.get(path, {}), f"{method} {path}"
