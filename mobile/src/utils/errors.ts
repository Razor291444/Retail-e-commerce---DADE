
export function mapApiError(status: number): string {
  switch (status) {
    case 401: return "Session expirée ou code invalide";
    case 403: return "Accès refusé (403) : votre rôle RBAC actuel ne permet pas cette action";
    case 409: return "Stock insuffisant lors de la réservation. Ajustez la quantité.";
    case 422: return "Paiement refusé au-dessus de 200 €. La compensation Saga a libéré la réservation stock via /v1/inventory/release.";
    case 429: return "Trop de requêtes. Réessayez après le délai de limitation Traefik.";
    case 503: return "Service temporairement indisponible (Circuit Breaker ouvert). Aucun débit effectué, réservation annulée";
    default: return "Une erreur est survenue.";
  }
}
