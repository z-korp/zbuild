# Briefs de modélisation — objets sans asset CC0 satisfaisant

Pour un modélisateur Blender. Contraintes communes : low-poly stylisé façon jeux coop indé (formes simples et rondes, couleurs franches, matériaux mats, prévu pour un ombrage toon), mètres, Y en haut, origine au centre-bas, export .glb sans texture (un matériau uni par couleur, couleurs de la palette de `../manifest.json`), échelle cohérente avec `../boards/lineup_*.png`.

## Mandragore (`ing_mandrake`)

Remplace : ingredientMesh shape 'root' (mandrake). Planche : `../boards/ing_mandrake.png`.

Pourquoi pas de CC0 : Aucune mandragore CC0 stylisée ; seules des carottes/radis (lecture « légume », pas « racine magique »).

- **Forme** : Racine humanoïde trapue : corps en navet allongé, deux « bras » et deux « jambes » racines courtes, visage simple (2 trous d'yeux, bouche ouverte en O), touffe de 3-4 feuilles larges sur la tête.
- **Taille** : 0.32 m de haut (feuilles comprises), 0.14 m de large.
- **Couleurs** : Corps beige-brun #c99a6e, feuilles vert #6fbf5a / #3f8a4e, intérieur bouche #6b4a3a.
- **Style** : Low-poly 300-600 tris, formes rondes et gonflées, flat shading par grandes facettes, 1 matériau par couleur (pas de texture), origine au centre-bas.

## Œil de triton (`ing_newt_eye`)

Remplace : ingredientMesh shape 'orb' (newt). Planche : `../boards/ing_newt_eye.png`.

Pourquoi pas de CC0 : Les yeux CC0 trouvés sont des personnages (Eye Wizard) ou sous CC-BY.

- **Forme** : Globe oculaire légèrement aplati posé sur une petite coupelle de verre ou un petit tas de gelée ; iris fendu vertical (pupille de reptile), 2-3 veinules en relief optionnelles.
- **Taille** : Diamètre 0.2 m, hauteur totale 0.22 m.
- **Couleurs** : Blanc de l'œil #f2eee6, iris jaune #f0c850, pupille #3d3a4a, coupelle #dfe8ef.
- **Style** : Low-poly 200-400 tris, sphère facettée douce, matériaux mats unis, lisible de loin (iris très large).

## Plume de phénix (`ing_phoenix_feather`)

Remplace : ingredientMesh shape 'feather' (phoenix). Planche : `../boards/ing_phoenix_feather.png`.

Pourquoi pas de CC0 : Plumes Poly Pizza uniquement sous CC-BY ou trop réalistes ; rien en CC0.

- **Forme** : Grande plume courbée en S léger, tige visible, barbes découpées en 4-5 « flammes » arrondies, pointe enroulée ; plantée debout ou posée en biais sur une petite base.
- **Taille** : 0.4 m de long, 0.12 m de large, épaisseur 0.02 m (volume, pas un plan).
- **Couleurs** : Dégradé par bandes : base rouge #c8504a, milieu orange #e8834a, pointe jaune #f0c850 ; tige #e8d6b0.
- **Style** : Low-poly 200-500 tris, silhouette très lisible, flat shading, bandes de couleur par matériaux (pas de texture).

## Bave de crapaud (`ing_toad_slime`)

Remplace : ingredientMesh shape 'blob' (toadslime). Planche : `../boards/ing_toad_slime.png`.

Pourquoi pas de CC0 : Les slimes CC0 (Quaternius) sont des créatures avec des yeux, pas une matière.

- **Forme** : Flaque gélatineuse en goutte épaisse dans une petite fiole ouverte ou sur une soucoupe : 2-3 lobes, une coulure qui déborde, 3 bulles en relief.
- **Taille** : 0.3 m de large, 0.15 m de haut.
- **Couleurs** : Gelée vert #6fbf5a avec reflets #3f8a4e, soucoupe #8a88a8.
- **Style** : Low-poly 200-400 tris, formes molles et rondes, matériaux mats (la transparence sera gérée en jeu).

## Fosse acide (`obstacle_acid_pit`)

Remplace : src/world.js pit (PlaneGeometry verte). Planche : `../boards/obstacle_acid_pit.png`.

Pourquoi pas de CC0 : Aucune fosse/bordure modulaire CC0 au gabarit 10 × 4 m ; les kits Kenney n'ont pas de bord de bassin.

- **Forme** : Kit modulaire : bordure de pierres arrondies (module droit 2 m, coin), parois intérieures descendant de 0.6 m, surface d'acide séparée (plan subdivisé 10 × 4 m pour le shader existant), quelques bulles et os qui dépassent.
- **Taille** : Fosse 10 m (X) × 4 m (Z), bord haut de 0.15 m au-dessus du sol, profondeur visuelle 0.6 m.
- **Couleurs** : Pierres #8a88a8 / #5a5872, acide #6fbf5a (couleur pilotée par le shader), os #f2eee6.
- **Style** : Low-poly, pierres en galets gonflés, chanfreins larges, cohérent avec modular-dungeon-kit de Kenney (déjà retenu pour murs et sol).

## Haut rebord (`obstacle_ledge`)

Remplace : src/world.js LEDGE (boîte 10 × 1.7 × 13 m). Planche : `../boards/obstacle_ledge.png`.

Pourquoi pas de CC0 : Pas de plateforme CC0 avec une face d'escalade au bon gabarit (1.7 m) ; les murs Kenney font 4 m.

- **Forme** : Face avant d'un promontoire de pierre : blocs maçonnés irréguliers, corniche arrondie en haut, 2-3 prises (pierres saillantes) qui suggèrent l'escalade, lierre ou racines optionnels. Module répétable de 2 m de large.
- **Taille** : 1.7 m de haut exactement (collision), module 2 m (X) × 0.4 m d'épaisseur ; 5 modules couvrent 10 m.
- **Couleurs** : Pierre #8a88a8 / #b4b2cc, joints #5a5872, mousse #6fbf5a.
- **Style** : Low-poly cohérent avec Kenney modular-dungeon-kit, arêtes chanfreinées, origine au centre-bas de la face avant.

## Tunnel bas (`obstacle_tunnel`)

Remplace : src/world.js tunnel (3 boîtes). Planche : `../boards/obstacle_tunnel.png`.

Pourquoi pas de CC0 : Les arches CC0 (castle-kit, fantasy-town) sont à hauteur d'homme ; il faut un passage de 0.95 m qu'on ne peut pas mettre à l'échelle sans déformer.

- **Forme** : Mur épais percé d'une petite arche ronde (trou de souris géant) : encadrement de pierres en voussoir, clé de voûte marquée, quelques briques manquantes autour.
- **Taille** : Ouverture 1.2 m de large × 0.95 m de haut (gabarit de collision), mur 10 m × 3 m d'épaisseur, hauteur visible 3 m.
- **Couleurs** : Pierre #8a88a8, voussoir #b4b2cc, intérieur sombre #3d3a4a.
- **Style** : Low-poly, formes rondes et généreuses, lisible depuis l'autre bout du couloir.

## Portail de sortie (`exit_portal`)

Remplace : src/world.js portal (Torus) + pad. Planche : `../boards/exit_portal.png`.

Pourquoi pas de CC0 : Les portails trouvés sont sous CC-BY 3.0 (Poly by Google, etc.), aucun en CC0.

- **Forme** : Arche circulaire de pierre runique posée sur une dalle ronde à 2 marches ; anneau intérieur séparé pour le shader lumineux existant ; 4 cristaux sur l'arche.
- **Taille** : Diamètre intérieur 3.2 m, dalle 4 m de diamètre, hauteur totale 3.8 m.
- **Couleurs** : Pierre #8a88a8, runes et cristaux #f0c850 (émissif géré en jeu), dalle #b4b2cc.
- **Style** : Low-poly cohérent avec les murs Kenney, runes en relief simple, origine au centre-bas de la dalle.
