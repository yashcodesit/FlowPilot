"""Run on a trusted Windows host with a private age identity and a dedicated archive directory."""
import os
import subprocess
import sys
from io import StringIO
from pathlib import Path

import certifi
from dotenv import dotenv_values
from sqlalchemy.engine import make_url

from backup import backup, replicate


def connection_settings(path: Path) -> dict[str, str]:
    with path.open(encoding="utf-8-sig") as source:
        lines = (line for line in source if line.partition("=")[0].strip() == "MIGRATION_DATABASE_URL")
        settings = dotenv_values(stream=StringIO("".join(lines)), interpolate=False)
    url = make_url(settings["MIGRATION_DATABASE_URL"])
    if not (url.host and url.host.endswith(".neon.tech") and url.username and url.password and url.database):
        raise ValueError("Expected a direct Neon connection")
    return {
        "PGHOST": url.host, "PGPORT": str(url.port or 5432), "PGDATABASE": url.database,
        "PGUSER": url.username, "PGPASSWORD": url.password,
        "PGSSLMODE": "verify-full", "PGSSLROOTCERT": certifi.where(),
        "PGCHANNELBINDING": "require", "PGCONNECT_TIMEOUT": "30",
        "PGOPTIONS": "-c default_transaction_read_only=on",
    }


if __name__ == "__main__":
    try:
        home = Path(os.environ["LOCALAPPDATA"]) / "FlowPilot"
        identity = home / "Keys" / "backup.agekey"
        recipient = subprocess.check_output(
            ["age-keygen", "-y", str(identity)], text=True, stderr=subprocess.DEVNULL,
        ).strip()
        archive = backup(home / "Backups", recipient, identity=identity,
                         connection=connection_settings(Path(sys.argv[1])))
        if len(sys.argv) > 2:
            replicate(archive, Path(sys.argv[2]))
        print("Verified encrypted archive", archive.name)
    except Exception as exc:
        raise SystemExit(f"Daily backup failed ({type(exc).__name__})") from None
