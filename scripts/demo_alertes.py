"""Démonstration des statuts et des alertes : python3 scripts/demo_alertes.py   (environ 2 minutes)

Provoque chaque fin de commande et chaque alerte, puis mesure le temps entre l'événement et l'alerte.
Les seuils et le stock modifiés sont remis comme avant.
"""
import time
import uuid
from datetime import datetime, timezone

from commun import call, login, order, products

token, client = login(), login("client")
failures = 0


def check(label, ok, detail=""):
    global failures
    failures += not ok
    print(f"  {'OK   ' if ok else 'ÉCHEC'} {label}{'  ' + str(detail) if detail != '' else ''}")


def stock_line(product_id):
    return call("GET", f"/v1/inventory/{product_id}", token=token)[1]["warehouses"][0]


def wait_alert(kind, match, bearer=token, status="active", seconds=100):
    """Attend l'alerte et renvoie le délai depuis l'appel."""
    started = time.time()
    while time.time() - started < seconds:
        for alert in call("GET", f"/v1/alerts?type={kind}&status={status}&limit=100", token=bearer)[1]["items"]:
            if match(alert):
                return alert, time.time() - started
        time.sleep(1)
    return None, seconds


def setting(key, value):
    call("PUT", "/v1/alerts/settings", {"key": key, "value": value}, token)


catalog = products(token)
product = catalog[0]
print("== Les statuts d'une commande")
before = stock_line(product["productId"])["available_quantity"]
_, waiting, _ = order(client, product, customer=None, card=None)
check("commander réserve le stock sans débiter", waiting.get("status") == "AWAITING_PAYMENT"
      and stock_line(product["productId"])["available_quantity"] == before - 1, waiting.get("status"))
status, body = call("POST", f"/v1/orders/{waiting['id']}/cancel", token=client)
check("annuler rend le stock", body.get("status") == "CANCELLED" and stock_line(product["productId"])["available_quantity"] == before, body.get("status"))
status, body = call("POST", f"/v1/orders/{waiting['id']}/payment", {}, client)
check("payer une commande annulée est refusé", status == 409, f"{status} {body.get('code')}")
_, waiting, _ = order(client, product, customer=None, card=None)
status, body = call("POST", f"/v1/orders/{waiting['id']}/payment", {"test_card": "refused"}, client)
refused = call("GET", f"/v1/orders/{waiting['id']}", token=client)[1]
check("carte refusée : stock rendu", refused["status"] == "PAYMENT_FAILED" and stock_line(product["productId"])["available_quantity"] == before, refused["status"])
refused_at = refused["updated_at"]
status, paid, _ = order(client, product, customer=None)
check("carte acceptée", paid.get("status") == "PAID", paid.get("status"))
paid_at = time.time()
for step in ("PREPARING", "DELIVERED"):
    status, body = call("PATCH", f"/v1/orders/{paid['id']}/status", {"status": step}, token)
    check(f"passage à {step}", body.get("status") == step)

print("== Les alertes calculées par Spark")
def this_refusal(alert):
    return abs((datetime.fromisoformat(alert["occurred_at"]) - datetime.fromisoformat(refused_at)).total_seconds()) < 5


alert, seconds = wait_alert("payment_failed", this_refusal, client, "all")
check("paiement refusé, visible par le client concerné", alert is not None, alert and f"{seconds:.0f} s, {alert['message']}")
alert, seconds = wait_alert("payment_failed", this_refusal, client, "resolved")
check("payer ensuite avec succès termine l'alerte", alert is not None, f"{time.time() - paid_at:.0f} s après le paiement")

target = catalog[1]
line = stock_line(target["productId"])
address = f"/v1/inventory/{target['productId']}"
call("PUT", address, {"warehouse_id": line["warehouse_id"], "quantity": line["reserved_quantity"]}, token)
alert, seconds = wait_alert("stock_nearout", lambda a: a["details"]["product_id"] == target["productId"] and a["title"] == "Rupture de stock")
check("rupture de stock", alert is not None, alert and f"{seconds:.0f} s, source {alert['source']}")
call("POST", address + "/restock", {"warehouse_id": line["warehouse_id"], "quantity": line["quantity"] - line["reserved_quantity"]}, token)
alert, seconds = wait_alert("stock_nearout", lambda a: a["details"]["product_id"] == target["productId"], status="resolved")
check("réapprovisionner termine l'alerte", alert is not None, f"{seconds:.0f} s")

old = {s["key"]: s["value"] for s in call("GET", "/v1/alerts/settings", token=token)[1]["items"]}
try:
    fullest = max(call("GET", "/v1/warehouses", token=token)[1]["items"], key=lambda w: w["fill_rate_pct"])
    limit = int(fullest["fill_rate_pct"])
    setting("warehouse_fill_pct", min(100, limit + 1))
    time.sleep(12)
    active = call("GET", "/v1/alerts?type=warehouse_saturation&limit=100", token=token)[1]["items"]
    check("seuil au-dessus du remplissage : aucun entrepôt en alerte", limit >= 100 or not active, f"{len(active)} alerte(s)")
    setting("warehouse_fill_pct", limit)
    alert, seconds = wait_alert("warehouse_saturation", lambda a: a["details"]["warehouse_id"] == fullest["id"])
    check("baisser le seuil met l'entrepôt en alerte", alert is not None, alert and f"{seconds:.0f} s, {alert['message']}")

    setting("order_spike_count", 5)
    setting("cart_abandoned_minutes", 1)
    time.sleep(61 - datetime.now().second if datetime.now().second > 40 else 0)      # les commandes doivent tomber dans la même minute
    minute = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M")
    for _ in range(8):
        order(token, product)
    alert, seconds = wait_alert("order_spike", lambda a: a["occurred_at"].startswith(minute))
    check("pic de commandes", alert is not None, alert and f"{seconds:.0f} s, {alert['message']}")
    time.sleep(10)
    same = [a for a in call("GET", "/v1/alerts?type=order_spike&limit=100", token=token)[1]["items"] if a["occurred_at"].startswith(minute)]
    check("une seule alerte pour huit commandes", len(same) == 1, f"{len(same)} alerte, {same[0]['message'] if same else ''}")

    session = str(uuid.uuid4())
    call("POST", "/v1/clickstream-events", {"event": "CART_ADD", "session_id": session, "timestamp": datetime.now(timezone.utc).isoformat(),
                                            "data": {"productId": product["productId"]}}, client)
    alert, seconds = wait_alert("cart_abandoned", lambda a: a["details"]["session_id"] == session, client)
    check("panier abandonné, avec un seuil d'une minute", alert is not None, f"{seconds:.0f} s")
    call("POST", "/v1/clickstream-events", {"event": "CHECKOUT_STARTED", "session_id": session, "timestamp": datetime.now(timezone.utc).isoformat()}, client)
    alert, seconds = wait_alert("cart_abandoned", lambda a: a["details"]["session_id"] == session, client, "resolved")
    check("commander termine l'alerte", alert is not None, f"{seconds:.0f} s")
finally:
    for key, value in old.items():
        setting(key, value)

kinds = {a["type"] for a in call("GET", "/v1/alerts?status=all&limit=100", token=client)[1]["items"]}
check("un client ne voit que ses alertes", kinds <= {"payment_failed", "cart_abandoned"}, sorted(kinds))
check("un client ne peut pas changer un seuil", call("PUT", "/v1/alerts/settings", {"key": "order_spike_count", "value": 1}, client)[0] == 403)

print(f"\n{failures} échec(s)" if failures else "\nTout fonctionne.")
raise SystemExit(bool(failures))
