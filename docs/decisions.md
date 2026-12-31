# Décisions

## ADR-001 — Un bot dédié plutôt qu'une extension de `soundbox`

Le jeu vit dans `apps/imposteur`, selon la règle du monorepo « un bot = un dossier ». Il demande donc sa propre application Discord et son token.

## ADR-002 — Claude Haiku 5.5 pour générer les mots

Un petit modèle rapide suffit pour une paire de mots et coûte peu. Modèle : `claude-haiku-5-5`, effort `low`, réflexion laissée active.
Ce modèle refuse `temperature` et n'a pas de repli côté serveur (`fallbacks`) : ne pas les envoyer. `max_tokens` doit laisser de la place à la réflexion.
Clé : `ANTHROPIC_API_KEY` dans le `.env` du bot, obligatoire.

## ADR-003 — Parties en mémoire

Une partie dure quelques minutes. La persister compliquerait le code pour un gain faible. Conséquence : un redémarrage perd les parties en cours.

## ADR-004 — `node:test` comme framework de test

Node 26 exécute déjà le TypeScript : aucun outil à ajouter. S'applique d'abord à `imposteur` ; les autres packages pourront suivre.
