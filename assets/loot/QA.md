# Contrôle du lot

Dix GLB réimportés individuellement dans bpy 5.2.4. Tous passent le contrôle géométrique automatisé et ont été inspectés en rendu matière de face et de dos, ainsi qu’en vue filaire.

Chaque fichier contient un seul nœud mesh statique, avec transformée identité, sans animation, squelette, joint, caméra ou lumière. Les sommets sont en mètres et Y-up ; minimum Y = 0, centre de la boîte englobante en X/Z = 0. Les matériaux utilisent base color, roughness et metallic ; aucune texture externe. Les UV sont dépliés.

| Objet | Triangles | Dimensions X × Y × Z, mètres (Y vertical) | Contrôle |
|---|---:|---|---|
| Lampe de bureau (`desk_lamp.glb`) | 2196 | 0.4200 × 0.3515 × 0.1325 | OK |
| Enceinte portable (`portable_speaker.glb`) | 4300 | 0.3400 × 0.2268 × 0.1296 | OK |
| Jumelles (`binoculars.glb`) | 2904 | 0.1654 × 0.1517 × 0.1800 | OK |
| Bouilloire (`electric_kettle.glb`) | 2822 | 0.2140 × 0.2700 × 0.2455 | OK |
| Globe de bureau (`desk_globe.glb`) | 4300 | 0.3226 × 0.3600 × 0.3061 | OK |
| Coffret (`watch_box.glb`) | 1080 | 0.2000 × 0.1211 × 0.1611 | OK |
| Marteau (`claw_hammer.glb`) | 4300 | 0.1086 × 0.0262 × 0.3200 | OK |
| Flacon bouché (`corked_bottle.glb`) | 4300 | 0.0947 × 0.2300 × 0.0945 | OK |
| Multimètre (`multimeter.glb`) | 4300 | 0.0992 × 0.0446 × 0.2000 | OK |
| Grille-pain (`toaster.glb`) | 4300 | 0.1518 × 0.1762 × 0.3000 | OK |

## Avertissements acceptés

Les avertissements restants concernent uniquement des interfaces mécaniques : faces internes dos à dos, sommets distincts aux jonctions de pièces, ou petits composants entièrement enfermés. Ils sont conservés pour préserver les assemblages statiques. Aucun chevauchement coplanaire de faces orientées dans le même sens, pièce détachée, normale inversée, surface dégénérée ou UV nul ne reste signalé.

- `desk_lamp.glb` : hidden back-to-back faces: desk_lamp (78 pairs) - delete to save tris.
- `portable_speaker.glb` : hidden back-to-back faces: portable_speaker (190 pairs) - delete to save tris.
- `electric_kettle.glb` : electric_kettle: duplicate verts=64 loose verts=0; hidden back-to-back faces: electric_kettle (368 pairs) - delete to save tris; 2 parts fully enclosed, not touching (eyes/internals?): ['electric_kettle', 'electric_kettle'].
- `desk_globe.glb` : hidden back-to-back faces: desk_globe (150 pairs) - delete to save tris; 2 parts fully enclosed, not touching (eyes/internals?): ['desk_globe', 'desk_globe'].
- `watch_box.glb` : watch_box: duplicate verts=2 loose verts=0; hidden back-to-back faces: watch_box (38 pairs) - delete to save tris.
- `multimeter.glb` : hidden back-to-back faces: multimeter (6 pairs) - delete to save tris.
- `toaster.glb` : hidden back-to-back faces: toaster (12 pairs) - delete to save tris.

Le globe est une représentation décorative stylisée, pas une carte géographique exacte. Les panneaux et lentilles utilisent des matériaux opaques brillants pour rester sur un PBR simple et portable.

Les fichiers de travail, versions exactes des données, rapports détaillés et rendus individuels se trouvent dans `_build/`. Ce dossier de construction contient aussi le venv et les Parquet : il n’est pas nécessaire de le transférer pour intégrer les objets au jeu.
