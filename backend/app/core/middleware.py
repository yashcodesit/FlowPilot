import logging
from fastapi.responses import JSONResponse
from app.core.config import MAX_REQUEST_BODY_SIZE_BYTES

logger = logging.getLogger(__name__)


class RequestBodyTooLargeError(Exception):
    """Raised when the streaming request payload exceeds the allowed size threshold."""
    def __init__(self, max_size: int):
        self.max_size = max_size
        super().__init__(f"Request body exceeds maximum size of {max_size} bytes.")


class RequestSizeLimitMiddleware:
    """
    ASGI middleware that enforces a maximum request body size limit.
    Checks Content-Length header upfront to reject oversized requests immediately,
    and wraps the receive stream to guard against oversized chunked/streaming payloads.
    Returns HTTP 413 Payload Too Large.
    """

    def __init__(self, app, max_size: int = MAX_REQUEST_BODY_SIZE_BYTES):
        self.app = app
        self.max_size = max_size

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        # 1. Fast-path check via Content-Length header
        for key, val in scope.get("headers", []):
            if key.lower() == b"content-length":
                try:
                    content_length = int(val.decode("latin1"))
                    if content_length > self.max_size:
                        logger.warning(
                            "Rejected oversized request (%s bytes > limit %s bytes) to %s",
                            content_length,
                            self.max_size,
                            scope.get("path"),
                        )
                        response = JSONResponse(
                            status_code=413,
                            content={
                                "detail": f"Request body too large. Maximum allowed size is {self.max_size} bytes."
                            },
                        )
                        await response(scope, receive, send)
                        return
                except ValueError:
                    pass
                break

        # 2. Guard for chunked/streaming transfers
        bytes_received = 0

        async def limited_receive():
            nonlocal bytes_received
            message = await receive()
            if message["type"] == "http.request":
                bytes_received += len(message.get("body", b""))
                if bytes_received > self.max_size:
                    logger.warning(
                        "Streaming request exceeded size limit (%s bytes > limit %s bytes) to %s",
                        bytes_received,
                        self.max_size,
                        scope.get("path"),
                    )
                    raise RequestBodyTooLargeError(self.max_size)
            return message

        try:
            await self.app(scope, limited_receive, send)
        except RequestBodyTooLargeError:
            response = JSONResponse(
                status_code=413,
                content={
                    "detail": f"Request body too large. Maximum allowed size is {self.max_size} bytes."
                },
            )
            await response(scope, receive, send)
