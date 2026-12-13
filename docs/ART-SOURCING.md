# Sourcing better 3D battle art

Goal: replace the procedural soldiers and vehicles with real authored models that read as WWII, run on iPhone, and load in both the web (three.js) and iOS (SceneKit/Metal) renderers. glTF/GLB is the shared format: three.js loads it natively, and iOS can load it through the same converted assets (USDZ via Reality Converter or glTFKit). Prices are from listings seen on 2026-12-13 and change often; read each licence before buying.

| Source | What | Rough price | Notes |
|---|---|---|---|
| [MetaWorldOS WWII Tank Pack (itch.io)](https://metaworldos.itch.io/wwii-tank-pack-glb-models) | Panther, Sherman, IS-2, Panzer IV in GLB | listed CC0 | Real tank designs; check poly counts, the game stays original in naming |
| [Steelfront Tanks and Armour Pack (itch.io)](https://itch.io/game-assets/tag-3d/tag-tanks) | 11 low-poly tanks and armour, FBX + glTF | itch.io price | Commercial use OK; not WWII-only |
| [ArtStation WW2 soldier](https://ericagrenci.artstation.com/store/VOdK/ww2-world-war-2-soldier-game-ready-3d-lowpoly-character-model) | Game-ready low-poly WW2 soldier | about $10, extended commercial | Confirm rig and animations before buying |
| [RenderHub WW2 soldiers](https://www.renderhub.com/rigged-3d-models/military/soldiers) | Rigged, animated soldiers, extended licence | about $6 to $15 each | Need one per nation: US, British, Russian, German, Japanese |
| [CGTrader WW2 rigged models](https://www.cgtrader.com/rigged-3d-models/ww2) | Rigged WW2 infantry | $17 to $42 each | Reviews say some "rigged" listings are not; ask the seller |
| [Superhive German Soldier](https://superhivemarket.com/products/german-soldier) | Rigged, animated, low poly | about $25 | Royalty-free licence |
| [Synty POLYGON Military Pack](https://syntystore.com/products/polygon-military-pack) | Modern military, desert | $299.99 | Not WWII, licence unclear for web. Not recommended |

## Recommendation
1. Infantry: buy one rigged, animated low-poly soldier per nation (five models, roughly $50 to $120 total), extended commercial licence. Soldiers are what the camera sees most.
2. Vehicles: start with the free CC0 WWII tank pack, then buy a per-nation fill-in for artillery, AA guns and planes (about $100 to $200). Planes and ships are the largest remaining gap.
3. Rule out anything tied to other war-game brands, and confirm the licence allows redistribution inside a shipped web and iOS app.
4. Budget: about $150 to $350 for a solid first pass. John makes any purchase himself.

## Free upgrades already in the code (CC0)
Poly Haven's tree models are millions of triangles, so trees stay procedural (now multi-tier pines, clustered oaks, frond palms). Rocks use the scanned Poly Haven rock set decimated to about 400 triangles each (`apps/web/public/models/rocks.glb`).
