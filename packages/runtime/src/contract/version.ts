/**
 * The version of the atlas contract this runtime reads. A sheet that says a newer one (`meta.data.contract`) is read with a warning.
 * 2 added `meta.lockHash`, `meta.filter`, `meta.displayScale` and `meta.padding`, all optional.
 * 3 added `meta.maps`, the normal and emissive maps of a sheet that opted in; the exporter stamps `meta.data.contract: 3` on those sheets only, so every other atlas is as it was.
 */
export const CONTRACT = 3;
