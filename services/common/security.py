"""Authentification (401) et rôles (403). Chaque service vérifie lui-même le JWT, même derrière la passerelle."""
from __future__ import annotations

import logging
import os
from collections.abc import Iterable
from functools import lru_cache
from typing import Any

import jwt
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from jwt import PyJWKClient, PyJWKClientConnectionError, PyJWKClientError
from prometheus_client import Counter

from common.permissions import KNOWN_ROLES, find_rule, roles_for

ACCESS_LOG = logging.getLogger("security.access")
DENIED = Counter("authz_denied_total", "Requêtes refusées par le contrôle d'accès.", ("status", "reason"))
for _status, _reason in (("401", "missing_token"), ("401", "invalid_token"), ("403", "insufficient_role"), ("404", "unknown_route")):
    DENIED.labels(_status, _reason)     # part de 0 : sinon Prometheus ne voit pas le premier refus
JWKS_URL = os.getenv("AUTH_JWKS_URL", "http://auth-service:8005/.well-known/jwks.json")
REQUIRED_CLAIMS = ("sub", "roles", "iat", "exp")


class InvalidAccessToken(Exception):
    """Jeton absent, expiré, mal signé ou mal formé."""


class JwksUnavailable(Exception):
    """Les clés publiques du service Auth sont injoignables."""


@lru_cache(maxsize=4)
def _jwks_client(uri: str) -> PyJWKClient:
    return PyJWKClient(uri, cache_jwk_set=True, lifespan=3600, timeout=3)


def bearer_token(header: str | None) -> str | None:
    scheme, _, credentials = (header or "").partition(" ")
    return credentials.strip() or None if scheme.lower() == "bearer" else None


def verify_access_token(token: str) -> dict[str, Any]:
    try:
        key = _jwks_client(JWKS_URL).get_signing_key_from_jwt(token)
        claims = jwt.decode(token, key.key, algorithms=["RS256"], options={"require": list(REQUIRED_CLAIMS)})
    except PyJWKClientConnectionError as exc:
        raise JwksUnavailable from exc
    except (PyJWKClientError, jwt.PyJWTError, TypeError, ValueError) as exc:
        raise InvalidAccessToken from exc
    roles = claims.get("roles")
    if (not isinstance(claims.get("sub"), str) or not isinstance(roles, list) or not roles
            or any(role not in KNOWN_ROLES for role in roles)):
        raise InvalidAccessToken
    return claims


def log_denied(status: int, reason: str, method: str, path: str, claims: dict[str, Any] | None = None) -> None:
    """Trace chaque refus : date (dans le format du journal), utilisateur et action."""
    DENIED.labels(str(status), reason).inc()
    ACCESS_LOG.warning("access_denied", extra={
        "status_code": status, "reason": reason, "method": method, "route": path,
        "user": (claims or {}).get("sub", "anonyme"), "roles": (claims or {}).get("roles", []),
    })


def error(code: str, message: str, status: int, **extra: Any) -> JSONResponse:
    return JSONResponse({"code": code, "message": message, **extra}, status_code=status)


def current_claims(request: Request) -> dict[str, Any]:
    token = bearer_token(request.headers.get("Authorization"))
    if token is None:
        log_denied(401, "missing_token", request.method, request.url.path)
        raise HTTPException(401, {"code": "UNAUTHORIZED", "message": "Connexion requise."})
    try:
        claims = verify_access_token(token)
    except JwksUnavailable as exc:
        raise HTTPException(503, {"code": "AUTH_UNAVAILABLE", "message": "Vérification du jeton indisponible."}) from exc
    except InvalidAccessToken as exc:
        log_denied(401, "invalid_token", request.method, request.url.path)
        raise HTTPException(401, {"code": "UNAUTHORIZED", "message": "Session expirée ou jeton invalide."}) from exc
    request.state.claims = claims
    return claims


def require_role(roles: Iterable[str]):
    """Contrôle réutilisable : Depends(require_role({"admin"}))."""
    allowed = frozenset(roles)

    def check(request: Request, claims: dict[str, Any] = Depends(current_claims)) -> dict[str, Any]:
        if not allowed.intersection(claims["roles"]):
            log_denied(403, "insufficient_role", request.method, request.url.path, claims)
            raise HTTPException(403, {"code": "FORBIDDEN", "message": "Votre rôle ne permet pas cette action."})
        return claims

    return check


def allow(method: str, path: str):
    """Même contrôle, avec les rôles lus dans la matrice des droits. Route publique sans jeton : claims vide."""
    check = require_role(roles_for(method, path))
    if find_rule(method, path).public:
        def optional(request: Request) -> dict[str, Any]:
            return check(request, current_claims(request)) if bearer_token(request.headers.get("Authorization")) else {}
        return Depends(optional)
    return Depends(check)


def install_error_handlers(app: FastAPI) -> None:
    """Toutes les erreurs ont la même forme : {"code": ..., "message": ...}."""

    @app.exception_handler(HTTPException)
    async def http_error(_: Request, exc: HTTPException) -> JSONResponse:
        detail = exc.detail if isinstance(exc.detail, dict) else {"code": f"HTTP_{exc.status_code}", "message": str(exc.detail)}
        return JSONResponse(detail, status_code=exc.status_code, headers=exc.headers)

    @app.exception_handler(RequestValidationError)
    async def validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
        fields = [{"field": ".".join(str(p) for p in e["loc"][1:]), "message": e["msg"]} for e in exc.errors()]
        return error("VALIDATION_ERROR", "Données envoyées invalides.", 422, fields=fields)
