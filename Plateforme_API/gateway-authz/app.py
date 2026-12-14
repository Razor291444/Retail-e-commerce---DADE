from urllib.parse import urlsplit

from fastapi import FastAPI, Request
from fastapi.responses import Response

from common.security import (
    InvalidAccessToken,
    JwksUnavailable,
    bearer_token,
    configure_json_logging,
    install_security,
    verify_access_token,
)

configure_json_logging()
app = FastAPI(title="ReMarket Gateway Authorization")
install_security(app, excluded_paths=("/health", "/correlation", "/authorize"))


@app.get("/health")
def health():
    return {"status": "ok", "service": "gateway-authz"}


@app.api_route(
    "/correlation",
    methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
)
def correlation():
    return Response(status_code=204)


def required_roles(path: str, method: str) -> set[str] | None:
    if path == "/v1/graphql":
        return None
    if path == "/v1/auth/logout":
        return None
    if path == "/v1/admin" or path.startswith("/v1/admin/"):
        return {"admin"}
    if path == "/v1/orders":
        if method == "POST":
            return {"admin", "customer"}
        if method == "GET":
            return {"admin", "analyst", "logistics", "customer"}
    if path.startswith("/v1/orders/"):
        if method == "PATCH":
            return {"admin", "logistics"}
        if method == "GET":
            return {"admin", "analyst", "logistics", "customer"}
    if path.startswith("/v1/inventory/") or path == "/v1/inventory":
        if method == "GET":
            return {"admin", "analyst", "logistics", "service_account"}
        if method == "PUT":
            return {"admin", "logistics"}
        if method == "POST" and path.endswith(
            ("/reserve", "/release", "/confirm")
        ):
            return {"admin", "service_account"}
    if path.startswith("/v1/warehouses") or path == "/v1/warehouses":
        if method == "GET":
            return {"admin", "analyst", "logistics"}
        if method in {"POST", "PUT", "PATCH", "DELETE"}:
            return {"admin", "logistics"}
    if path == "/v1/payments" or path.startswith("/v1/payments/"):
        if method == "POST":
            return {"admin", "service_account"}
        if method == "GET":
            return {"admin", "analyst", "service_account"}
    return None


@app.api_route(
    "/authorize",
    methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
)
def authorize(request: Request):
    token = bearer_token(request.headers.get("Authorization"))
    if token is None:
        return Response(
            content='{"code":"UNAUTHORIZED","message":"Bearer token required"}',
            status_code=401,
            media_type="application/json",
        )
    try:
        claims = verify_access_token(token)
    except JwksUnavailable:
        return Response(
            content='{"code":"AUTH_SERVICE_UNAVAILABLE","message":"Token verification unavailable"}',
            status_code=503,
            media_type="application/json",
        )
    except InvalidAccessToken:
        return Response(
            content='{"code":"UNAUTHORIZED","message":"Invalid bearer token"}',
            status_code=401,
            media_type="application/json",
        )

    path = urlsplit(request.headers.get("X-Forwarded-Uri", "/")).path
    method = request.headers.get("X-Forwarded-Method", request.method).upper()
    allowed = required_roles(path, method)
    if allowed and not allowed.intersection(claims["roles"]):
        return Response(
            content='{"code":"FORBIDDEN","message":"Insufficient role"}',
            status_code=403,
            media_type="application/json",
        )
    return Response(
        status_code=204,
        headers={
            "X-Authenticated-Sub": claims["sub"],
            "X-Authenticated-Roles": ",".join(claims["roles"]),
        },
    )
