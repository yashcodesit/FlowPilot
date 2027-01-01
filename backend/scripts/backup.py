"""Stream a PostgreSQL custom archive into age. No plaintext archive on disk."""
import os
import filecmp
import re
import shutil
from datetime import datetime, timedelta, timezone
from pathlib import Path
import subprocess
import tempfile


def verify(archive: Path, identity: Path):
    # Read the entire archive, including table data, without connecting to a database.
    with subprocess.Popen(
        ["age", "-d", "-i", str(identity), str(archive)],
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
    ) as decrypted:
        try:
            result = subprocess.run(
                ["pg_restore", "--file=-"], stdin=decrypted.stdout,
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False,
            )
        finally:
            decrypted.stdout.close()
        if decrypted.wait() or result.returncode:
            raise RuntimeError("Archive verification failed")


def expire(directory: Path, now: datetime):
    for path in directory.glob("flowpilot-*.dump.age"):
        try:
            created = datetime.strptime(path.name, "flowpilot-%Y%m%dT%H%M%S%fZ.dump.age")
        except ValueError:
            continue
        if created.replace(tzinfo=timezone.utc) < now - timedelta(days=14) and not path.is_symlink():
            path.unlink()


def replicate(archive: Path, directory: Path):
    """Copy only a verified age archive. Never copy credentials or the private identity."""
    if archive.is_symlink() or not re.fullmatch(r"flowpilot-\d{8}T\d{12}Z\.dump\.age", archive.name):
        raise ValueError("Unexpected backup filename")
    with archive.open("rb") as source:
        if source.readline(32) != b"age-encryption.org/v1\n":
            raise ValueError("Expected an age archive")
    directory.mkdir(exist_ok=True)
    target = directory / archive.name
    with tempfile.TemporaryDirectory(dir=directory) as staging:
        partial = Path(staging) / archive.name
        shutil.copyfile(archive, partial)
        if not filecmp.cmp(archive, partial, shallow=False):
            raise RuntimeError("Backup copy failed")
        partial.replace(target)
    expire(directory, datetime.now(timezone.utc))


def backup(directory: Path, recipient: str, *, identity: Path | None = None,
           connection: dict[str, str] | None = None) -> Path:
    if not (connection or os.getenv("PGSERVICE")) or not recipient.startswith("age1"):
        raise ValueError("Configure PGSERVICE and BACKUP_RECIPIENT.")
    directory = directory.resolve(strict=True)
    if directory.is_relative_to(Path(__file__).resolve().parents[2]):
        raise ValueError("Choose a backup directory outside the repository.")
    now = datetime.now(timezone.utc)
    stamp = now.strftime("%Y%m%dT%H%M%S%fZ")
    target = directory / f"flowpilot-{stamp}.dump.age"
    with tempfile.TemporaryDirectory(dir=directory) as staging:
        partial = Path(staging) / "archive"
        with partial.open("xb") as output, subprocess.Popen(
            ["pg_dump", "--format=custom", "--no-password"],
            env={**os.environ, **(connection or {})},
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
        if identity:
            verify(partial, identity)
        partial.rename(target)
    if identity:
        expire(directory, now)
    return target


if __name__ == "__main__":
    try:
        archive = backup(Path(os.environ["BACKUP_DIRECTORY"]), os.environ["BACKUP_RECIPIENT"])
        print("Encrypted archive created", archive.name)
    except (OSError, KeyError, ValueError, RuntimeError) as exc:
        raise SystemExit(f"Backup failed ({type(exc).__name__}). Check configuration and connectivity.") from None
