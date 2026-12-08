# Crédits — objets de loot Sandflow

Les dix modèles dérivés de ce dossier sont distribués sous [Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/). Conserver les attributions ci-dessous lors de leur redistribution ou utilisation dans le jeu. Les auteurs sources ne cautionnent pas ces adaptations.

Les programmes ont été extraits des fichiers Parquet officiels, puis construits avec **sand3d 1.6.3 / bpy 5.2.4 / Python 3.13.9**, dans un environnement isolé. Les lignes sont numérotées à partir de **0 dans le fichier Parquet indiqué**. Les copies exactes des programmes et métadonnées figurent dans `sources/`.

Adaptations communes : pose statique, suppression des articulations et animations, consolidation en un mesh par objet, nettoyage géométrique, normales, UV, matériaux PBR opaques sans textures externes, mise à l’échelle en mètres, origine centrée sous le modèle, export GLB Y-up. Adaptations réalisées le 10 novembre 2026 pour zfusion-47.

## Lampe de bureau — `desk_lamp.glb`

- Dataset : [Sandflow/sand3d-articraft](https://huggingface.co/datasets/Sandflow/sand3d-articraft) ; révision `1d07bdac8b8206556ad506d10872ed23e702e37c`.
- Fichier source : [data/articraft/train-00000-of-00002.parquet](https://huggingface.co/datasets/Sandflow/sand3d-articraft/blob/1d07bdac8b8206556ad506d10872ed23e702e37c/data/articraft/train-00000-of-00002.parquet) ; ligne **87** (index 0).
- Identifiant : `articraft-rec_create-a-simple-office-desk-lamp-with-a-weighted_20260426_043517_753346_bec61660` ; entrée Python : `office_desk_lamp`.
- Licence du programme et de l’asset source : **CC-BY-4.0** / **CC-BY-4.0**.
- Attribution fournie par le dataset : Articraft Data, Matt Zhou et al., record rec_create-a-simple-office-desk-lamp-with-a-weighted_20260426_043517_753346_bec61660, CC BY 4.0; modified: rewritten as a sand3d program
- SHA-256 du programme fourni par le dataset : `5e1c590281744702fe0538be5c0d4069239ed34b58c39ce8e7653fb28073a6b9`.
- Modifications spécifiques : Raccordement du socle au pied ; articulations figées.

## Enceinte portable — `portable_speaker.glb`

- Dataset : [Sandflow/sand3d-articraft](https://huggingface.co/datasets/Sandflow/sand3d-articraft) ; révision `1d07bdac8b8206556ad506d10872ed23e702e37c`.
- Fichier source : [data/articraft/train-00000-of-00002.parquet](https://huggingface.co/datasets/Sandflow/sand3d-articraft/blob/1d07bdac8b8206556ad506d10872ed23e702e37c/data/articraft/train-00000-of-00002.parquet) ; ligne **14** (index 0).
- Identifiant : `articraft-rec_portable_speaker_with_articulated_controls_bef8a2ccec6345e8b87d5444215925c4` ; entrée Python : `boombox_speaker`.
- Licence du programme et de l’asset source : **CC-BY-4.0** / **CC-BY-4.0**.
- Attribution fournie par le dataset : Articraft Data, Matt Zhou et al., record rec_portable_speaker_with_articulated_controls_bef8a2ccec6345e8b87d5444215925c4, CC BY 4.0; modified: rewritten as a sand3d program
- SHA-256 du programme fourni par le dataset : `effbf6a4ba6b80299aec3aa4ace2189390c9be291069c8a51fe2a58e66420a4d`.
- Modifications spécifiques : Réduction polygonale ; poignée et bouton figés.

## Jumelles — `binoculars.glb`

- Dataset : [Sandflow/sand3d-articraft](https://huggingface.co/datasets/Sandflow/sand3d-articraft) ; révision `1d07bdac8b8206556ad506d10872ed23e702e37c`.
- Fichier source : [data/articraft/train-00000-of-00002.parquet](https://huggingface.co/datasets/Sandflow/sand3d-articraft/blob/1d07bdac8b8206556ad506d10872ed23e702e37c/data/articraft/train-00000-of-00002.parquet) ; ligne **70** (index 0).
- Identifiant : `articraft-rec_binoculars_d798a32c5db14b32b4fe14baffbe4f66` ; entrée Python : `compact_roof_prism_binoculars`.
- Licence du programme et de l’asset source : **CC-BY-4.0** / **CC-BY-4.0**.
- Attribution fournie par le dataset : Articraft Data, Matt Zhou et al., record rec_binoculars_d798a32c5db14b32b4fe14baffbe4f66, CC BY 4.0; modified: rewritten as a sand3d program
- SHA-256 du programme fourni par le dataset : `44a25ca63abcbacd903c754d8e1ed0e63241140baba2e0b70ad4d44ae2fe0425`.
- Modifications spécifiques : Lentilles avancées hors des surfaces coplanaires ; bagues internes redondantes retirées ; articulations figées.

## Bouilloire — `electric_kettle.glb`

- Dataset : [Sandflow/sand3d-articraft](https://huggingface.co/datasets/Sandflow/sand3d-articraft) ; révision `1d07bdac8b8206556ad506d10872ed23e702e37c`.
- Fichier source : [data/articraft/train-00000-of-00002.parquet](https://huggingface.co/datasets/Sandflow/sand3d-articraft/blob/1d07bdac8b8206556ad506d10872ed23e702e37c/data/articraft/train-00000-of-00002.parquet) ; ligne **1375** (index 0).
- Identifiant : `articraft-rec_electric_kettle_with_hinged_lid_38d7599661b24e5884f23b40cc75eec9` ; entrée Python : `cordless_kettle`.
- Licence du programme et de l’asset source : **CC-BY-4.0** / **CC-BY-4.0**.
- Attribution fournie par le dataset : Articraft Data, Matt Zhou et al., record rec_electric_kettle_with_hinged_lid_38d7599661b24e5884f23b40cc75eec9, CC BY 4.0; modified: rewritten as a sand3d program
- SHA-256 du programme fourni par le dataset : `e93a231a00f6c9b7b12f467c2ef69dd934f4821762aa29ab00082235e8fe2130`.
- Modifications spécifiques : Coque et pièces conservées séparées topologiquement ; mécanismes figés ; matériaux opaques simplifiés.

## Globe de bureau — `desk_globe.glb`

- Dataset : [Sandflow/sand3d-articraft](https://huggingface.co/datasets/Sandflow/sand3d-articraft) ; révision `1d07bdac8b8206556ad506d10872ed23e702e37c`.
- Fichier source : [data/articraft/train-00000-of-00002.parquet](https://huggingface.co/datasets/Sandflow/sand3d-articraft/blob/1d07bdac8b8206556ad506d10872ed23e702e37c/data/articraft/train-00000-of-00002.parquet) ; ligne **1933** (index 0).
- Identifiant : `articraft-rec_globe_0002` ; entrée Python : `desktop_world_globe`.
- Licence du programme et de l’asset source : **CC-BY-4.0** / **CC-BY-4.0**.
- Attribution fournie par le dataset : Articraft Data, Matt Zhou et al., record rec_globe_0002, CC BY 4.0; modified: rewritten as a sand3d program
- SHA-256 du programme fourni par le dataset : `7bcb7ba683625ef5680fb10e0192e970ff3898cfddd088ecf7947a4eb27ccaee`.
- Modifications spécifiques : Continents saillants remplacés par des zones de matériau sur la sphère, suivant leur projection radiale ; réduction polygonale ; globe figé.

## Coffret — `watch_box.glb`

- Dataset : [Sandflow/sand3d-articraft](https://huggingface.co/datasets/Sandflow/sand3d-articraft) ; révision `1d07bdac8b8206556ad506d10872ed23e702e37c`.
- Fichier source : [data/articraft/train-00000-of-00002.parquet](https://huggingface.co/datasets/Sandflow/sand3d-articraft/blob/1d07bdac8b8206556ad506d10872ed23e702e37c/data/articraft/train-00000-of-00002.parquet) ; ligne **25** (index 0).
- Identifiant : `articraft-rec_watch_winder_box_with_hinged_lid_f219930dd7e549e89a9029788e23402d` ; entrée Python : `watch_winder_presentation_box`.
- Licence du programme et de l’asset source : **CC-BY-4.0** / **CC-BY-4.0**.
- Attribution fournie par le dataset : Articraft Data, Matt Zhou et al., record rec_watch_winder_box_with_hinged_lid_f219930dd7e549e89a9029788e23402d, CC BY 4.0; modified: rewritten as a sand3d program
- SHA-256 du programme fourni par le dataset : `b27f35bd0f74d13b3e222b43bf5797b30e87fb1aacb9918777f95baafa129815`.
- Modifications spécifiques : Coffret fermé statique ; mécanisme intérieur invisible supprimé ; panneau opaque ; raccords du cadre ajustés et petits biseaux ajoutés.

## Marteau — `claw_hammer.glb`

- Dataset : [Sandflow/sand3d-simready](https://huggingface.co/datasets/Sandflow/sand3d-simready) ; révision `ba1baf9d89ddf57433d7c47cb461f6d8883067a1`.
- Fichier source : [data/simready/validation-00000-of-00001.parquet](https://huggingface.co/datasets/Sandflow/sand3d-simready/blob/ba1baf9d89ddf57433d7c47cb461f6d8883067a1/data/simready/validation-00000-of-00001.parquet) ; ligne **44** (index 0).
- Identifiant : `simready-tool_hammer_a01` ; entrée Python : `claw_hammer`.
- Licence du programme et de l’asset source : **CC-BY-4.0** / **CC-BY-4.0**.
- Attribution fournie par le dataset : NVIDIA SimReady assets: "tool_hammer_a01" by NVIDIA, https://huggingface.co/datasets/nvidia/simready-assets/tree/653d91e182011f357cf1644013cc94ddf194d349/tool_hammer_a01, CC BY 4.0; modified: rewritten as a sand3d program
- SHA-256 du programme fourni par le dataset : `cc945405a8d4c38704d884db4b27eb29d00830b8cc19860afeeeeb33ead1fd2a`.
- Modifications spécifiques : Réduction polygonale et recalcul des normales.

## Flacon bouché — `corked_bottle.glb`

- Dataset : [Sandflow/sand3d-simready](https://huggingface.co/datasets/Sandflow/sand3d-simready) ; révision `ba1baf9d89ddf57433d7c47cb461f6d8883067a1`.
- Fichier source : [data/simready/validation-00000-of-00001.parquet](https://huggingface.co/datasets/Sandflow/sand3d-simready/blob/ba1baf9d89ddf57433d7c47cb461f6d8883067a1/data/simready/validation-00000-of-00001.parquet) ; ligne **51** (index 0).
- Identifiant : `simready-misc_bottle_corked_a01` ; entrée Python : `bottle`.
- Licence du programme et de l’asset source : **CC-BY-4.0** / **CC-BY-4.0**.
- Attribution fournie par le dataset : NVIDIA SimReady assets: "misc_bottle_corked_a01" by NVIDIA, https://huggingface.co/datasets/nvidia/simready-assets/tree/653d91e182011f357cf1644013cc94ddf194d349/misc_bottle_corked_a01, CC BY 4.0; modified: rewritten as a sand3d program
- SHA-256 du programme fourni par le dataset : `094118d5d76044270e88f189065f27e76ed10536c42e04637e1f02f5a03bbbef`.
- Modifications spécifiques : Réduction polygonale ; verre ambré représenté par un matériau opaque brillant.

## Multimètre — `multimeter.glb`

- Dataset : [Sandflow/sand3d-simready](https://huggingface.co/datasets/Sandflow/sand3d-simready) ; révision `ba1baf9d89ddf57433d7c47cb461f6d8883067a1`.
- Fichier source : [data/simready/validation-00000-of-00001.parquet](https://huggingface.co/datasets/Sandflow/sand3d-simready/blob/ba1baf9d89ddf57433d7c47cb461f6d8883067a1/data/simready/validation-00000-of-00001.parquet) ; ligne **0** (index 0).
- Identifiant : `simready-testingTool_multimeter_c01` ; entrée Python : `controller`.
- Licence du programme et de l’asset source : **CC-BY-4.0** / **CC-BY-4.0**.
- Attribution fournie par le dataset : NVIDIA SimReady assets: "testingTool_multimeter_c01" by NVIDIA, https://huggingface.co/datasets/nvidia/simready-assets/tree/653d91e182011f357cf1644013cc94ddf194d349/testingTool_multimeter_c01, CC BY 4.0; modified: rewritten as a sand3d program
- SHA-256 du programme fourni par le dataset : `cd2860bbb35a430376c821f02891a9834fd9b17ec7430a35a5b16816bc0c5182`.
- Modifications spécifiques : Boutons décalés pour supprimer la superposition avec la coque ; réduction polygonale.

## Grille-pain — `toaster.glb`

- Dataset : [Sandflow/sand3d-simready](https://huggingface.co/datasets/Sandflow/sand3d-simready) ; révision `ba1baf9d89ddf57433d7c47cb461f6d8883067a1`.
- Fichier source : [data/simready/validation-00000-of-00001.parquet](https://huggingface.co/datasets/Sandflow/sand3d-simready/blob/ba1baf9d89ddf57433d7c47cb461f6d8883067a1/data/simready/validation-00000-of-00001.parquet) ; ligne **92** (index 0).
- Identifiant : `simready-appliance_toaster_a01` ; entrée Python : `toaster`.
- Licence du programme et de l’asset source : **CC-BY-4.0** / **CC-BY-4.0**.
- Attribution fournie par le dataset : NVIDIA SimReady assets: "appliance_toaster_a01" by NVIDIA, https://huggingface.co/datasets/nvidia/simready-assets/tree/19512d4dd4b7c0868530efd3ec62277fa2dc1cde/appliance_toaster_a01, CC BY 4.0; modified: rewritten as a sand3d program
- SHA-256 du programme fourni par le dataset : `46e571b7310f6b93e4c9e482af927014cf333c9ad3171a319312cd489ff24637`.
- Modifications spécifiques : Plateau et tiges internes redondants supprimés ; doublures, pieds et guide ajustés pour éliminer les surfaces coplanaires ; réduction polygonale.

## Bibliothèque de construction

[sand3d](https://github.com/Sandflow-ai/sand3d), version 1.6.3, Sandflow-ai — licence Apache-2.0. Texte intégral conservé dans `sources/SAND3D_LICENSE.txt`. Cette licence concerne la bibliothèque ; les objets dérivés des datasets restent soumis à CC BY 4.0.

Sources Articraft : Matt Zhou et al., **Articraft Data**, tels qu’attribués dans les métadonnées Sandflow ; [référence du dataset](https://huggingface.co/datasets/Sandflow/sand3d-articraft). Sources SimReady : **NVIDIA**, avec les liens individuels et révisions d’origine indiqués ci-dessus. Sandflow-ai fournit les reconstructions en programmes sand3d.
