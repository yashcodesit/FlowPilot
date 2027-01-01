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


@pytest.mark.parametrize("failure", [True, False])
def test_verified_retention(monkeypatch, tmp_path, failure):
    old = tmp_path / "flowpilot-20200101T090000000000Z.dump.age"
    other = tmp_path / "flowpilot-manual.dump.age"
    old.touch()
    other.touch()
    process = MagicMock()
    process.__enter__.return_value = process
    process.wait.return_value = 0
    monkeypatch.setattr(backup.subprocess, "Popen", lambda *args, **kwargs: process)

    def run(command, **kwargs):
        if command[0] == "age":
            kwargs["stdout"].write(b"encrypted")
            return MagicMock(returncode=0)
        assert command == ["pg_restore", "--file=-"]
        return MagicMock(returncode=int(failure))

    monkeypatch.setattr(backup.subprocess, "run", run)
    options = dict(identity=tmp_path / "identity", connection={"PGHOST": "fixture"})
    if failure:
        with pytest.raises(RuntimeError):
            backup.backup(tmp_path, "age1fixture", **options)
        assert set(tmp_path.iterdir()) == {old, other}
    else:
        current = backup.backup(tmp_path, "age1fixture", **options)
        assert set(tmp_path.iterdir()) == {current, other}
