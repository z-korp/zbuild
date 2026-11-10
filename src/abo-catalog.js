import data from "./data/abo-catalog.json" with { type: "json" };
import englishLabels from "./data/abo-labels.en.json" with { type: "json" };

export const ABO_REVISION = data.revision;
export const ABO_SOURCE = "https://huggingface.co/datasets/codepawl/abo-glb";
export const ABO_BASE = `${ABO_SOURCE}/resolve/${ABO_REVISION}`;
export const featuredAssets = data.featured;
const bundled = new Set(featuredAssets);
const searchAliases = {
  sofas: "sofa couch living room",
  chairs: "chair armchair stool bench pouffe",
  tables: "table desk",
  beds: "bed bedroom",
  storage: "storage shelf wardrobe dresser cabinet",
  lighting: "lamp light pendant lighting",
  rugs: "rug carpet",
  decor: "decor mirror wall art vase cushion planter",
};
const categoryGroups = {
  sofa: ["sofas", "Sofas", "sofa"],
  chair: ["chairs", "Chairs & armchairs", "sofa"],
  "stool seating": ["chairs", "Chairs & armchairs", "sofa"],
  ottoman: ["chairs", "Chairs & armchairs", "sofa"],
  bench: ["chairs", "Chairs & armchairs", "sofa"],
  "bean bag chair": ["chairs", "Chairs & armchairs", "sofa"],
  table: ["tables", "Tables & desks", "table"],
  desk: ["tables", "Tables & desks", "table"],
  bed: ["beds", "Beds", "bed"],
  "bed frame": ["beds", "Beds", "bed"],
  headboard: ["beds", "Beds", "bed"],
  mattress: ["beds", "Beds", "bed"],
  cabinet: ["storage", "Storage", "kitchen"],
  shelf: ["storage", "Storage", "kitchen"],
  dresser: ["storage", "Storage", "kitchen"],
  lamp: ["lighting", "Lighting", "cube"],
  "light fixture": ["lighting", "Lighting", "cube"],
  rug: ["rugs", "Rugs", "plan"],
  "wall art": ["decor", "Decor", "cube"],
  "home mirror": ["decor", "Decor", "cube"],
  planter: ["decor", "Decor", "plant"],
  vase: ["decor", "Decor", "plant"],
  pillow: ["decor", "Decor", "cube"],
};
export const aboCatalog = Object.fromEntries(
  data.entries.map(([id, title, category, w, h, d, bytes]) => {
    const [group, groupName, glyph] = categoryGroups[category] || [
      "other",
      "Other objects",
      "cube",
    ];
    return [
      `abo_${id}`,
      {
        name: englishLabels[id] || title.replace(/^Amazon Brand\s*[–-]\s*/i, ""),
        title,
        assetId: id,
        category,
        group,
        groupName,
        glyph,
        w,
        h,
        d,
        color: "#b4b5a2",
        bytes,
        bundled: bundled.has(id),
        elevation:
          category === "wall art" || category === "home mirror"
            ? 1.3
            : category === "light fixture"
              ? 2
              : 0,
      },
    ];
  }),
);
export const assetById = new Map(
  Object.values(aboCatalog).map((item) => [item.assetId, item]),
);
export function assetURL(id) {
  if (!assetById.has(id)) throw new Error("Unknown ABO object.");
  return bundled.has(id)
    ? `/abo/models/${id}.glb`
    : `${ABO_BASE}/lods/${id}/${id}_lod1.glb`;
}
export function thumbnailURL(id) {
  if (!assetById.has(id)) return "";
  return bundled.has(id)
    ? `/abo/thumbs/${id}.webp`
    : `${ABO_BASE}/thumbs/${id}.webp`;
}
export function searchAssets(query = "", group = "all") {
  const normalize = (value) =>
    value
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .toLowerCase();
  const words = normalize(query).trim().split(/\s+/).filter(Boolean);
  return Object.entries(aboCatalog)
    .filter(([, item]) => {
      if (
        group === "featured"
          ? !item.bundled
          : group !== "all" && item.group !== group
      )
        return false;
      const haystack = normalize(
        `${item.name} ${item.assetId} ${item.category} ${item.groupName} ${searchAliases[item.group] || ""}`,
      );
      return words.every((word) => haystack.includes(word));
    })
    .sort(
      (a, b) =>
        Number(b[1].bundled) - Number(a[1].bundled) ||
        a[1].name.localeCompare(b[1].name),
    );
}
