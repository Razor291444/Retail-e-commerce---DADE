"""Montre le Data Lake : jeux de données par zone, qualité et derniers traitements. Avec « lancer » : démarre un traitement batch."""
import sys

from commun import call, login

token = login()
if "lancer" in sys.argv:
    status, body = call("POST", "/v1/lake/runs", token=token)
    print("Traitement demandé." if status == 202 else body.get("message"), "\n")
status, lake = call("GET", "/v1/lake", token=token)
if status != 200:
    raise SystemExit(lake.get("message"))
for zone in dict.fromkeys(d["zone"] for d in lake["datasets"]):
    print(f"== {zone}")
    for d in (d for d in lake["datasets"] if d["zone"] == zone):
        print(f"  {d['name']:<32} {d['row_count']:>9,} lignes   version {d['delta_version']:<4} {d['description']}".replace(",", " ", 1))
for title, rows in (("Qualité", lake.get("quality", [])), ("Derniers traitements", lake.get("runs", [])[:5])):
    print(f"== {title}")
    for row in rows:
        print("  " + " | ".join(str(value) for value in row.values() if not isinstance(value, (dict, list)) and value is not None))
