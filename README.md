# Zbuild

Atelier de plans architecturaux en français, avec un plan SVG interactif et une maquette Three.js synchronisée.

```sh
npm ci
npm run dev
```

Ouvrir l’adresse affichée par Vite. Le premier lancement charge un exemple ; **Nouveau** crée un plan vierge.

## Depuis un autre ordinateur du réseau

`npm run dev` écoute sur le réseau local, au port **5173**. Sur un ordinateur connecté au même réseau, ouvrir l’adresse **Network** affichée par Vite, par exemple `http://192.168.1.102:5173/`. Le Mac et le serveur doivent rester allumés ; l’adresse peut changer si le routeur attribue une nouvelle IP.

Les projets restent propres à chaque navigateur et adresse. Pour reprendre le même plan ailleurs, exporter le projet JSON puis l’importer sur l’autre ordinateur. Sur une adresse locale en HTTP, le cache persistant des GLB peut être indisponible ; leur chargement et l’édition restent utilisables.

## Utilisation

- **M** : tracer une chaîne de murs. **Maj** contraint le segment ; **Échap** termine le tracé.
- **P** : dessiner une pièce rectangulaire en cliquant deux coins opposés.
- **D / F** : placer une porte ou une fenêtre sur un mur.
- **V** : sélectionner un élément. Les propriétés sont modifiables dans le panneau droit ; les poignées déplacent les extrémités des murs et leurs jonctions.
- **Bibliothèque** : placer du mobilier, le déplacer sur le plan, puis utiliser **R** pour le tourner.
- **H / Espace** : déplacer le plan. Molette : zoomer.
- **Suppr / Retour arrière** : supprimer. **⌘/Ctrl Z** : annuler. **⌘/Ctrl Maj Z** : rétablir.
- Vue 3D : glisser pour tourner ; clic droit pour déplacer ; molette pour zoomer. **Coupe** abaisse les murs à 1,20 m pour voir l’intérieur.

Les projets sont enregistrés dans le `localStorage` du navigateur, sans serveur ni compte. Un nouveau projet remplace le projet local. Exporter le JSON permet de le conserver et de le réimporter ; SVG et PNG servent à exporter le plan et la maquette.

## Mobilier ABO

La bibliothèque indexe les **7 953 objets** du dataset [CodePawl / ABO GLB](https://huggingface.co/datasets/codepawl/abo-glb) : recherche, catégories, miniatures, placement, rotation et élévation. Douze modèles texturés sont fournis dans `public/abo`, dont les canapés, la table et le lit du projet d’exemple. Cuisine, baignoire et plante restent schématiques.

Les GLB LOD1 conservent leurs dimensions en mètres. Les textures KTX2 et les maillages Meshopt sont décodés dans le navigateur, avec les décodeurs fournis localement. Un modèle déjà chargé est partagé entre ses instances ; sélectionner ou déplacer un meuble ne le recharge pas. La source et la révision sont fixées dans `src/data/abo-catalog.json`.

Les autres objets et leurs miniatures viennent de Hugging Face à la demande. Aucun plan n’est envoyé au dataset. Les GLB utilisés sont conservés dans CacheStorage si le navigateur l’autorise ; le cache peut être supprimé par le navigateur et n’est pas une sauvegarde. Avec le serveur local actif, les douze modèles inclus restent disponibles sans Internet ; les autres nécessitent un téléchargement préalable. L’application entière et les miniatures distantes n’ont pas encore de cache hors ligne. Le JSON conserve les références aux objets, pas les fichiers GLB.

Les crédits Amazon.com / ABO et CodePawl, ainsi que la licence CC BY 4.0, sont visibles dans la bibliothèque et les exports. Voir [l’attribution complète](public/abo/ATTRIBUTION.md).

Pour régénérer le catalogue et la sélection locale depuis la révision fixée :

```sh
node scripts/sync-abo.mjs
```

## Aperçu 67.js

Le bouton **Aperçu 67.js**, au-dessus de la maquette, ouvre un rendu local expérimental du projet courant. Les murs, ouvertures et objets ABO sont transférés dans Renderer67 ; glisser et zoomer permet d’explorer, deux ambiances lumineuses sont proposées et **Exporter PNG** conserve les crédits des objets. Fermer l’aperçu rend la main à l’éditeur sans modifier le projet.

L’intégration utilise `@codepawlhq/67js` **0.18.0**, chargé à la demande. Il s’agit de son rendu raster WebGL2, avec un budget d’allocation estimé à 256 Mio ; ses modules de path tracing et son serveur MCP ne sont pas activés. Les modèles distants suivent les mêmes conditions réseau/cache que la bibliothèque. Les ressources du rendu sont libérées à la fermeture. [Licence MIT](public/renderers/67js-LICENSE.txt) et [notices](public/renderers/67js-THIRD-PARTY-NOTICES.md).

## Solutions de rendu

Voir [le comparatif des options de rendu](docs/options-rendu.md) : navigateur, moteurs locaux, cloud, sketch et IA, avec la proposition de trajectoire MVP.

## Vérification

```sh
npm test
npm run build
```

## Périmètre du prototype

Un seul niveau, murs droits et ouvertures rectangulaires. Les pièces sont détectées à partir des contours fermés, y compris les intersections et les cloisons. Les surfaces sont indicatives et mesurées aux axes des murs ; ce prototype ne remplace pas un outil de plans réglementaires ou de calcul de structure. Pas encore de toiture, d’étages, d’export IFC/DWG ou de collaboration.

Le plan 2D reste utilisable sans WebGL. Les polices Google Fonts ont des polices de repli locales.
