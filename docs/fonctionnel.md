# Fonctionnel : bot `imposteur`

Jeu d'ambiance pour un groupe réuni en vocal. Tous les joueurs reçoivent le même mot, sauf un,
l'imposteur, qui reçoit un mot proche. Chacun donne à l'oral un mot indice à son tour, puis le groupe
essaie de désigner l'imposteur. Le bot distribue les mots et révèle la solution : il n'arbitre pas.

Les règles marquées *(défaut)* n'ont pas été demandées explicitement : ce sont des choix par défaut.

## F1 — Création d'une partie

- **F1.1** `/imposteur themes:<liste>` crée une partie dans le salon courant. La commande n'est disponible que sur un serveur.
- **F1.2** `themes` est obligatoire : une liste de thèmes libres séparés par des virgules (ex. `films, métiers, plats`).
  Les espaces autour, les entrées vides et les doublons (sans tenir compte de la casse) sont retirés.
- **F1.3** *(défaut)* De 1 à 10 thèmes, 50 caractères maximum chacun. Sinon, un message d'erreur en français l'explique.
- **F1.4** *(défaut)* Une seule partie à la fois par salon, en inscription ou en cours.
- **F1.5** *(défaut)* La personne qui lance la commande est l'hôte et elle est inscrite d'office.

## F2 — Inscriptions

- **F2.1** Le message de la partie affiche l'hôte, les thèmes et les inscrits, avec les boutons Rejoindre, Quitter, Lancer et Annuler.
- **F2.2** Il faut au moins 3 joueurs pour lancer. *(défaut)* 20 joueurs au maximum.
- **F2.3** *(défaut)* Seul l'hôte peut lancer ou annuler. L'hôte ne peut pas quitter : il annule.
- **F2.4** *(défaut)* Une partie non lancée au bout de 15 minutes expire : le salon est libéré et les boutons sont retirés.
  Après un échec de génération, le délai de 15 minutes repart de zéro.
- **F2.5** Un double clic sur Lancer ne lance la partie qu'une fois. Personne ne peut rejoindre ni quitter après le lancement.

## F3 — Mots

- **F3.1** Au lancement, un thème est tiré au hasard dans la liste, puis l'IA choisit un mot de ce thème
  et cherche ensuite un mot proche de celui-ci, mais que des indices précis permettent de distinguer.
- **F3.2** Les deux mots sont différents (sans tenir compte de la casse ni des accents), proches, en français, et désignent
  chacun une chose, une personne, une personnalité ou un groupe que l'on peut décrire en un mot.
- **F3.3** *(défaut)* Les mots récemment joués sur le serveur sont évités (50 dernières paires, en mémoire).
- **F3.4** Si la génération échoue, un message l'indique et la partie revient aux inscriptions : l'hôte peut relancer.
- **F3.5** Le hasard décide lequel des deux mots est celui de l'imposteur.

## F4 — Distribution

- **F4.1** Exactement un joueur, tiré au hasard, est l'imposteur. Les autres ont tous le même mot.
- **F4.2** L'imposteur n'est pas prévenu : le message secret a la même forme pour tous et ne parle ni de rôle ni de l'autre mot.
- **F4.3** Chaque joueur reçoit son mot en message privé.
- **F4.4** Le bouton « Voir mon mot » affiche son mot au joueur qui clique, visible par lui seul. Une personne qui ne joue pas n'obtient rien.
- **F4.5** Un message privé refusé ne bloque pas la partie : le salon indique qui doit utiliser le bouton.
- **F4.6** Avant la révélation, rien de public ni dans les logs ne permet de connaître les mots ou l'imposteur.

## F5 — Déroulement

- **F5.1** Le message de la partie affiche le thème tiré, un ordre de passage au hasard et la consigne : 2 tours, un mot indice chacun, puis vote à l'oral.
- **F5.2** Les indices, les tours et le vote se font en vocal. Le bot ne les suit pas et ne désigne pas de gagnant.

## F6 — Révélation

- **F6.1** Le bot pose la réaction 👁️ sur le message de la partie. Dès qu'un joueur de la partie ajoute cette réaction, le bot révèle l'imposteur, son mot, le mot des autres et le thème.
- **F6.2** Les réactions des bots, des personnes qui ne jouent pas, ou avec un autre emoji sont ignorées.
- **F6.3** La révélation n'a lieu qu'une fois et libère le salon.
- **F6.4** *(défaut)* Une partie lancée et non révélée au bout de 2 heures est révélée automatiquement.
- **F6.5** Si le message d'une partie en cours est supprimé, la partie est abandonnée et le salon libéré aussitôt, sans rien révéler.
  *(défaut)* Même chose pendant les inscriptions et la génération des mots.

## F7 — Redémarrage

- **F7.1** *(défaut)* Les parties sont en mémoire : un redémarrage du bot les perd. Un clic sur le bouton d'une partie inconnue répond qu'elle est terminée.
