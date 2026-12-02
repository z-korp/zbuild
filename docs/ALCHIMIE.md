# Alchimie aveugle

Party game coopératif 3D (2 à 8 joueurs) pour le bounty « Confidential Gaming » du Zama
Developer Program, saison 5. Phase actuelle : web2 uniquement, sans contrat ni FHE, avec le
secret isolé dans un seul module serveur pour le porter ensuite sur FHEVM.

## Jouer

```sh
npm install && (cd server && npm install)
(cd server && npm start)          # relais WebSocket, ws://127.0.0.1:8790
npm run dev                        # http://localhost:5173/?room=<salle>
```

Chaque joueur ouvre la même URL avec le même `?room=`. Touches : WASD, Shift, Espace,
E prendre / verser / ramasser, R brasser, X vider le chaudron, 1-3 choisir une potion,
clic boire, G lancer sur un pote, Q poser, K retour au labo, Entrée chat.

Partie automatique à deux clients (bots qui découvrent les recettes puis traversent le niveau
avec la vraie physique), captures dans `docs/captures/` :

```sh
npm run playtest   # avec le relais et `npm run dev` lancés
```

## Règles

- Au début, le serveur tire un grimoire secret : 8 ingrédients, chacun avec Taille, Gravité,
  Vitesse, Instabilité entre -3 et +3. Il publie seulement un sceau (SHA-256 du grimoire salé).
- 2 à 3 ingrédients dans le chaudron donnent une potion. Le client ne reçoit qu’un objet
  potion, jamais de valeurs. Seul celui qui a brassé sait quelle recette elle contient.
- Boire (ou recevoir une potion lancée) révèle l’effet : échelle `2^(T/3)`, gravité
  `×(1 + 0,2 G)`, vitesse `×(1 + 0,25 V)` pendant 30 s ; instabilité ≥ 3 : explosion.
- Niveau : fosse acide (saut long), haut rebord (saut haut), tunnel bas (être petit). Aucune
  potion ne passe tout : l’équipe doit trouver plusieurs recettes, et tout le monde doit
  atteindre la sortie.
- Carnet privé par joueur : ses recettes et les effets observés.
- Fin : révélation du grimoire, et le client vérifie que son SHA-256 égale le sceau du départ.

## Où est le secret

| Fichier | Rôle |
|---|---|
| `server/grimoire.js` | Tout l’état caché : tirage, `mix(ingrédients) -> handle`, `drink(handle) -> effet`, `reveal()`, sceau. Pur, aléa injecté. |
| `server/lab.js` | Partie d’une salle (mains, chaudron, potions, effets, sortie). Aucun secret : passe par le grimoire. |
| `server/index.js` | Relais WebSocket et messages. |
| `shared/physics.js`, `shared/level.js` | Effet sur le corps, obstacles ; servent aussi au tirage équitable. |
| `server/test/*.test.js` | `node --test` (grimoire et labo). |

Portage FHEVM prévu : table en `euint8` chiffrés, `mix` = `FHE.add` stocké comme handle de
ciphertext, `drink` = déchiffrement de l’effet seul, le sceau devient les ciphertexts on-chain.
Le tirage « équitable » (rejet jusqu’à ce que chaque obstacle ait une solution, ≤ 25 % des
recettes par obstacle) reste à repenser côté chaîne.
