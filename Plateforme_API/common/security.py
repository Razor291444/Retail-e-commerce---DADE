import contextvars
import json
import logging
import os
import uuid
from functools import lru_cache
from typing import Any, Iterable

import jwt
from fastapi import HTTPException, Request
from fastapi.responses import JSONResponse
from jwt import PyJWKClient, PyJWKClientConnectionError, PyJWKClientError
from starlette.middleware.base import BaseHTTPMiddleware

KNOWN_ROLES = {
    "admin",
    "catalog_manager",
    "analyst",
    "logistics",
    "service_account",
    "customer",
}
request_id_context: contextvars.ContextVar[str] = contextvars.ContextVar(
    "request_id", default="-"
)


class JsonLogFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        return json.dumps(
            {
                "timestamp": self.formatTime(record, "%Y-%m-%dT%H:%M:%S%z"),
                "level": record.levelname,
                "logger": record.name,
                "message": record.getMessage(),
                "request_id": request_id_context.get(),
            },
            ensure_ascii=True,
        )


def configure_json_logging() -> None:
    handler = logging.StreamHandler()
    handler.setFormatter(JsonLogFormatter())
    logging.basicConfig(level=logging.INFO, handlers=[handler], force=True)
    for name in ("uvicorn", "uvicorn.error", "uvicorn.access"):
        logger = logging.getLogger(name)
        logger.handlers.clear()
        logger.propagate = True
    logging.getLogger("uvicorn.access").disabled = True


class RequestContextMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        candidate = request.headers.get("X-Request-ID", "")
        try:
            parsed = uuid.UUID(candidate)
            request_id = str(parsed) if parsed.version == 4 else str(uuid.uuid4())
        except (ValueError, AttributeError):
            request_id = str(uuid.uuid4())
        token = request_id_context.set(request_id)
        request.state.request_id = request_id
        try:
            response = await call_next(request)
            response.headers["X-Request-ID"] = request_id
            return response
        finally:
            request_id_context.reset(token)


class JwtAuthenticationMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, excluded_paths: Iterable[str] = ("/health",)):
        super().__init__(app)
        self.excluded_paths = set(excluded_paths)

    async def dispatch(self, request: Request, call_next):
        if request.url.path in self.excluded_paths:
            return await call_next(request)
        token = bearer_token(request.headers.get("Authorization"))
        if token is None:
            return JSONResponse(
                {"code": "UNAUTHORIZED", "message": "Bearer token required"},
                status_code=401,
            )
        try:
            request.state.claims = verify_access_token(token)
        except JwksUnavailable:
            return JSONResponse(
                {"code": "AUTH_SERVICE_UNAVAILABLE", "message": "Token verification unavailable"},
                status_code=503,
            )
        except InvalidAccessToken:
            return JSONResponse(
                {"code": "UNAUTHORIZED", "message": "Invalid bearer token"},
                status_code=401,
            )
        return await call_next(request)


class InvalidAccessToken(Exception):
    pass


class JwksUnavailable(Exception):
    pass


@lru_cache(maxsize=8)
def _jwks_client(uri: str) -> PyJWKClient:
    return PyJWKClient(uri, cache_jwk_set=True, lifespan=300, timeout=3)


def bearer_token(header: str | None) -> str | None:
    if not header:
        return None
    scheme, separator, credentials = header.partition(" ")
    if not separator or scheme.lower() != "bearer" or not credentials.strip():
        return None
    return credentials.strip()


def verify_access_token(token: str) -> dict[str, Any]:
    jwks_uri = os.getenv(
        "AUTH_JWKS_URL", "http://java-auth-service:8005/.well-known/jwks.json"
    )
    try:
        key = _jwks_client(jwks_uri).get_signing_key_from_jwt(token)
        claims = jwt.decode(
            token,
            key.key,
            algorithms=["RS256"],
            options={"require": ["sub", "roles", "iat", "exp"]},
        )
    except PyJWKClientConnectionError as exc:
        raise JwksUnavailable from exc
    except (PyJWKClientError, jwt.PyJWTError, TypeError, ValueError) as exc:
        raise InvalidAccessToken from exc
    roles = claims.get("roles")
    if (
        set(claims) != {"sub", "roles", "iat", "exp"}
        or not isinstance(claims.get("sub"), str)
        or not isinstance(roles, list)
        or not roles
        or any(not isinstance(role, str) or role not in KNOWN_ROLES for role in roles)
        or len(roles) != len(set(roles))
    ):
        raise InvalidAccessToken
    return claims


def authorize_claims(claims: dict[str, Any], allowed_roles: Iterable[str]) -> None:
    if not set(claims.get("roles", ())).intersection(allowed_roles):
        raise HTTPException(
            status_code=403,
            detail={"code": "FORBIDDEN", "message": "Insufficient role"},
        )


def authorize(request: Request, allowed_roles: Iterable[str]) -> dict[str, Any]:
    claims = getattr(request.state, "claims", None)
    if claims is None:
        raise HTTPException(
            status_code=401,
            detail={"code": "UNAUTHORIZED", "message": "Bearer token required"},
        )
    authorize_claims(claims, allowed_roles)
    return claims


def install_security(app, excluded_paths: Iterable[str] = ("/health",)) -> None:
    app.add_middleware(
        JwtAuthenticationMiddleware,
        excluded_paths=tuple(excluded_paths),
    )
    app.add_middleware(RequestContextMiddleware)
