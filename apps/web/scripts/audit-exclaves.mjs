// Audit: list polygons of each region that lie far from its main body (stray exclaves and islands).
// Game regions are my own groupings of real countries / admin-1 units.
// Usage: node scripts/build-map.mjs [dir-with-ne-geojson]
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { geoPath, geoGraticule, geoCentroid } from "d3-geo";
import { makeProjection, projectionConfig } from "../src/data/proj.mjs";
import { topology } from "topojson-server";
import { merge, feature } from "topojson-client";
import { presimplify, simplify, sphericalTriangleArea } from "topojson-simplify";
import polylabel from "polylabel";

const dir = process.argv[2] ?? "/tmp/ne";
const B = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson";
fs.mkdirSync(dir, { recursive: true });
const need = (n) => {
  const f = path.join(dir, n + ".geojson");
  if (!fs.existsSync(f)) execSync(`curl -sSL -o ${f} ${B}/${n}.geojson`);
  return JSON.parse(fs.readFileSync(f, "utf8"));
};
const a0 = need("ne_50m_admin_0_countries").features;
const a1 = need("ne_50m_admin_1_states_provinces").features;
const lakes = need("ne_50m_lakes").features;
const rivers = need("ne_50m_rivers_lake_centerlines").features;

const W = projectionConfig.w, H = projectionConfig.h;
const proj = makeProjection();
const frame = geoGraticule().extent([[-180, -57], [180, 82]]).outline();
const gp = geoPath(proj).digits(1);

// --- membership -------------------------------------------------------------------------------------------
const A0 = {
  maple_reach: ["Canada"], sierra_madre: ["Mexico"],
  isthmus: ["Panama", "Costa Rica", "Nicaragua", "Honduras", "El Salvador", "Guatemala", "Belize"],
  sugar_isles: ["Cuba", "Jamaica", "Haiti", "Dominican Rep.", "Puerto Rico", "Bahamas", "Trinidad and Tobago"],
  verdant_basin: ["Brazil", "Venezuela", "Guyana", "Suriname", "Colombia"],
  condor_range: ["Ecuador", "Peru", "Bolivia"],
  southern_cone: ["Argentina", "Chile", "Uruguay", "Paraguay", "Falkland Is."],
  luzon: ["Philippines"], brit_isles: ["United Kingdom", "Ireland"], nile_delta: ["Egypt"],
  rift_highlands: ["Sudan", "S. Sudan", "Ethiopia", "Eritrea", "Somalia", "Somaliland", "Kenya", "Uganda", "Tanzania", "Djibouti", "Rwanda", "Burundi"],
  cape_colony: ["South Africa", "Namibia", "Botswana", "Zimbabwe", "Mozambique", "Lesotho", "eSwatini", "Zambia", "Malawi"],
  guinea_coast: ["Senegal", "Gambia", "Guinea", "Guinea-Bissau", "Sierra Leone", "Liberia", "Côte d'Ivoire", "Ghana", "Togo", "Benin", "Nigeria", "Burkina Faso"],
  congo_basin: ["Dem. Rep. Congo", "Congo", "Gabon", "Cameroon", "Central African Rep.", "Eq. Guinea", "Angola"],
  sahara: ["Libya", "Niger", "Chad", "Mali", "Mauritania"], atlas_coast: ["Morocco", "Algeria", "Tunisia", "W. Sahara"],
  tamarind: ["Madagascar", "Mauritius", "Comoros"],
  raj: ["India", "Pakistan", "Bangladesh", "Nepal", "Sri Lanka", "Bhutan"], irrawaddy: ["Myanmar"],
  southern_continent: ["Australia"], long_white: ["New Zealand"],
  rhineland: ["Germany", "Netherlands", "Belgium", "Luxembourg", "Denmark"],
  gaulmark: ["France", "Switzerland"], vistula: ["Poland", "Czechia", "Slovakia"],
  danube: ["Austria", "Hungary", "Romania", "Bulgaria", "Serbia", "Croatia", "Bosnia and Herz.", "Slovenia", "Montenegro", "Kosovo"],
  boot: ["Italy", "Greece", "Albania", "North Macedonia", "Malta", "Cyprus"],
  northlands: ["Norway", "Sweden", "Finland", "Iceland"], iberian_mesa: ["Spain", "Portugal"],
  baltic_coast: ["Estonia", "Latvia", "Lithuania", "Belarus"], black_earth: ["Ukraine", "Moldova"],
  caucasian_spine: ["Georgia", "Armenia", "Azerbaijan"],
  anatolian_plateau: ["Turkey"], levant: ["Syria", "Lebanon", "Israel", "Palestine", "Jordan", "Iraq"],
  arabian_sands: ["Saudi Arabia", "Yemen", "Oman", "United Arab Emirates", "Qatar", "Kuwait", "Bahrain"],
  iranian_plateau: ["Iran", "Afghanistan"],
  steppe_khanate: ["Kazakhstan", "Uzbekistan", "Turkmenistan", "Kyrgyzstan", "Tajikistan"],
  gobi_khanate: ["Mongolia"], hermit_peninsula: ["North Korea", "South Korea"], rising_isles: ["Japan"],
  formosa: ["Taiwan"], marianas: ["N. Mariana Is.", "Guam"],
  siamese_plain: ["Thailand", "Laos", "Cambodia"], mekong_delta: ["Vietnam"],
  highland_isle: ["Papua New Guinea"], solomons: ["Solomon Is.", "Vanuatu", "Fiji", "New Caledonia"],
  borneo: ["Brunei"], straits: ["Singapore"], spice_archipelago: ["Timor-Leste"],
};
// polygons of a country far from the mainland that should not count (overseas territories)
const BBOX = {
  gaulmark: [-8, 41, 10, 52], rhineland: [-1, 47, 16, 58], iberian_mesa: [-11, 35, 4, 44], brit_isles: [-12, 49, 3, 61],
  verdant_basin: [-80, -35, -34, 14], southern_cone: [-80, -57, -50, -17], boot: [6, 34, 30, 48], northlands: [-25, 54, 33, 72],
  isthmus: [-93, 7, -77, 19], sugar_isles: [-86, 9, -59, 28], cape_colony: [10, -35, 41, -8], tamarind: [43, -26, 58, -11],
  rift_highlands: [20, -12, 52, 24], congo_basin: [8, -19, 32, 8],
};
const CN_COAST = new Set(["Guangdong", "Fujian", "Zhejiang", "Jiangsu", "Shandong", "Shanghai", "Hainan", "Guangxi", "Hebei", "Tianjin", "Beijing"]);
const CN_MANCHU = new Set(["Heilongjiang", "Jilin", "Liaoning", "Inner Mongol"]);
const RU_CAUC = new Set(["Adygey", "Karachay-Cherkess", "Ingush", "Kabardin-Balkar", "North Ossetia", "Stavropol'", "Chechnya", "Dagestan", "Krasnodar"]);
const RU_BLACK = new Set(["Rostov", "Voronezh", "Belgorod", "Kursk", "Crimea", "Sevastopol", "Bryansk"]);
const US_PAC = new Set(["California", "Oregon", "Washington"]);

const members = []; // {region, geometry}
const used = new Set();
const polysOf = (g) => (g.type === "Polygon" ? [g.coordinates] : g.coordinates);
const push = (region, coordsList) => { if (coordsList.length) members.push({ region, geometry: { type: "MultiPolygon", coordinates: coordsList } }); };
const inBox = (poly, b) => { const c = geoCentroid({ type: "Polygon", coordinates: poly }); return c[0] >= b[0] && c[0] <= b[2] && c[1] >= b[1] && c[1] <= b[3]; };

const byName = new Map(a0.map((f) => [f.properties.NAME, f]));
for (const [region, names] of Object.entries(A0)) {
  for (const n of names) {
    const f = byName.get(n); if (!f) { console.warn("missing country", n); continue; }
    used.add(n);
    let polys = polysOf(f.geometry);
    if (BBOX[region]) polys = polys.filter((p) => inBox(p, BBOX[region]));
    push(region, polys);
  }
}
// Malaysia: peninsula vs Borneo polygons
for (const p of polysOf(byName.get("Malaysia").geometry)) {
  const c = geoCentroid({ type: "Polygon", coordinates: p });
  push(c[0] > 108 ? "borneo" : "straits", [p]);
}
used.add("Malaysia");
// admin-1 splits
const idxA1 = (country) => a1.filter((f) => f.properties.admin === country);
for (const f of idxA1("United States of America")) {
  const n = f.properties.name;
  const region = n === "Alaska" ? "northern_cape" : n === "Hawaii" ? "sunward_isles" : US_PAC.has(n) ? "pacific_slope" : f.properties.longitude > -91 ? "atl_seaboard" : "great_basin";
  push(region, polysOf(f.geometry));
}
used.add("United States of America");
for (const f of idxA1("China")) {
  const n = f.properties.name;
  push(CN_COAST.has(n) ? "treaty_coast" : CN_MANCHU.has(n) ? "manchu_steppe" : "inland_dynasty", polysOf(f.geometry));
}
used.add("China");
for (const f of idxA1("Indonesia")) {
  const n = f.properties.name;
  const region = n.startsWith("Kalimantan") ? "borneo" : n.startsWith("Papua") ? "highland_isle" : "spice_archipelago";
  push(region, polysOf(f.geometry));
}
used.add("Indonesia");
for (const f of idxA1("Russia")) {
  const n = f.properties.name, lon = f.properties.longitude, lat = f.properties.latitude;
  let r;
  if (RU_CAUC.has(n)) r = "caucasian_spine";
  else if (RU_BLACK.has(n)) r = "black_earth";
  else if (lon > 128) r = "kamchatka";
  else if (lon > 84) r = "siberian_waste";
  else if (lon > 56) r = "ural_belt";
  else if (lon > 43 && lat < 62) r = "volga";
  else r = "muscovy";
  push(r, polysOf(f.geometry));
}
used.add("Russia");

import { geoArea, geoDistance } from "d3-geo";
import { neighbors } from "topojson-client";
const polys = []; // one entry per polygon
for (const m of members) for (const poly of m.geometry.coordinates) polys.push({ region: m.region, geometry: { type: "Polygon", coordinates: poly } });
const topo = topology({ m: { type: "GeometryCollection", geometries: polys.map((p) => p.geometry) } }, 1e6);
const nb = neighbors(topo.objects.m.geometries);
polys.forEach((p, i) => { p.i = i; p.a = geoArea({ type: "Feature", geometry: p.geometry }) * 6371 * 6371; p.c = geoCentroid({ type: "Feature", geometry: p.geometry }); });
const comp = new Array(polys.length).fill(-1); let nc = 0;
polys.forEach((p) => { if (comp[p.i] >= 0) return; const st = [p.i]; comp[p.i] = nc; while (st.length) { const k = st.pop(); for (const j of nb[k]) if (comp[j] < 0 && polys[j].region === polys[k].region) { comp[j] = nc; st.push(j); } } nc++; });
const byReg = {};
polys.forEach((p) => { ((byReg[p.region] ??= {})[comp[p.i]] ??= []).push(p); });
for (const [r, cs] of Object.entries(byReg)) {
  const list = Object.values(cs).map((ps) => ({ a: ps.reduce((s, p) => s + p.a, 0), ps }));
  list.sort((x, y) => y.a - x.a);
  for (const c of list.slice(1)) {
    if (c.a < 100) continue;
    const mainC = list[0].ps.reduce((b, p) => (p.a > b.a ? p : b)).c;
    const touching = new Set(); c.ps.forEach((p) => nb[p.i].forEach((j) => touching.add(polys[j].region)));
    const cen = c.ps.reduce((b, p) => (p.a > b.a ? p : b)).c;
    console.log(r.padEnd(18), `[${cen.map((v) => v.toFixed(0)).join(",")}]`.padEnd(12), String(Math.round(c.a)).padStart(8) + " km2", "borders:", [...touching].join(",") || "(island)", Math.round(geoDistance(cen, mainC) * 6371) + "km from main");
  }
}
