import pytest
from fastapi.testclient import TestClient

from app.core.config import get_jwt_secret_key
from app.main import app


@pytest.mark.parametrize("key", ["", "a" * 31, 'your_jwt_secret_key_here_change_for_production'], ids=["blank", "short", "placeholder"])
def test_startup_rejects_invalid_signing_key(monkeypatch, key):
    monkeypatch.setenv("JWT_SECRET_KEY", key)
    with pytest.raises(RuntimeError, match="JWT_SECRET_KEY"), TestClient(app):
        pass


def test_hs256_counts_utf8_bytes(monkeypatch):
    key = "\u00e9" * 16
    monkeypatch.setenv("JWT_SECRET_KEY", key)
    assert get_jwt_secret_key() == key
