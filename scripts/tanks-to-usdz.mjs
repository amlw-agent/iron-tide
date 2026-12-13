// Converts the web battle tanks (GLB, WebP textures) to USDZ for the iOS RealityKit battle scene.
// Mac only: uses `sips` to re-encode WebP (RealityKit cannot read it) and macOS's `usdcat`/`usdzip`.
//   node scripts/tanks-to-usdz.mjs
// The output is committed under apps/ios/IronTide/Resources/Tanks; rerun when a web tank changes.
// Orientation and size are baked in, matching apps/web/src/combat3d/tankModels.ts:
// barrel along +X, 6.9 units long, origin at ground centre.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "apps/web/public/models/tanks");
const out = join(root, "apps/ios/IronTide/Resources/Tanks");
const LENGTH = 6.9;
mkdirSync(out, { recursive: true });

const SIZES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const TYPES = { 5121: [Uint8Array, 255], 5123: [Uint16Array, 65535], 5125: [Uint32Array, 1], 5126: [Float32Array, 1] };

function readGlb(path) {
  const b = readFileSync(path), n = b.readUInt32LE(12);
  return { json: JSON.parse(b.subarray(20, 20 + n)), bin: b.subarray(20 + n + 8) };
}
const view = ({ json, bin }, i) => { const v = json.bufferViews[i]; return bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength); };
function accessor(glb, i) {
  const a = glb.json.accessors[i], [Type, max] = TYPES[a.componentType], n = SIZES[a.type];
  const data = view(glb, a.bufferView), stride = glb.json.bufferViews[a.bufferView].byteStride ?? n * Type.BYTES_PER_ELEMENT;
  return Array.from({ length: a.count }, (_, k) => {
    const at = data.byteOffset + (a.byteOffset ?? 0) + k * stride;
    const el = new Type(data.buffer.slice(at, at + n * Type.BYTES_PER_ELEMENT));
    return Array.from(el, (x) => (a.normalized ? x / max : x));
  });
}

// column-major 4x4, as in glTF
const mul = (a, b) => Array.from({ length: 16 }, (_, i) => [0, 1, 2, 3].reduce((s, k) => s + a[k * 4 + (i % 4)] * b[Math.floor(i / 4) * 4 + k], 0));
function local(node) {
  if (node.matrix) return node.matrix;
  const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1], [sx, sy, sz] = node.scale ?? [1, 1, 1], t = node.translation ?? [0, 0, 0];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    t[0], t[1], t[2], 1,
  ];
}
const apply = (m, [x, y, z], w) => [0, 1, 2].map((r) => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r] * w);
const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((c) => c / l); };
const f = (n) => +n.toFixed(5);
const tuples = (list) => `[${list.map((p) => `(${p.map(f).join(", ")})`).join(", ")}]`;

for (const file of readdirSync(src).filter((n) => n.endsWith(".glb")).sort()) {
  const name = file.slice(0, -4), glb = readGlb(join(src, file)), { json } = glb;
  const tmp = mkdtempSync(join(tmpdir(), "tank-"));

  const prims = [];
  const walk = (i, parent) => {
    const node = json.nodes[i], m = mul(parent, local(node));
    for (const p of json.meshes[node.mesh]?.primitives ?? []) {
      const pos = accessor(glb, p.attributes.POSITION).map((v) => apply(m, v, 1));
      // uniform scale assumed, so normals follow the same matrix
      const nor = accessor(glb, p.attributes.NORMAL).map((v) => unit(apply(m, v, 0)));
      const uv = accessor(glb, p.attributes.TEXCOORD_0).map(([u, v]) => [u, 1 - v]);
      const idx = p.indices === undefined ? pos.map((_, k) => k) : accessor(glb, p.indices).map((x) => x[0]);
      prims.push({ pos, nor, uv, idx, material: p.material ?? 0 });
    }
    for (const c of node.children ?? []) walk(c, m);
  };
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  for (const i of json.scenes[json.scene ?? 0].nodes) walk(i, identity);

  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of prims) for (const v of p.pos) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], v[k]); max[k] = Math.max(max[k], v[k]); }
  const size = max.map((v, k) => v - min[k]);
  // as modelled: the Sherman's barrel points -X, the others' +Z
  const alongX = size[0] >= size[2];
  const yaw = alongX ? Math.PI : Math.PI / 2;
  const scale = LENGTH / (alongX ? size[0] : size[2]);
  const centre = [(min[0] + max[0]) / 2, min[1], (min[2] + max[2]) / 2];
  const turn = ([x, y, z]) => [x * Math.cos(yaw) + z * Math.sin(yaw), y, -x * Math.sin(yaw) + z * Math.cos(yaw)];
  for (const p of prims) {
    p.pos = p.pos.map((v) => turn(v.map((c, k) => (c - centre[k]) * scale)));
    p.nor = p.nor.map(turn);
  }

  const images = new Map();
  const texture = (ref) => {
    if (!ref) return null;
    const t = json.textures[ref.index], i = t.extensions?.EXT_texture_webp?.source ?? t.source;
    if (!images.has(i)) {
      const webp = join(tmp, `${i}.webp`), jpg = `tex${i}.jpg`;
      writeFileSync(webp, view(glb, json.images[i].bufferView));
      execFileSync("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "85", webp, "--out", join(tmp, jpg)], { stdio: "ignore" });
      images.set(i, jpg);
    }
    return images.get(i);
  };

  const sampler = (mat, id, file, outputs, space, extra = "") => `
        def Shader "${id}"
        {
            uniform token info:id = "UsdUVTexture"
            asset inputs:file = @${file}@
            token inputs:sourceColorSpace = "${space}"
            float2 inputs:st.connect = </Tank/Materials/${mat}/st.outputs:result>
            token inputs:wrapS = "repeat"
            token inputs:wrapT = "repeat"${extra}
            ${outputs}
        }`;
  const materials = json.materials.map((m, i) => {
    const id = `M${i}`, pbr = m.pbrMetallicRoughness ?? {};
    const color = texture(pbr.baseColorTexture), mr = texture(pbr.metallicRoughnessTexture), normal = texture(m.normalTexture);
    const at = (s) => `</Tank/Materials/${id}/${s}>`;
    const inputs = [
      color ? `color3f inputs:diffuseColor.connect = ${at("color.outputs:rgb")}` : `color3f inputs:diffuseColor = (${(pbr.baseColorFactor ?? [1, 1, 1]).slice(0, 3).join(", ")})`,
      mr ? `float inputs:roughness.connect = ${at("mr.outputs:g")}` : `float inputs:roughness = ${pbr.roughnessFactor ?? 1}`,
      mr ? `float inputs:metallic.connect = ${at("mr.outputs:b")}` : `float inputs:metallic = ${pbr.metallicFactor ?? 1}`,
      ...(normal ? [`normal3f inputs:normal.connect = ${at("normal.outputs:rgb")}`] : []),
    ];
    return `
    def Material "${id}"
    {
        token outputs:surface.connect = </Tank/Materials/${id}/surface.outputs:surface>
        def Shader "surface"
        {
            uniform token info:id = "UsdPreviewSurface"
            ${inputs.join("\n            ")}
            token outputs:surface
        }
        def Shader "st"
        {
            uniform token info:id = "UsdPrimvarReader_float2"
            string inputs:varname = "st"
            float2 outputs:result
        }${color ? sampler(id, "color", color, "float3 outputs:rgb", "sRGB") : ""}${mr ? sampler(id, "mr", mr, "float outputs:g\n            float outputs:b", "raw") : ""}${normal ? sampler(id, "normal", normal, "float3 outputs:rgb", "raw", "\n            float4 inputs:scale = (2, 2, 2, 1)\n            float4 inputs:bias = (-1, -1, -1, 0)") : ""}
    }`;
  });

  const meshes = prims.map((p, i) => `
    def Mesh "mesh${i}" (prepend apiSchemas = ["MaterialBindingAPI"])
    {
        uniform token subdivisionScheme = "none"
        int[] faceVertexCounts = [${Array(p.idx.length / 3).fill(3).join(", ")}]
        int[] faceVertexIndices = [${p.idx.join(", ")}]
        point3f[] points = ${tuples(p.pos)}
        normal3f[] normals = ${tuples(p.nor)} (interpolation = "vertex")
        texCoord2f[] primvars:st = ${tuples(p.uv)} (interpolation = "vertex")
        rel material:binding = </Tank/Materials/M${p.material}>
    }`);

  writeFileSync(join(tmp, `${name}.usda`), `#usda 1.0
(
    defaultPrim = "Tank"
    metersPerUnit = 1
    upAxis = "Y"
)

def Xform "Tank" (kind = "component")
{${meshes.join("")}
    def Scope "Materials"
    {${materials.join("")}
    }
}
`);
  execFileSync("usdcat", [`${name}.usda`, "-o", `${name}.usdc`], { cwd: tmp, stdio: "inherit" });
  rmSync(join(out, `${name}.usdz`), { force: true });
  execFileSync("usdzip", ["--arkitAsset", `${name}.usdc`, join(out, `${name}.usdz`)], { cwd: tmp, stdio: ["ignore", "ignore", "inherit"] });
  rmSync(tmp, { recursive: true, force: true });
  console.log(`${name}: ${prims.reduce((s, p) => s + p.idx.length / 3, 0)} triangles, ${images.size} textures`);
}
