# Example data: separate license

The files in this folder are based on two openly licensed datasets and are not licensed under the application's MIT software license.

- **GigaBot N46 v1**: Osman Bodur, Tanmay Badhan, Sri Sai Malik Karthikeya Varma Bhupathiraju, Yigit Salih Emecen, Friedrich Bleicher, TU Wien. [DOI 10.48436/7qe6e-wmw04](https://researchdata.tuwien.ac.at/records/7qe6e-wmw04). The real point map was converted, transformed using the published estimated pose and cropped spatially; the supplied CAD STL is unchanged, and control centroids were derived from the STL. The file [gigabot-source.json](gigabot-source.json) documents the provenance and changes.
- **T-LESS**: T. Hodaň, P. Haluza, Š. Obdržálek, J. Matas, M. Lourakis, X. Zabulis, WACV 2017. [Dataset](https://cmp.felk.cvut.cz/t-less/). Reconstructed RGB-D mesh vertices converted to PLY; source CAD triangulation converted to STL. See [source.json](source.json).

The original data and distributed converted data retain [Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/). Credit the dataset creators and indicate the transformations when reusing the files. Neither dataset is an independently calibrated metrological reference.

### T-LESS object 19 reconstructed surface (v0.13)

`tless19-reconstructed.stl` is a binary STL conversion of the original `models_reconst/obj_000019.ply` Primesense RGB-D reconstructed mesh, all 11,654 vertices and 23,304 triangular faces. Coordinates are written as float32 as declared in the original PLY; no smoothing, reduction, new alignment, or added geometry. STL normals are not copied. The same source CAD tessellation is reused. Attribution and CC BY 4.0 remain as above; see [conversion and checksums](tless19-surface-source.json). This is reconstructed surface geometry, not raw point measurements.
