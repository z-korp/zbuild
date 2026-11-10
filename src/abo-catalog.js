import data from "./data/abo-catalog.json" with { type: "json" };

export const ABO_REVISION = data.revision;
export const ABO_SOURCE = "https://huggingface.co/datasets/codepawl/abo-glb";
export const ABO_BASE = `${ABO_SOURCE}/resolve/${ABO_REVISION}`;
export const featuredAssets = data.featured;
const bundled = new Set(featuredAssets);
const searchAliases = {
  sofas: "canapé sofa salon",
  chairs: "chaise fauteuil tabouret banc pouf",
  tables: "table bureau",
  beds: "lit chambre",
  storage: "rangement étagère armoire commode meuble",
  lighting: "lampe luminaire suspension éclairage",
  rugs: "tapis",
  decor: "décoration miroir tableau vase coussin pot",
};
const categoryGroups = {
  sofa: ["sofas", "Canapés", "sofa"],
  chair: ["chairs", "Chaises & fauteuils", "sofa"],
  "stool seating": ["chairs", "Chaises & fauteuils", "sofa"],
  ottoman: ["chairs", "Chaises & fauteuils", "sofa"],
  bench: ["chairs", "Chaises & fauteuils", "sofa"],
  "bean bag chair": ["chairs", "Chaises & fauteuils", "sofa"],
  table: ["tables", "Tables & bureaux", "table"],
  desk: ["tables", "Tables & bureaux", "table"],
  bed: ["beds", "Lits", "bed"],
  "bed frame": ["beds", "Lits", "bed"],
  headboard: ["beds", "Lits", "bed"],
  mattress: ["beds", "Lits", "bed"],
  cabinet: ["storage", "Rangements", "kitchen"],
  shelf: ["storage", "Rangements", "kitchen"],
  dresser: ["storage", "Rangements", "kitchen"],
  lamp: ["lighting", "Luminaires", "cube"],
  "light fixture": ["lighting", "Luminaires", "cube"],
  rug: ["rugs", "Tapis", "plan"],
  "wall art": ["decor", "Décoration", "cube"],
  "home mirror": ["decor", "Décoration", "cube"],
  planter: ["decor", "Décoration", "plant"],
  vase: ["decor", "Décoration", "plant"],
  pillow: ["decor", "Décoration", "cube"],
};
export const aboCatalog = Object.fromEntries(
  data.entries.map(([id, title, category, w, h, d, bytes]) => {
    const [group, groupName, glyph] = categoryGroups[category] || [
      "other",
      "Autres objets",
      "cube",
    ];
    return [
      `abo_${id}`,
      {
        name: title.replace(/^Amazon Brand\s*[–-]\s*/i, ""),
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
  if (!assetById.has(id)) throw new Error("Objet ABO inconnu.");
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
