import runpy
from pathlib import Path
from unittest.mock import patch

import pytest


def test_private_settings_only_for_registered_checkout(tmp_path, monkeypatch):
    from app.core import environment

    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path))
    private = tmp_path / "FlowPilot"
    private.mkdir()
    marker = private / "checkout.txt"
    with patch.object(environment, "load_dotenv") as load:
        marker.write_text(str(tmp_path))
        environment.load_environment()
        load.assert_called_once_with()
        marker.write_text(str(Path(environment.__file__).resolve().parents[2]))
        environment.load_environment()
        load.assert_called_with(private / "backend.env")


@pytest.mark.parametrize("offline", [True, False])
def test_alembic_uses_migration_credentials(monkeypatch, offline):
    monkeypatch.setenv("DATABASE_URL", "sqlite:///runtime")
    monkeypatch.setenv("MIGRATION_DATABASE_URL", "sqlite:///migration")
    env_file = Path(__file__).resolve().parents[1] / "migrations" / "env.py"
    with patch("alembic.context") as context, patch("sqlalchemy.engine_from_config") as engine_factory:
        context.is_offline_mode.return_value = offline
        context.config.config_file_name = None
        context.config.get_section.return_value = {}
        runpy.run_path(str(env_file))

    if offline:
        assert context.configure.call_args.kwargs["url"] == "sqlite:///migration"
    else:
        assert engine_factory.call_args.args[0]["sqlalchemy.url"] == "sqlite:///migration"
