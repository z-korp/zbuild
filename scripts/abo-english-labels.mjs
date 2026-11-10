// Keep source titles intact; use factual English labels for other marketplaces.
export function englishCatalogLabels(records) {
  const englishMarkets = new Set([
    "amazon.com", "amazon.co.uk", "amazon.in", "amazon.com.au",
    "amazon.ca", "amazon.sg", "amazon.ae", "fresh.amazon.com",
    "primenow.amazon.co.uk",
  ]);
  const categories = {
    "home furniture and decor": "home accessory",
    home: "home accessory",
    "stool seating": "stool",
    "flat screen display mount": "screen mount",
    "home mirror": "mirror",
    "sound and recording equipment": "audio equipment",
  };
  return Object.fromEntries(records
    .filter((row) => !englishMarkets.has(row.domain))
    .map((row) => {
      const brand = row.brand === "Amazonベーシック(AmazonBasics)"
        ? "AmazonBasics" : row.brand || "ABO";
      const category = categories[row.product_type] || row.product_type || "object";
      return [row.id, `${brand} ${category} · ${row.id}`];
    }));
}
