"""Only the Windows checkout explicitly registered by its owner uses the private file."""
import os
from pathlib import Path

from dotenv import load_dotenv


def load_environment():
    local = os.getenv("LOCALAPPDATA")
    if local:
        private = Path(local) / "FlowPilot"
        marker = private / "checkout.txt"
        if marker.is_file() and Path(marker.read_text(encoding="utf-8-sig").strip()) == Path(__file__).resolve().parents[2]:
            return load_dotenv(private / "backend.env")
    return load_dotenv()
