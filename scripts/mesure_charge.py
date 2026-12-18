"""Mesure des temps de réponse : python3 scripts/mesure_charge.py [utilisateurs] [secondes]"""
import sys
import threading
import time

from commun import call, login, order, products

users, duration = int(sys.argv[1]) if len(sys.argv) > 1 else 10, int(sys.argv[2]) if len(sys.argv) > 2 else 30
token = login()
login("service")          # évite dix connexions en même temps au départ
catalog = products(token, 60)
results = {"Catalogue": [], "Commandes (liste)": [], "Commande complète (Saga)": [], "Tableau de bord": []}
errors = []


def record(name, work):
    started = time.perf_counter()
    status = work()
    results[name].append(1000 * (time.perf_counter() - started))
    if status >= 400:
        errors.append((name, status))


def user(number, end):
    turn = number
    while time.time() < end:
        turn += 1
        record("Catalogue", lambda: call("POST", "/v1/graphql", {"query": "{products(limit:24){items{productId name priceCents}}}"}, token)[0])
        record("Commandes (liste)", lambda: call("GET", "/v1/orders?limit=25", token=token)[0])
        record("Commande complète (Saga)", lambda: order(token, catalog[turn % len(catalog)])[0])
        record("Tableau de bord", lambda: call("GET", "/v1/dashboard/summary", token=token)[0])
        time.sleep(1)


end = time.time() + duration
threads = [threading.Thread(target=user, args=(n, end)) for n in range(users)]
[t.start() for t in threads]
[t.join() for t in threads]
print(f"{users} utilisateurs pendant {duration} s")
for name, times in results.items():
    times.sort()
    print(f"  {name:26} {len(times):5} appels   p50 {times[len(times) // 2]:4.0f} ms   p95 {times[int(len(times) * .95)]:4.0f} ms")
print("  Erreurs :", len(errors), sorted(set(errors))[:5])
