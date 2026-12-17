"""Règles du Data Lake : description des jeux de données et contrôles de qualité.

Une règle est une condition SQL que chaque ligne doit respecter. Une ligne rejetée part en
quarantaine avec les règles non respectées : elle n'est jamais perdue, ni comptée dans les analyses.
"""
from __future__ import annotations

from dataclasses import dataclass, field

PAID_STATUSES = ("PAID", "PREPARING", "DELIVERED")


@dataclass(frozen=True)
class Source:
    name: str
    key: str                          # clé unique (SQL)
    description: str
    origin: str
    owner: str
    sensitivity: str = "interne"
    incremental: str | None = None    # colonne de date : seules les lignes modifiées sont relues
    rules: dict[str, str] = field(default_factory=dict)


SOURCES = (
    Source("customers", "id", "Clients, un par compte", "PostgreSQL orders.customers", "Équipe Commandes",
           "donnée personnelle (raw seulement)",
           rules={"email valide": r"email IS NULL OR email RLIKE '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$'"}),
    Source("orders", "id", "Commandes et leur statut", "PostgreSQL orders.orders", "Équipe Commandes", incremental="updated_at",
           rules={"total positif": "total_cents >= 0", "devise EUR": "currency = 'EUR'",
                  "date plausible": "created_at <= current_timestamp() + INTERVAL 5 MINUTES",
                  "statut connu": "status IN ('PENDING','AWAITING_PAYMENT','PAID','PREPARING','PAYMENT_FAILED','DELIVERED','CANCELLED')"}),
    Source("order_items", "id", "Lignes de commande, prix au moment de l'achat", "PostgreSQL orders.order_items", "Équipe Commandes",
           rules={"quantité positive": "quantity > 0", "prix positif": "unit_price_cents >= 0"}),
    Source("payments", "id", "Paiements acceptés et refusés", "PostgreSQL payments.payments", "Équipe Paiement", incremental="updated_at",
           rules={"montant positif": "amount_cents > 0", "statut connu": "status IN ('pending','paid','failed')",
                  "limite de 200 € respectée": "NOT (status = 'paid' AND amount_cents > 20000)"}),
    Source("stock", "concat(product_id, '-', warehouse_id)", "Stock par produit et par entrepôt", "PostgreSQL inventory.stock", "Équipe Stock",
           rules={"réservé inférieur au stock": "reserved_quantity <= quantity", "stock positif": "quantity >= 0"}),
    Source("warehouses", "id", "Entrepôts et leur capacité", "PostgreSQL inventory.warehouse", "Équipe Logistique",
           rules={"capacité positive": "capacity_units > 0"}),
    Source("products", "product_id", "Produits du catalogue", "MongoDB catalog", "Équipe Catalogue",
           rules={"nom présent": "length(trim(name)) > 0", "prix positif": "price_cents >= 0",
                  "code-barres valide": "barcode RLIKE '^[0-9]{8,14}$'"}),
)

CURATED = {
    "fact_sales": ("Une ligne par produit vendu, avec commande, catégorie et marque", "staging : orders, order_items, products"),
    "dim_products": ("Produits prêts pour l'analyse (Nutri-Score extrait)", "staging : products"),
    "fact_stock": ("Stock disponible par produit et entrepôt", "staging : stock, warehouses"),
}
CONSUMPTION = {
    "daily_sales": ("Commandes, chiffre d'affaires, panier moyen et échecs par jour", "staging : orders"),
    "sales_by_category": ("Ventes par catégorie et par mois", "curated : fact_sales"),
    "top_products": ("Les 100 produits les plus vendus sur 30 jours", "curated : fact_sales"),
    "warehouse_fill": ("Taux de remplissage des entrepôts", "curated : fact_stock"),
}


def reject_expression(source: Source) -> str:
    """Tableau SQL des règles non respectées (vide = ligne valide). NULL compte comme un échec."""
    checks = [f"CASE WHEN NOT coalesce({rule}, false) THEN '{name.replace(chr(39), chr(92) + chr(39))}' END"
              for name, rule in all_rules(source).items()]
    return f"array_compact(array({', '.join(checks)}))"


def all_rules(source: Source) -> dict[str, str]:
    return {"clé présente": f"{source.key} IS NOT NULL", "clé unique": "_copies = 1", **source.rules}
