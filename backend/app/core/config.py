import os
from dotenv import load_dotenv

load_dotenv()

DEFAULT_JWT_ALGORITHM = "HS256"
DEFAULT_ACCESS_TOKEN_EXPIRE_MINUTES = 60

JWT_ALGORITHM = os.getenv("JWT_ALGORITHM", DEFAULT_JWT_ALGORITHM)
ACCESS_TOKEN_EXPIRE_MINUTES = int(os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES", str(DEFAULT_ACCESS_TOKEN_EXPIRE_MINUTES)))


def get_jwt_secret_key() -> str:
    """Retrieve the JWT secret key from the environment. Fail safely if missing."""
    key = os.getenv("JWT_SECRET_KEY")
    if not key or not key.strip():
        raise RuntimeError(
            "Authentication is not configured. Missing JWT_SECRET_KEY environment variable. "
            "Please configure JWT_SECRET_KEY in your .env file."
        )
    return key.strip()
