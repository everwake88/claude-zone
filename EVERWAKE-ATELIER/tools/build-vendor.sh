#!/usr/bin/env sh
# Rebuilds web/vendor from npm. Only needed to upgrade a library.
set -eu
OUT="$(cd "$(dirname "$0")/.." && pwd)/web/vendor"
TMP="$(mktemp -d)"; cd "$TMP"
printf '{"name":"vendor","private":true,"type":"module"}' > package.json
npm i three@0.188.0 delaunator@5.1.0 @kninnug/constrainautor@4.1.0 esbuild@0.28.2
cat > three-entry.js <<'JS'
export * from 'three';
export { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
export { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
export { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';
export { USDZExporter } from 'three/examples/jsm/exporters/USDZExporter.js';
JS
cat > geo-entry.js <<'JS'
export { default as Delaunator } from 'delaunator';
export { default as Constrainautor } from '@kninnug/constrainautor';
JS
npx esbuild three-entry.js --bundle --format=esm --minify --legal-comments=inline --outfile="$OUT/three.js"
npx esbuild geo-entry.js --bundle --format=esm --minify --legal-comments=inline --outfile="$OUT/geometry.js"
