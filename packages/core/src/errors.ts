/**
 * Erreur destinée à l'utilisateur : son message lui est affiché tel quel en réponse
 * à la commande, au lieu du message générique « Une erreur est survenue ».
 */
export class UserError extends Error {
  override name = 'UserError';
}
