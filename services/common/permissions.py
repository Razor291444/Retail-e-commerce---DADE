"""Matrice des droits : une seule définition pour la passerelle, les services et l'écran « Accès & rôles »."""
from __future__ import annotations

import re
from dataclasses import dataclass

ADMIN, CATALOG, ANALYST, LOGISTICS, SERVICE, CUSTOMER = (
    "admin", "catalog_manager", "analyst", "logistics", "service_account", "customer",
)
KNOWN_ROLES = frozenset({ADMIN, CATALOG, ANALYST, LOGISTICS, SERVICE, CUSTOMER})
ANY_ROLE = KNOWN_ROLES


@dataclass(frozen=True)
class Rule:
    method: str
    path: str          # {x} remplace un seul segment du chemin
    roles: frozenset[str]
    access: str        # L = lecture, E = écriture
    label: str
    public: bool = False        # vrai : accepté aussi sans connexion (parcourir la boutique)

    @property
    def pattern(self) -> re.Pattern[str]:
        return re.compile("^" + re.sub(r"\{[^}]+\}", "[^/]+", self.path) + "$")


def _rule(method: str, path: str, roles: set[str], access: str, label: str, public: bool = False) -> Rule:
    return Rule(method, path, frozenset(roles), access, label, public)


RULES: tuple[Rule, ...] = (
    _rule("GET", "/v1/orders", {ADMIN, ANALYST, LOGISTICS, SERVICE, CUSTOMER}, "L", "Lire les commandes"),
    _rule("POST", "/v1/orders", {ADMIN, SERVICE, CUSTOMER}, "E", "Créer une commande"),
    _rule("GET", "/v1/orders/{id}", {ADMIN, ANALYST, LOGISTICS, SERVICE, CUSTOMER}, "L", "Lire une commande"),
    _rule("POST", "/v1/orders/{id}/payment", {SERVICE, CUSTOMER}, "E", "Payer sa commande"),
    _rule("POST", "/v1/orders/{id}/cancel", {ADMIN, SERVICE, CUSTOMER}, "E", "Annuler une commande non payée"),
    _rule("POST", "/v1/orders/simulation", {ADMIN}, "E", "Simuler une vente"),
    _rule("PATCH", "/v1/orders/{id}/status", {ADMIN, LOGISTICS}, "E", "Faire avancer une commande"),
    _rule("GET", "/v1/customers", {ADMIN}, "L", "Chercher un client"),
    _rule("PUT", "/v1/customers/me", {CUSTOMER}, "E", "Enregistrer son nom de client"),
    _rule("POST", "/v1/graphql", set(ANY_ROLE), "L", "Lire le catalogue (aussi sans connexion)", public=True),
    _rule("GET", "/v1/inventory", {ADMIN, CATALOG, ANALYST, LOGISTICS, SERVICE}, "L", "Lire les stocks"),
    _rule("GET", "/v1/inventory/products", {ADMIN, CATALOG, ANALYST, LOGISTICS}, "L", "Stock par produit, entrepôt par entrepôt"),
    _rule("GET", "/v1/inventory/summary", {ADMIN, CATALOG, ANALYST, LOGISTICS}, "L", "Taux de rupture"),
    _rule("GET", "/v1/inventory/availability", set(ANY_ROLE), "L", "Disponibilité d'un produit (aussi sans connexion)", public=True),
    _rule("GET", "/v1/inventory/{id}", {ADMIN, CATALOG, ANALYST, LOGISTICS, SERVICE}, "L", "Stock d'un produit"),
    _rule("PUT", "/v1/inventory/{id}", {ADMIN, LOGISTICS, SERVICE}, "E", "Modifier un stock"),
    _rule("POST", "/v1/inventory/{id}/restock", {ADMIN, LOGISTICS}, "E", "Réapprovisionner un produit"),
    _rule("POST", "/v1/inventory/reservations", {ADMIN, SERVICE}, "E", "Réserver du stock"),
    _rule("POST", "/v1/inventory/reservations/{id}/confirm", {ADMIN, SERVICE}, "E", "Confirmer une réservation"),
    _rule("POST", "/v1/inventory/reservations/{id}/release", {ADMIN, SERVICE}, "E", "Rendre le stock réservé"),
    _rule("GET", "/v1/warehouses", {ADMIN, CATALOG, ANALYST, LOGISTICS}, "L", "Lire les entrepôts"),
    _rule("PUT", "/v1/warehouses/{id}", {ADMIN, LOGISTICS}, "E", "Modifier un entrepôt"),
    _rule("POST", "/v1/payments", {ADMIN, SERVICE}, "E", "Encaisser un paiement"),
    _rule("GET", "/v1/payments/{id}", {ADMIN, ANALYST, SERVICE}, "L", "Lire un paiement"),
    _rule("GET", "/v1/payments/order/{id}", {ADMIN, ANALYST, SERVICE}, "L", "Paiements d'une commande"),
    _rule("GET", "/v1/dashboard/summary", {ADMIN, CATALOG, ANALYST, LOGISTICS}, "L", "Lire les indicateurs"),
    _rule("GET", "/v1/dashboard/product-sales", {ADMIN, CATALOG, ANALYST, LOGISTICS}, "L", "Ventes par produit"),
    _rule("GET", "/v1/alerts", {ADMIN, CATALOG, ANALYST, LOGISTICS, CUSTOMER}, "L", "Lire les alertes (client : les siennes)"),
    _rule("GET", "/v1/alerts/settings", {ADMIN, CATALOG, ANALYST, LOGISTICS}, "L", "Lire les seuils des alertes"),
    _rule("PUT", "/v1/alerts/settings", {ADMIN}, "E", "Changer un seuil d'alerte"),
    _rule("GET", "/v1/lake", {ADMIN, ANALYST, LOGISTICS}, "L", "Catalogue et qualité du Data Lake"),
    _rule("POST", "/v1/lake/runs", {ADMIN}, "E", "Lancer un traitement batch"),
    _rule("GET", "/v1/platform/health", {ADMIN, ANALYST}, "L", "Santé des services"),
    _rule("GET", "/v1/access/matrix", {ADMIN}, "L", "Lire la matrice des droits"),
    _rule("POST", "/v1/clickstream-events", set(ANY_ROLE), "E", "Envoyer un événement de navigation (aussi sans connexion)", public=True),
    _rule("POST", "/v1/auth/logout", set(ANY_ROLE), "E", "Se déconnecter"),
    _rule("GET", "/v1/admin/users", {ADMIN}, "L", "Lire les utilisateurs"),
    _rule("POST", "/v1/admin/users", {ADMIN}, "E", "Créer un utilisateur"),
    _rule("PATCH", "/v1/admin/users/{id}", {ADMIN}, "E", "Bloquer un utilisateur ou changer son téléphone"),
    _rule("POST", "/v1/admin/roles", {ADMIN}, "E", "Donner un rôle"),
)
_COMPILED = tuple((rule, rule.pattern) for rule in RULES)

# Droits vérifiés dans le service Catalogue : en GraphQL, toutes les requêtes ont le même chemin.
GRAPHQL_MUTATION_ROLES = frozenset({ADMIN, CATALOG})


def find_rule(method: str, path: str) -> Rule | None:
    """Règle de la route, ou None : une route inconnue est refusée (refus par défaut)."""
    method, path = method.upper(), path.rstrip("/") or "/"
    exact = [rule for rule, _ in _COMPILED if rule.method == method and rule.path == path]
    if exact:
        return exact[0]
    return next((rule for rule, pattern in _COMPILED if rule.method == method and pattern.match(path)), None)


def roles_for(method: str, path: str) -> frozenset[str]:
    rule = find_rule(method, path)
    if rule is None:
        raise KeyError(f"Aucune règle pour {method} {path}")
    return rule.roles


def matrix() -> list[dict]:
    columns = [ADMIN, CATALOG, ANALYST, LOGISTICS, SERVICE, CUSTOMER]
    rows = [
        {"endpoint": f"{r.method} {r.path}", "label": r.label,
         "access": {role: r.access if role in r.roles else None for role in columns}}
        for r in RULES
    ]
    mutation = {"endpoint": "GraphQL : mutations produit", "label": "Créer, modifier, archiver un produit",
                "access": {role: "E" if role in GRAPHQL_MUTATION_ROLES else None for role in columns}}
    position = next(i for i, r in enumerate(RULES) if r.path == "/v1/graphql") + 1
    return rows[:position] + [mutation] + rows[position:]
