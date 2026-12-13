// Converts the licensed web soldier (soldier.glb, made by infantry-from-fbx.mjs) to USDZ for the iOS battle scene,
// with the same rifle the web puts in his hands (soldierModel.ts). 1 unit tall, facing +X, feet at the origin.
// Mac only (usdcat/usdzip). The output is licensed art: save it in the private assets repo, never in this one.
//   node scripts/soldier-to-usdz.mjs .licensed-assets/ios/soldier.usdz
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = resolve(process.argv[2] ?? join(root, "apps/ios/IronTide/Resources/Licensed/soldier.usdz"));
const b = readFileSync(join(root, "apps/web/public/models/infantry/soldier.glb")), n = b.readUInt32LE(12);
const json = JSON.parse(b.subarray(20, 20 + n)), bin = b.subarray(20 + n + 8);
const view = (i) => { const v = json.bufferViews[i]; return bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength); };
const SIZES = { SCALAR: 1, VEC2: 2, VEC3: 3 }, TYPES = { 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const accessor = (i) => {
  const a = json.accessors[i], Type = TYPES[a.componentType], size = SIZES[a.type], data = view(a.bufferView);
  const stride = json.bufferViews[a.bufferView].byteStride ?? size * Type.BYTES_PER_ELEMENT;
  return Array.from({ length: a.count }, (_, k) => {
    const at = data.byteOffset + (a.byteOffset ?? 0) + k * stride;
    return Array.from(new Type(data.buffer.slice(at, at + size * Type.BYTES_PER_ELEMENT)));
  });
};

const node = json.nodes.find((x) => x.mesh !== undefined), prim = json.meshes[node.mesh].primitives[0];
const body = {
  pos: accessor(prim.attributes.POSITION), nor: accessor(prim.attributes.NORMAL),
  uv: accessor(prim.attributes.TEXCOORD_0).map(([u, v]) => [u, 1 - v]),
  mat: "skin",
};
body.idx = prim.indices === undefined ? body.pos.map((_, k) => k) : accessor(prim.indices).map((x) => x[0]);

// ---- rifle: built along +Z in the web's units (soldier 2.6 tall), then laid along trigger hand -> support hand
const sub = (a, c) => a.map((v, k) => v - c[k]), add = (a, c) => a.map((v, k) => v + c[k]), mul = (a, s) => a.map((v) => v * s);
const dot = (a, c) => a.reduce((s, v, k) => s + v * c[k], 0), unit = (a) => mul(a, 1 / (Math.hypot(...a) || 1));
const cross = ([ax, ay, az], [cx, cy, cz]) => [ay * cz - az * cy, az * cx - ax * cz, ax * cy - ay * cx];
const { rHand, lHand } = node.extras, z = unit(sub(lHand, rHand)), x = unit(cross([0, 1, 0], z)), y = cross(z, x);
const place = (v) => [0, 1, 2].map((k) => x[k] * v[0] + y[k] * v[1] + z[k] * v[2]);
const k = 1 / 2.6;
const part = (mat, faces) => {
  const p = { pos: [], nor: [], uv: [], idx: [], mat };
  for (const { corners, normal } of faces) {
    const base = p.pos.length;
    for (const c of corners) { p.pos.push(add(rHand, place(mul(c, k)))); p.nor.push(place(normal)); p.uv.push([0, 0]); }
    for (let i = 1; i < corners.length - 1; i++) p.idx.push(base, base + i, base + i + 1);
  }
  return p;
};
const box = (w, h, d, at, mat) => part(mat, [0, 1, 2].flatMap((axis) => [-1, 1].map((side) => {
  const half = [w / 2, h / 2, d / 2], u = (axis + 1) % 3, v = (axis + 2) % 3;
  const corner = (su, sv) => { const c = [0, 0, 0]; c[axis] = side * half[axis]; c[u] = su * half[u]; c[v] = sv * half[v]; return add(c, at); };
  const normal = [0, 0, 0]; normal[axis] = side;
  const corners = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
  return { corners: side > 0 ? corners : corners.reverse(), normal };
})));
const barrel = (r, len, at, mat) => part(mat, Array.from({ length: 6 }, (_, i) => {
  const a = (i / 6) * Math.PI * 2, c = ((i + 1) / 6) * Math.PI * 2, p = (t, end) => add([Math.cos(t) * r, Math.sin(t) * r, (end * len) / 2], at);
  return { corners: [p(a, -1), p(c, -1), p(c, 1), p(a, 1)], normal: [Math.cos((a + c) / 2), Math.sin((a + c) / 2), 0] };
}));
const meshes = [
  body,
  box(0.07, 0.12, 0.5, [0, -0.03, -0.18], "wood"), box(0.05, 0.06, 0.62, [0, 0, 0.38], "wood"),
  box(0.055, 0.07, 0.16, [0, 0.03, 0.12], "steel"), barrel(0.016, 0.5, [0, 0.02, 0.88], "steel"),
];
if (dot(x, x) < 0.5) throw new Error("hands are vertical: cannot lay the rifle");

// ---- USD
const tmp = mkdtempSync(join(tmpdir(), "soldier-"));
const material = json.materials[prim.material ?? 0];
const texture = (ref, file) => { if (!ref) return null; writeFileSync(join(tmp, file), view(json.images[json.textures[ref.index].source].bufferView)); return file; };
const color = texture(material.pbrMetallicRoughness.baseColorTexture, "color.jpg"), normal = texture(material.normalTexture, "normal.jpg");
const f = (v) => +v.toFixed(5), tuples = (list) => `[${list.map((p) => `(${p.map(f).join(", ")})`).join(", ")}]`;
const linear = (hex) => [16, 8, 0].map((s) => f((((hex >> s) & 255) / 255) ** 2.2)).join(", ");
const sampler = (id, file, space, extra = "") => `
        def Shader "${id}"
        {
            uniform token info:id = "UsdUVTexture"
            asset inputs:file = @${file}@
            token inputs:sourceColorSpace = "${space}"
            float2 inputs:st.connect = </Soldier/Materials/skin/st.outputs:result>${extra}
            float3 outputs:rgb
        }`;
const def = (id, inputs, shaders = "") => `
    def Material "${id}"
    {
        token outputs:surface.connect = </Soldier/Materials/${id}/surface.outputs:surface>
        def Shader "surface"
        {
            uniform token info:id = "UsdPreviewSurface"
            ${inputs.join("\n            ")}
            token outputs:surface
        }${shaders}
    }`;
const skin = def("skin", [
  color ? "color3f inputs:diffuseColor.connect = </Soldier/Materials/skin/color.outputs:rgb>" : `color3f inputs:diffuseColor = (${linear(0x6b6a48)})`,
  `float inputs:roughness = ${material.pbrMetallicRoughness.roughnessFactor ?? 1}`, "float inputs:metallic = 0",
  ...(normal ? ["normal3f inputs:normal.connect = </Soldier/Materials/skin/normal.outputs:rgb>"] : []),
], `
        def Shader "st"
        {
            uniform token info:id = "UsdPrimvarReader_float2"
            string inputs:varname = "st"
            float2 outputs:result
        }${color ? sampler("color", color, "sRGB") : ""}${normal ? sampler("normal", normal, "raw", "\n            float4 inputs:scale = (2, 2, 2, 1)\n            float4 inputs:bias = (-1, -1, -1, 0)") : ""}`);
const plain = (id, hex, rough, metal) => def(id, [`color3f inputs:diffuseColor = (${linear(hex)})`, `float inputs:roughness = ${rough}`, `float inputs:metallic = ${metal}`]);

writeFileSync(join(tmp, "soldier.usda"), `#usda 1.0
(
    defaultPrim = "Soldier"
    metersPerUnit = 1
    upAxis = "Y"
)

def Xform "Soldier" (kind = "component")
{${meshes.map((m, i) => `
    def Mesh "mesh${i}" (prepend apiSchemas = ["MaterialBindingAPI"])
    {
        uniform token subdivisionScheme = "none"
        int[] faceVertexCounts = [${Array(m.idx.length / 3).fill(3).join(", ")}]
        int[] faceVertexIndices = [${m.idx.join(", ")}]
        point3f[] points = ${tuples(m.pos)}
        normal3f[] normals = ${tuples(m.nor)} (interpolation = "vertex")
        texCoord2f[] primvars:st = ${tuples(m.uv)} (interpolation = "vertex")
        rel material:binding = </Soldier/Materials/${m.mat}>
    }`).join("")}
    def Scope "Materials"
    {${skin}${plain("wood", 0x5a3c22, 0.6, 0.05)}${plain("steel", 0x26292c, 0.4, 0.7)}
    }
}
`);
execFileSync("usdcat", ["soldier.usda", "-o", "soldier.usdc"], { cwd: tmp, stdio: "inherit" });
mkdirSync(dirname(out), { recursive: true });
rmSync(out, { force: true });
execFileSync("usdzip", ["--arkitAsset", "soldier.usdc", out], { cwd: tmp, stdio: ["ignore", "ignore", "inherit"] });
rmSync(tmp, { recursive: true, force: true });
console.log(`soldier: ${meshes.reduce((s, m) => s + m.idx.length / 3, 0)} triangles -> ${out}`);
