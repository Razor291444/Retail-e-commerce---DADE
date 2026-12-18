"""Contrôle d'accès de la passerelle : Traefik demande ici, avant chaque appel, si la requête peut passer."""
from urllib.parse import urlsplit

from fastapi import FastAPI, Request
from fastapi.responses import Response

from common.observability import configure_observability, current_request_id
from common.permissions import find_rule
from common.security import InvalidAccessToken, JwksUnavailable, bearer_token, error, log_denied, verify_access_token

app = FastAPI(title="Zando - Contrôle d'accès de la passerelle")
configure_observability(app, "gateway-authz")


@app.get("/health", include_in_schema=False)
def health():
    return {"status": "ok", "service": "gateway-authz"}


@app.api_route("/authorize", methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])
def authorize(request: Request):
    path = urlsplit(request.headers.get("X-Forwarded-Uri", "/")).path
    method = request.headers.get("X-Forwarded-Method", request.method).upper()
    token = bearer_token(request.headers.get("Authorization"))
    rule = find_rule(method, path)
    if token is None and rule and rule.public:         # parcourir la boutique ne demande pas de compte
        return Response(status_code=204, headers={"X-Request-ID": current_request_id()})
    if token is None:
        log_denied(401, "missing_token", method, path)
        return error("UNAUTHORIZED", "Connexion requise.", 401)
    try:
        claims = verify_access_token(token)
    except JwksUnavailable:
        return error("AUTH_UNAVAILABLE", "Vérification du jeton indisponible.", 503)
    except InvalidAccessToken:
        log_denied(401, "invalid_token", method, path)
        return error("UNAUTHORIZED", "Session expirée ou jeton invalide.", 401)
    if rule is None:                                   # refus par défaut : route non déclarée
        log_denied(404, "unknown_route", method, path, claims)
        return error("NOT_FOUND", "Cette route n'existe pas.", 404)
    if not rule.roles.intersection(claims["roles"]):
        log_denied(403, "insufficient_role", method, path, claims)
        return error("FORBIDDEN", "Votre rôle ne permet pas cette action.", 403)
    return Response(status_code=204, headers={"X-Request-ID": current_request_id()})
