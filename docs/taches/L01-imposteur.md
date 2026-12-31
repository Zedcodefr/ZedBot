# L01 — Bot `imposteur`

Réf. : fonctionnel `docs/fonctionnel.md`, architecture `docs/architecture.md`, décisions `docs/decisions.md`.
Shell : charger nvm et Homebrew comme indiqué dans `CLAUDE.md`. Ordre des tâches : T01, puis T02 et T03, puis T04, puis T05.

### L01-T01 — Squelette du bot et commande QA
- Créer `apps/imposteur` avec `pnpm new-bot imposteur`. Voir ADR-001, ADR-004, architecture §1 et architecture §5.
- Garder les commandes communes `config` et `ping`, retirer les commandes vocales et l'intent `GuildVoiceStates`. Mettre les intents et partials de l'architecture §4.
- Ajouter `ANTHROPIC_API_KEY` (obligatoire) à `env.ts` et `.env.example`.
- Ajouter un script `test` (`node --test`) au bot, une tâche `test` dans `turbo.json` et les scripts racine `test` et `qa` (lint, types, tests). Lire d'abord la doc Turborepo installée, comme le demande `AGENTS.md`.
- Un premier test simple prouve que la chaîne fonctionne.
- **Statut** : terminé (2026-12-31)
- **Revue** : aucune — mise en place mécanique, vérifiée par la QA
- **CA** : `pnpm qa` réussit et exécute au moins un test de `apps/imposteur` ; un test volontairement faux (puis retiré) fait échouer `pnpm qa` ; sans `ANTHROPIC_API_KEY`, le bot s'arrête avec un message qui nomme la variable.

### L01-T02 — Moteur de jeu
- Créer `src/game/` : analyse de la liste de thèmes, partie, registre par salon, transitions, tirages, expirations. Aucune dépendance à discord.js.
- Règles : §F1.2, §F1.3, §F1.4, §F1.5, §F2.2, §F2.3, §F2.4, §F2.5, §F3.3, §F3.4, §F3.5, §F4.1, §F5.1, §F6.3, §F6.4. Voir architecture §2 et ADR-003.
- Les minuteries n'empêchent pas le processus de s'arrêter et sont annulées à la fin de la partie.
- **Statut** : terminé (2026-12-31)
- **Revue** : légère — règles du jeu, entièrement vérifiables par des tests unitaires
- **CA** : un test par règle citée ; sur 1 000 tirages simulés, il y a toujours exactement un imposteur, chaque joueur l'est au moins une fois et chacun des deux mots est parfois celui de l'imposteur ; deux lancements simultanés donnent un seul succès ; après un échec de génération, la partie est de nouveau ouverte et relançable ; les expirations sont testées avec une horloge factice ; `pnpm qa` réussit.

### L01-T03 — Génération des mots avec Claude
- Créer `src/words/` : une fonction qui reçoit un thème et les mots à éviter, et renvoie deux mots. Ajouter `@anthropic-ai/sdk` au `catalog:`.
- Règles : §F3.1, §F3.2, §F3.3, §F3.4. Voir architecture §3 et ADR-002.
- Une paire invalide (mots identiques, vides ou de plus de 50 caractères) est redemandée une fois, puis c'est un échec.
- Toute panne (refus, réponse coupée, réseau, clé invalide) devient une `UserError` en français. La cause technique est loggée, sans la clé ni les mots.
- **Statut** : terminé (2026-12-31)
- **Revue** : légère — un appel externe isolé, vérifiable avec un client factice
- **CA** : tests avec client factice pour le succès, le refus, la réponse coupée, l'erreur réseau, la paire invalide puis valide et la paire invalide deux fois ; un test vérifie le modèle, l'effort, l'absence de `temperature` et de `fallbacks`, et que le thème n'est pas dans le prompt système ; un test vérifie que « Été » et « ete » comptent comme identiques ; `pnpm qa` réussit.

### L01-T04 — Interface Discord
- Commande `/imposteur`, boutons, messages privés, révélation par réaction, messages de `src/ui/`.
- Règles : §F1.1, §F1.4, §F2.1, §F2.3, §F2.4, §F2.5, §F3.4, §F4.2, §F4.3, §F4.4, §F4.5, §F4.6, §F5.1, §F5.2, §F6.1, §F6.2, §F6.3, §F6.4, §F6.5, §F7.1. Voir architecture §4.
- Le message public de la partie en cours porte le bouton « Voir mon mot » et la réaction 👁️.
- Si le bot ne peut pas poster dans le salon, la partie n'est pas créée. S'il ne peut pas poser la réaction, la partie continue et le message invite à l'ajouter à la main.
- **Statut** : terminé (2026-12-31)
- **Revue** : complète — secret des mots, concurrence des clics et nombreux cas d'échec Discord
- **CA** : tests avec objets Discord factices pour une partie complète à 3 joueurs, de la commande à la révélation ; les messages secrets de l'imposteur et d'un autre joueur sont identiques au mot près ; aucun message public ni log émis avant la révélation ne contient un mot ou ne désigne l'imposteur ; un MP refusé n'arrête pas la partie et le joueur est cité ; « Voir mon mot » répond en éphémère et refuse un non-joueur ; double clic sur Lancer : une seule génération ; la réaction d'un non-joueur ou d'un bot est ignorée ; deux réactions simultanées : une seule révélation ; bouton d'une partie inconnue : réponse claire ; message de la partie supprimé (seul ou en masse) : partie abandonnée, rien de révélé, salon libre pour une nouvelle partie ; `pnpm qa` réussit.

### L01-T05 — Documentation et image Docker
- `README.md` : section du bot (règles, installation, intents, permissions dont « Ajouter des réactions », clé Anthropic, lancement). `CLAUDE.md` : architecture, tests, `pnpm qa`, état actuel.
- Vérifier que l'image se construit sans FFmpeg. Ne rien déployer et ne rien publier.
- **Statut** : terminé (2026-12-31)
- **Revue** : aucune — documentation et vérification de l'image
- **CA** : `pnpm docker:build imposteur --no-ffmpeg` réussit ; un conteneur lancé sans variables s'arrête en nommant celles qui manquent ; le README décrit toutes les étapes de l'installation au lancement ; `pnpm qa` réussit.
