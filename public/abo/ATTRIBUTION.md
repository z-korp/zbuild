# Amazon Berkeley Objects — models used by Zbuild

Models, textures, product images and catalogue information come from Amazon Berkeley Objects (ABO), Amazon.com, under [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/). The full licence is included in `LICENSE-CC-BY-4.0.txt`.

- Original source: https://amazon-berkeley-objects.s3.amazonaws.com/index.html
- GLB conversion and preparation: CodePawl, https://huggingface.co/datasets/codepawl/abo-glb
- Dataset revision: `11517bd633d927f9e78e4614973e07f7819122e4`.
- CodePawl adaptations used: GLB conversion, Meshopt compression, KTX2 textures and LOD1 simplification; WebP thumbnails.
- Zbuild adaptations: floor alignment, centring and scene placement; scale in metres is retained.

The twelve bundled object identifiers are listed in `featured` in `src/data/abo-catalog.json`. Other models download on demand from the same revision. JSON exports include used identifiers and credits; PNG exports display attribution.

Original dataset reference: Collins et al., _ABO: Dataset and Benchmarks for Real-World 3D Object Understanding_, CVPR 2022.

Neither Amazon nor CodePawl is presented as a partner or guarantor of Zbuild.
