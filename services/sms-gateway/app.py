"""Envoi des SMS. Avec un compte Twilio : de vrais SMS. Sans compte : un téléphone de démonstration, visible sur ce PC seulement."""
from __future__ import annotations

import html
import logging
import os
import secrets
from collections import deque
from datetime import datetime
from zoneinfo import ZoneInfo

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import HTMLResponse, Response
from pydantic import BaseModel, Field

from common.observability import configure_observability
from common.security import bearer_token, error

SECRET = os.environ["SMS_GATEWAY_TOKEN"]
ACCOUNT, TOKEN, SENDER = (os.getenv(name, "") for name in ("TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_FROM"))
REAL = bool(ACCOUNT and TOKEN and SENDER)
LOG = logging.getLogger("sms")
inbox: deque[dict[str, str]] = deque(maxlen=10)

app = FastAPI(title="Zando - SMS", docs_url=None, openapi_url=None)
configure_observability(app, "sms-gateway")


class Sms(BaseModel):
    phone_number: str = Field(pattern=r"^\+[1-9][0-9]{7,14}$")
    code: str = Field(pattern=r"^[0-9]{6}$")


@app.get("/health", include_in_schema=False)
def health() -> dict[str, str | bool]:
    return {"status": "ok", "service": "sms-gateway", "real_sms": REAL}


@app.post("/sms", status_code=204)
def send(body: Sms, request: Request):
    if not secrets.compare_digest(bearer_token(request.headers.get("Authorization")) or "", SECRET):
        return error("UNAUTHORIZED", "Jeton interne invalide.", 401)
    text = f"Zando : votre code de connexion est {body.code}. Il est valable 5 minutes. Ne le donnez à personne."
    if REAL:
        try:
            httpx.post(f"https://api.twilio.com/2010-04-01/Accounts/{ACCOUNT}/Messages.json", auth=(ACCOUNT, TOKEN), timeout=10,
                       data={"To": body.phone_number, "From": SENDER, "Body": text}).raise_for_status()
        except httpx.HTTPError as exc:          # jamais le code ni le numéro dans les journaux
            LOG.error("sms_failed", extra={"status_code": getattr(getattr(exc, "response", None), "status_code", 0)})
            return error("SMS_FAILED", "Le fournisseur de SMS a refusé l'envoi.", 502)
    else:
        inbox.appendleft({"to": body.phone_number, "text": text, "at": datetime.now(ZoneInfo("Europe/Paris")).strftime("%H:%M:%S")})
    LOG.info("sms_sent")
    return Response(status_code=204)


PAGE = """<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="refresh" content="3">
<title>SMS de démonstration</title><style>body{font:16px system-ui;background:#f6f5f1;color:#12151c;max-width:420px;margin:32px auto;padding:0 16px}
h1{font-size:20px}p{color:#5b6270}article{background:#fff;border:1px solid #e4e2dc;border-radius:14px;padding:14px;margin:10px 0}small{color:#5b6270}</style>
<h1>Téléphone de démonstration</h1>__BODY__</html>"""


@app.get("/", response_class=HTMLResponse)
def phone() -> str:
    if REAL:
        return PAGE.replace("__BODY__", "<p>Les SMS partent vers les vrais téléphones.</p>")
    messages = "".join(f"<article><small>{m['at']} · {html.escape(m['to'])}</small><br>{html.escape(m['text'])}</article>" for m in inbox)
    return PAGE.replace("__BODY__", "<p>Les SMS envoyés par Zando arrivent ici.</p>" + (messages or "<p>Aucun SMS.</p>"))
