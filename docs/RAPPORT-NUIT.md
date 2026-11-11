# Rapport de la nuit — zfusion (POC sans web3)

Jeu en ligne : https://zfusion-omega.vercel.app (relais multijoueur : `wss://72-62-181-88.sslip.io`, VPS Hostinger, service `zfusion-ws`).
Tout est sur `z-korp/zfusion`, branche `main`. Le serveur se redéploie avec `./deploy-server.sh`.

## Boucle de jeu (jouable de bout en bout)

1. **Spawn dans la soute du vaisseau.** Chaque joueur reçoit un type de scanner : rareté, état, ancienneté ou masse. C'est le type le moins représenté dans l'équipe.
2. **Manche de 6 min**, avec un chrono et un quota en haut de l'écran. La nuit tombe sur la 2ᵉ moitié de la manche.
3. **10 objets par manche** (modèles sand3d, CC BY 4.0). Le serveur leur tire des attributs cachés et un prix caché.
4. **Scan** (clic gauche avec le scanner) : seul le scanneur reçoit la **fourchette** de son attribut, sur l'écran de l'appareil. Tout le monde voit l'effet de scan.
5. **T : partager son indice.** Une carte flotte au-dessus de l'objet avec la fourchette et l'auteur. Le serveur n'accepte que la vraie fourchette d'un objet réellement scanné.
6. **E : ramasser / poser.** L'objet se dépose dans la soute.
7. **Q dans la soute : terminal quota.** Il répond seulement « atteint ✓ / pas encore ✗ », sans valeur.
8. **B ou fin du chrono : vente.** Les prix sont révélés, avec le verdict sur le quota, puis une nouvelle manche démarre.

La correspondance avec le futur contrat FHE est écrite dans le code, dans `server/loot.js` :
- `scan()` deviendra `FHE.div(attr, 20)` + `FHE.allow(bucket, player)`.
- `quotaMet()` deviendra un `ebool` sur la somme chiffrée.
- `sell()` deviendra la révélation finale.

## Ajouts de cette nuit

| Sujet | État |
|---|---|
| Objets de loot | 10 modèles sand3d intégrés, crédits dans `/models/loot/CREDITS.md`, lien depuis l'écran de démarrage |
| Manches, quota, terminal | Faits, synchronisés |
| Partage d'indices (T) | Fait, synchronisé |
| Créature de nuit | Logique serveur faite. Voir ci-dessous |
| Lampe contre créature | La garder 1 s dans le faisceau (12 m, cône de 18°) l'étourdit 2,5 s : elle recule, puis elle est insensible 5 s |
| Créature et obstacles | Contourne les props et le vaisseau (suivi de murs). La plateforme surélevée sert de refuge. Coincée dans 1 cas sur 5 testés, sous la plateforme |
| Vaisseau | Concept, puis Tripo multi-vues, puis Blender. Soute praticable de 4 × 4 m, rampe, murs collision. Remplace le cadre cyan |
| Pseudos et chat | Pseudo sur l'écran d'accueil, étiquette au-dessus des joueurs, chat (Entrée) |
| Audio | 100 % synthétisé : grognement 3D de la créature (selon son état) et bips de scan, ramassage, quota, capture |
| Code partagé | `shared/level.js` (map et vaisseau), utilisé par le client et le serveur |

## Labyrinthe procédural (ajout du matin)

- `shared/maze.js` génère une installation de 9 × 8 cases de 4 m à partir d'une graine : couloirs (backtracker), 3 salles ouvertes avec caisses, quelques boucles pour pouvoir semer la créature, toit, néons au plafond. Une seule entrée, face au vaisseau.
- Le serveur tire une nouvelle graine à chaque manche et l'envoie dans le message `loot` : client et serveur reconstruisent le même plan.
- Les objets apparaissent en priorité dans les culs-de-sac et les salles, à 3 cases minimum de l'entrée.
- Dedans il fait sombre même de jour (le toit bloque le soleil) : la lampe devient utile tout le temps.
- La créature dort dans la case la plus profonde, suit les plus courts chemins dans les couloirs, repère à 4 cases de couloir, et ne sort que par l'entrée. Le blocage sous la plateforme n'existe plus (la plateforme et les props du bac à sable sont retirés).

## Pipeline modèles en place

1. **Concept** : un agent Codex local génère des planches clay multi-vues et une vue couleur, dans `assets/concepts/<asset>/`, à partir du brief `assets/concepts/BRIEF.md`.
2. **Tripo** (onglet Orca) : Smart Mesh multi-vues, puis Smart UV, puis texture 2K à partir de la vue couleur, puis export GLB.
3. **Agent Blender** (PC Windows, `zfusion_fp/`) : remise à l'échelle et à l'origine, rendu jouable, colliders, rendus de contrôle.
4. **Intégration** dans `public/models/`.

Crédits Tripo dépensés cette nuit : environ 230 (11 235 → 10 975 au dernier relevé, avant l'export du vaisseau).

## À décider / à revoir demain

- **Créature** : tu la trouves nulle. Le concept existe (`assets/concepts/monster/` : grand humanoïde fin, œil orange), mais je ne l'ai **pas** encore passé dans Tripo. En jeu, c'est toujours une capsule avec un œil. Toute la mécanique tourne déjà (réveil la nuit, poursuite, capture, étourdissement à la lampe, son) : il suffit de remplacer le modèle par `public/models/monster.glb`.
- **Vaisseau** : la soute est praticable, mais l'agent Blender a reconstruit la coque en forme de « boîte arrondie ». On a perdu le dôme et les pieds du concept. À retravailler si le look compte.
- **Créature coincée** : elle bloque sous la plateforme (sans navmesh). Il faudrait un vrai pathfinding si la map grandit.
- **Rien n'a été testé à plus de 2 joueurs.** Les rôles de scanner sont pensés pour 4.
- **Prochaine grosse étape** : le contrat Zama (fhEVM sur Sepolia) qui remplace l'oracle simulé. L'interface est prête côté serveur : `scan`, `quotaMet`, `sell`.

## Tester vite

```bash
ROUND_SECONDS=40 node server/index.js   # manches courtes en local
npm run dev                             # client sur ws://localhost:8790
```

**Touches** : E ramasser/poser · T partager l'indice · Q quota · B vendre · N forcer la nuit · molette ou 1/2 outil · Entrée chat.
