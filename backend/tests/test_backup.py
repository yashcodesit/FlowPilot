from unittest.mock import MagicMock

import pytest

from scripts import backup


@pytest.mark.parametrize("dump_status,age_status", [(0, 0), (1, 0), (0, 1)])
def test_publish_only_complete_encrypted_archives(monkeypatch, tmp_path, dump_status, age_status):
    monkeypatch.setenv("PGSERVICE", "fixture")
    process = MagicMock()
    process.__enter__.return_value = process
    process.wait.return_value = dump_status
    monkeypatch.setattr(backup.subprocess, "Popen", lambda *args, **kwargs: process)

    def encrypt(command, **options):
        assert command[:2] == ["age", "-r"]
        assert options["stdin"] is process.stdout
        options["stdout"].write(b"mock encrypted bytes")
        return MagicMock(returncode=age_status)

    monkeypatch.setattr(backup.subprocess, "run", encrypt)
    if dump_status or age_status:
        with pytest.raises(RuntimeError):
            backup.backup(tmp_path, "age1fixture")
        assert not list(tmp_path.iterdir())
    else:
        result = backup.backup(tmp_path, "age1fixture")
        assert result.name.endswith(".dump.age") and result.stat().st_size > 0
