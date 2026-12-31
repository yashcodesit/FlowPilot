"""Stream a PostgreSQL custom archive into age. No plaintext archive on disk."""
import os
from datetime import datetime, timezone
from pathlib import Path
import subprocess
import tempfile


def backup(directory: Path, recipient: str) -> Path:
    if not os.getenv("PGSERVICE") or not recipient.startswith("age1"):
        raise ValueError("Configure PGSERVICE and BACKUP_RECIPIENT.")
    directory = directory.resolve(strict=True)
    if directory.is_relative_to(Path(__file__).resolve().parents[2]):
        raise ValueError("Choose a backup directory outside the repository.")
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    target = directory / f"flowpilot-{stamp}.dump.age"
    with tempfile.TemporaryDirectory(dir=directory) as staging:
        partial = Path(staging) / "archive"
        with partial.open("xb") as output, subprocess.Popen(
            ["pg_dump", "--format=custom", "--no-password"],
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        ) as dump:
            try:
                encrypted = subprocess.run(
                    ["age", "-r", recipient], stdin=dump.stdout, stdout=output, stderr=subprocess.DEVNULL,
                    check=False,
                )
            finally:
                dump.stdout.close()
            if dump.wait() or encrypted.returncode or not output.tell():
                raise RuntimeError("Backup failed")
        partial.rename(target)
    return target


if __name__ == "__main__":
    try:
        archive = backup(Path(os.environ["BACKUP_DIRECTORY"]), os.environ["BACKUP_RECIPIENT"])
        print("Encrypted archive created", archive.name)
    except (OSError, KeyError, ValueError, RuntimeError) as exc:
        raise SystemExit(f"Backup failed ({type(exc).__name__}). Check configuration and connectivity.") from None
