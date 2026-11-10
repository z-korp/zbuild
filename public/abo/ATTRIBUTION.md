# Amazon Berkeley Objects — modèles utilisés par Zbuild

Les modèles, textures, images de produits et informations de catalogue proviennent d’Amazon Berkeley Objects (ABO), Amazon.com, sous licence [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/). Le texte intégral est fourni dans `LICENSE-CC-BY-4.0.txt`.

- Source originale : https://amazon-berkeley-objects.s3.amazonaws.com/index.html
- Conversion et préparation GLB : CodePawl, https://huggingface.co/datasets/codepawl/abo-glb
- Révision du dataset : `11517bd633d927f9e78e4614973e07f7819122e4`.
- Adaptations CodePawl utilisées : conversion GLB, compression Meshopt, textures KTX2 et simplification LOD1 ; miniatures WebP.
- Adaptations Zbuild : translation au sol, centrage et placement dans la scène ; l’échelle en mètres est conservée.

Les identifiants des douze objets distribués avec l’application figurent dans `featured` de `src/data/abo-catalog.json`. Les autres modèles sont téléchargés à la demande depuis la même révision. Les exports JSON indiquent les identifiants utilisés et les crédits ; les exports PNG affichent une attribution.

Référence du dataset original : Collins et al., _ABO: Dataset and Benchmarks for Real-World 3D Object Understanding_, CVPR 2022.

Ni Amazon ni CodePawl ne sont présentés comme partenaires ou garants de Zbuild.
