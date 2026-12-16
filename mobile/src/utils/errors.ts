
export function mapApiError(status: number): string {
  switch (status) {
    case 401: return "Votre session a expiré. Reconnectez-vous.";
    case 403: return "Votre compte ne permet pas cette action.";
    case 404: return "Les données demandées sont introuvables. Actualisez puis réessayez.";
    case 409: return "Cette opération entre en conflit avec l’état actuel des données.";
    case 422: return "Les informations fournies ne sont pas valides.";
    case 429: return "Trop de tentatives. Patientez avant de réessayer.";
    case 408: return "La requête a expiré. Vérifiez la connexion puis réessayez.";
    default:
      return status >= 500
        ? "Un service requis est temporairement indisponible. Réessayez dans quelques instants."
        : "Une erreur est survenue.";
  }
}
