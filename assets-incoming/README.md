# assets-incoming — vrais assets pour Alchimie aveugle

Assets CC0 sélectionnés pour remplacer les objets en primitives du labo (branche de jeu
`carldouch/alchimie-aveugle-3d-apprenti`, code du jeu non modifié ici). Rien n'est encore branché
dans le jeu.

| Dossier | Contenu |
|---|---|
| `raw/` | Fichiers téléchargés tels quels (Kenney : `.glb` + `Textures/colormap.png` + `License.txt` du pack ; Poly Pizza : `.glb` par id). Données non fiables : aucun script n'y est exécuté. |
| `glb/` | Versions normalisées : un `.glb` autonome par objet, mètres, Y en haut, origine au centre-bas, transforms appliqués, matériaux mats (roughness 1, metalness 0), couleurs unies ramenées à la palette commune. |
| `manifest.json` | Pour chaque fichier : source, URL, licence et preuve de licence, auteur, modifications, dimensions, triangles, sha256 ; palette ; objets manquants avec leur brief. |
| `boards/` | Planches avant/après par objet (`<id>.png`, rendu three.js, fond neutre, après en ombrage toon), `overview.png`, et deux planches d'échelle commune `lineup_*.png`. |
| `briefs/BRIEFS.md` | Briefs de modélisation pour les 8 objets sans CC0 satisfaisant. |
| `blender/` | Ces 8 objets modélisés dans Blender d'après les briefs : un `.glb` par objet, `planche.png` (planche commune), `alchimie_props.blend` et les scripts `build_props.py` / `render_board.py`. Dans le manifest : `source: "blender"`. Deuxième passe (DA façon Peak) : chaque objet est un Empty racine (nom = id, origine au centre-bas au sol, sauf la fosse au niveau du sol et le rebord au pied de sa face avant) avec un sous-objet par partie colorisable (`Mandrake_Body`, `Mandrake_Face`, `Portal_Stones`…, un matériau `M_<couleur>` chacun, noms inchangés), UV 0-1 sur chaque partie, ombrage lisse coupé à 40°, chanfreins arrondis ; `Acid_Surface` et `Portal_Ring` gardent leur nom (et `Portal_Ring` a maintenant des UV). `fix_cc0.py` applique dans le même `.blend` les retours three.js sur six modèles CC0 de `glb/` (`sign_post`, `floor_stone`, `ing_moondust`, `fire_pit`, `wall_stone`, `ladle`, détail en tête du script) ; à relancer une fois après chaque `normalize.mjs`, qui les écrase. Avant/après : `docs/blender-polish-previews/`. |

Régénérer (depuis la racine du dépôt) : `cd tools/asset-pipeline && npm i && cd ../.. && node tools/asset-pipeline/normalize.mjs && node tools/asset-pipeline/boards.mjs`. La sélection, les tailles cibles et la palette sont dans `tools/asset-pipeline/selection.json`.

## Licences

Uniquement CC0 1.0 : packs Kenney (licence lue dans `License.txt` de chaque pack et sur la page kenney.nl) et modèles Poly Pizza dont la page indique `"Licence": "CC0 1.0"` (Quaternius, KayKit/Kay Lousberg, CreativeTrio, MilkAndBanana, iPoly3D…). Tous les candidats CC-BY 3.0 (Poly by Google, Don Carson…) ont été écartés. Aucun asset issu d'un jeu existant.

## Inventaire des objets visibles en jeu

Note de qualité de l'existant : 1 = placeholder brut, 5 = finale.

| Objet | Fait aujourd'hui avec | Note | Remplacement |
|---|---|---|---|
| Chaudron | `LatheGeometry` + disque `CircleGeometry` (liquide TSL), `src/lab.js` | 2 | `glb/cauldron.glb` (Quaternius) |
| Liquide du chaudron | disque + couleur mélangée | 3 | gardé (piloté par le jeu) ; à remonter à y≈1.15 avec le nouveau chaudron |
| Louche | cylindre + demi-sphère, `src/viewmodel.js` | 1 | `glb/ladle.glb` (MilkAndBanana) |
| Fiole de potion (toutes identiques) | sphère + cylindre + bouchon, `potionMesh()` | 2 | `glb/potion_flask.glb` (Quaternius), variante `potion_flask_alt.glb` (Kenney) |
| Mandragore | cône + sphère verts (`root`) | 1 | **brief** |
| Œil de triton | sphère jaune (`orb`) | 1 | **brief** |
| Poudre de lune | cylindre + dôme (`dust`) | 1 | `glb/ing_moondust.glb` (pot, CreativeTrio) |
| Champignon bleu | cylindre + demi-sphère (`cap`) | 2 | `glb/ing_bluecap.glb` (Quaternius, recoloré bleu) |
| Plume de phénix | cône aplati (`feather`) | 1 | **brief** |
| Sel noir | octaèdre étiré (`crystal`) | 2 | `glb/ing_blacksalt.glb` (Quaternius, recoloré) |
| Bave de crapaud | sphère écrasée (`blob`) | 1 | **brief** |
| Racine ardente | cône + sphère roses (`root`) | 1 | `glb/ing_emberroot.glb` (Kenney betterave) |
| Socles d'ingrédients (×8) | `CylinderGeometry` brun | 1 | `glb/pedestal.glb` (Quaternius) |
| Étiquettes d'ingrédients | sprites texte canvas | 3 | gardées (UI) |
| Murs (ouest, est, fond) | boîtes fusionnées + shader pierre/bande hazard, `src/world.js` | 2 | `glb/wall_stone.glb` (Kenney, module 4 m) |
| Sol | plan 400 m + `GridHelper`, `src/main.js` | 1 | `glb/floor_stone.glb` (Kenney, dalle 4 m) |
| Portes | aucune (mur plein derrière le labo) | – | `glb/door_arch.glb` (Kenney) proposé |
| Feu du chaudron | `PointLight` seule | 1 | `glb/fire_pit.glb` (Quaternius) |
| Fosse acide | plan vert animé | 2 | **brief** (bordure + surface pour le shader) |
| Haut rebord | boîte 10 × 1.7 m | 1 | **brief** |
| Tunnel bas | 3 boîtes | 1 | **brief** |
| Portail de sortie | `TorusGeometry` + dalle jaune | 2 | **brief** |
| Panneaux d'obstacle | sprites texte flottants | 2 | `glb/sign_post.glb` (Kenney) comme support, texte gardé |
| Décor du labo | absent | – | 14 décors CC0 : bibliothèque, livre, grimoire, bougies, lanterne, table, tonneau, coffre, caisse, bannière, toile, crâne, parchemin, tapis |
| Apprentis (corps, bras POV) | `public/models/apprenti*.glb` toon | 4 | hors périmètre |
| Éclaboussures / explosions | sphères + lumières | 3 | hors périmètre (FX) |
