"""Démonstration de résilience : python3 scripts/demo_pannes.py

Arrête Stock, Paiement, puis un serveur Kafka, et montre ce qui se passe. Tout est relancé à la fin.
"""
import subprocess
import time

from commun import call, login, order, products


def compose(*args):
    subprocess.run(["docker", "compose", *args], check=True, capture_output=True)


def stock(token, product):
    return call("GET", f"/v1/inventory/availability?product_ids={product['productId']}", token=token)[1]["items"][0]["available_quantity"]


def stop_and_recover(token, product, service, label):
    before = stock(token, product) if service != "inventory-service" else None
    print(f"\n== Le service {label} est arrêté")
    compose("stop", service)
    try:
        for _ in range(5):
            status, body, seconds = order(token, product)
            print(f"  {status} en {seconds:.2f} s  {body.get('message', body.get('status'))}")
        print("  Catalogue pendant ce temps :", call("POST", "/v1/graphql", {"query": "{products(limit:1){totalCount}}"}, token)[0])
    finally:
        compose("start", service)
    started = time.time()
    while time.time() - started < 120:
        time.sleep(3)
        status, *_ = order(token, product)
        if status == 201:
            print(f"  Service relancé : première commande payée après {time.time() - started:.0f} s")
            break
    else:
        raise SystemExit("  ÉCHEC : pas de reprise en 2 minutes")
    if before is not None:
        left = stock(token, product)
        print(f"  Stock : {before} avant, {left} après une commande payée ->", "rien de bloqué" if left == before - 1 else "ÉCART")


token = login()
product = products(token)[0]
print("== Paiement refusé au-dessus de 200 €")
expensive = next(p for p in products(token) if p["stock"] * p["priceCents"] > 20_000)
before = stock(token, expensive)
status, body, _ = order(token, expensive, 20_000 // expensive["priceCents"] + 1)
print(f"  {status} {body['message']}  (stock : {before} avant, {stock(token, expensive)} après)")

stop_and_recover(token, product, "inventory-service", "Stock")
stop_and_recover(token, product, "payment-service", "Paiement")

print("\n== Un serveur Kafka sur trois est arrêté")
compose("stop", "kafka-2")
try:
    status, *_ = order(token, product)
    print(f"  Commande : {status}")
    time.sleep(12)
    pending = call("GET", "/v1/platform/health", token=token)[1]["stream"]["outbox_pending"]
    print(f"  Événements en attente d'envoi : {pending:.0f} (0 = les deux autres serveurs suffisent)")
finally:
    compose("start", "kafka-2")
print("\nTout est relancé.")
