# Alchimie aveugle — trois directions artistiques

Trois dioramas Three.js **statiques**, pour choisir une direction visuelle : aucun gameplay, aucune recette réelle, aucun asset graphique externe. L'atelier, les ingrédients mystères, trois potions, le grimoire fermé, le géant et le minuscule restent comparables ; un troisième apprenti flotte au-dessus de l'établi.

| Direction | Palette | Ambiance et références génériques |
| --- | --- | --- |
| **01 · Sucre & sortilèges** | `#F3E4D2` `#D992A5` `#9AB9AB` `#8F86B5` `#EAC36D` | Cosy tactile, volumes arrondis, argile et jouets en bois peints ; confiserie pastel, lumière douce, léger bloom. |
| **02 · Le Cabinet des ombres** | `#171D2C` `#435063` `#C18A45` `#6CD9BB` `#873F59` | Miniature gothique, pierre facettée, laiton, théâtre de marionnettes et gravures occultes ; bougies, lune froide, vapeur spectrale, bloom et vignettage. |
| **03 · Panique chromatique** | `#F3D52E` `#5752D9` `#EF5A91` `#67DDB6` `#222039` | Cartoon pop, sérigraphie et jouets vinyle ; toon shading à trois valeurs, contours sombres, confettis et ponctuation 3D. |

## Ouvrir les pages

Depuis la racine du dépôt, Node.js 18 ou plus récent :

```sh
npm --prefix preview-da ci
npm --prefix preview-da run dev
```

Ouvrir **http://localhost:4178/preview-da/**, puis choisir une direction. Liens directs : `bonbon.html`, `nocturne.html`, `acide.html` dans ce même dossier. Le serveur écoute uniquement sur localhost ; `PORT=4180 npm --prefix preview-da run dev` permet de changer de port. L'installation télécharge les bibliothèques, puis les pages fonctionnent sans réseau externe.

## Captures

- [Planche de comparaison](00-directions.png)
- [01 · Sucre & sortilèges](01-bonbon.png)
- [02 · Le Cabinet des ombres](02-nocturne.png)
- [03 · Panique chromatique](03-acide.png)

Les trois vues de présentation mesurent **1600 × 1000 px**. Les fichiers `scene-*.png` sont les vues sans texte utilisées par l'index. Toutes les images proviennent du rendu réel dans Chromium headless, sans retouche. Les bulles et les particules sont figées, avec une graine déterministe ; la scène est recalculée seulement au chargement et au redimensionnement.

Pour refaire les captures, laisser le serveur ouvert et lancer dans un autre terminal :

```sh
cd preview-da
npx playwright install chromium # seulement si le navigateur de test n'est pas déjà installé
npm run capture
```

Utiliser `PREVIEW_URL=http://localhost:4180/preview-da/ npm run capture` pour un autre port. Vérifications : rendu et navigation des trois pages, absence d'erreur JavaScript et de requête externe, captures desktop et mise en page mobile. WebGL 2 est nécessaire ; ces previews ne sont pas un benchmark de performances du futur jeu.
