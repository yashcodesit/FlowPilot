from datetime import datetime, timezone
from unittest.mock import patch

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

from app.core import security


def test_hs256_session_issued_by_python_jose(monkeypatch):
    # Issued by python-jose 3.5.0 for the one-hour window starting 2024-01-01 UTC.
    monkeypatch.setenv("JWT_SECRET_KEY", "legacy-compatibility-fixture-only".ljust(48, "."))
    token = (
        "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9."
        "eyJzdWIiOiI0MiIsImlhdCI6MTcwNDA2NzIwMCwiZXhwIjoxNzA0MDcwODAwfQ."
        "02WNNHuxztPTAeU59U3i_2SsEB9YmFzGQJFjpRTCj34"
    )
    with patch("jwt.api_jwt.datetime", wraps=datetime) as clock:
        clock.now.return_value = datetime(2024, 1, 1, 0, 30, tzinfo=timezone.utc)
        assert security.decode_access_token(token)["sub"] == "42"


def test_rsa_configuration_can_issue_and_verify(monkeypatch):
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pem = private_key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption(),
    )
    monkeypatch.setenv("JWT_SECRET_KEY", pem.decode("ascii"))
    monkeypatch.setattr(security, "JWT_ALGORITHM", "RS256")
    assert security.decode_access_token(security.create_access_token(subject=42))["sub"] == "42"
