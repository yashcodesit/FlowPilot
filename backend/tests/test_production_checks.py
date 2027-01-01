import json

import pytest

from scripts import check_production as monitor


@pytest.mark.parametrize("error", [None, "site", "health", "plan"])
def test_monitor(monkeypatch, error):
    def fetch(url, payload=None):
        if url.startswith(monitor.SITE):
            return b"" if error == "site" else b'<div id="root">'
        if url.endswith("/health"):
            return json.dumps({"status": "healthy", "recent_failure": error == "health"})
        assert url.endswith("/workflows/sample")
        return json.dumps({"working_days_required": 22, "fits": error == "plan", "is_persisted": False})

    monkeypatch.setattr(monitor, "fetch", fetch)
    if error:
        with pytest.raises(RuntimeError):
            monitor.check()
    else:
        monitor.check()
