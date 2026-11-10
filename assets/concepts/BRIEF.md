# Brief concepts 3D — zfusion (pour génération Tripo multi-vues)

Jeu : coop Lethal Company-like, on joue des petits aliens mignons (voir `alien_reference_front.png`) qui récupèrent des objets et les ramènent à leur vaisseau. Style visuel : formes douces et arrondies, look "produit" propre, plastique mat blanc cassé + gris anthracite + accents cyan lumineux (voir `scanner_style_reference.png` et `flashlight_style_reference.png`). Low-poly friendly, silhouettes lisibles, pas de détails fins.

Pour CHAQUE asset, génère avec ton outil de génération d'images des vues de référence **séparées** (un fichier PNG par vue, 1024x1024), **rendu clay / argile gris clair uniforme** (pas de textures, pas de décor, fond uni gris très clair, éclairage studio doux, ombres légères, objet centré entier dans le cadre, caméra orthographique-like à hauteur moyenne) :
- `front.png` (face), `left.png` (profil gauche), `back.png` (arrière), `right.png` (profil droit)
- + une vue `color_34.png` en 3/4 avant AVEC les couleurs finales (pour la texture)
Les 4 vues clay doivent montrer EXACTEMENT le même objet (mêmes proportions, mêmes détails) : c'est une planche de turnaround pour reconstruction 3D.

## Asset 1 — `ship/` : le vaisseau cargo de l'équipe
Petit vaisseau d'atterrissage posé au sol, ~6 m x 6 m au sol, ~3,5 m de haut. Forme ronde/ovoïde douce (style soucoupe trapue ou capsule cargo), une grande rampe/porte arrière ouverte (côté "back") donnant sur une soute vide où on dépose le loot, 3 pieds d'atterrissage, hublot cockpit avant, petites lumières cyan. Le joueur doit pouvoir entrer dans la soute par la rampe.

## Asset 2 — `monster/` : la créature de nuit
Créature hostile qui rôde la nuit, ~1,8 m, même univers mignon-mais-inquiétant : silhouette élancée et voûtée, longs bras, tête sans visage avec un seul gros œil lumineux (orange/rouge), peau lisse sombre (anthracite/violet). Pose en **T-pose ou A-pose**, bras écartés, jambes légèrement écartées, symétrique (pour le rig).

Sauvegarde dans `assets/concepts/ship/` et `assets/concepts/monster/`. Vérifie toi-même la cohérence des vues entre elles et régénère si une vue diverge. Termine en listant les fichiers.
