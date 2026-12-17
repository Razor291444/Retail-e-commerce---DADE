/** Mêmes catégories et pictogrammes que le site web. */
export const CATEGORIES: Record<string, { icon: string; label: string }> = {
  beverages: { icon: "🧃", label: "Boissons" },
  "fruits-and-vegetables": { icon: "🥕", label: "Fruits et légumes" },
  "milk-and-dairy-products": { icon: "🧀", label: "Produits laitiers" },
  "cereals-and-potatoes": { icon: "🥖", label: "Céréales et pain" },
  "composite-foods": { icon: "🍲", label: "Plats préparés" },
  "fat-and-sauces": { icon: "🫒", label: "Huiles et sauces" },
  "fish-meat-eggs": { icon: "🥚", label: "Viande, poisson, œufs" },
  "sugary-snacks": { icon: "🍫", label: "Produits sucrés" },
  "salty-snacks": { icon: "🥨", label: "Produits salés" },
};

export const categoryLabel = (id?: string | null) => (id ? CATEGORIES[id]?.label ?? id : "Autres");
export const categoryIcon = (id?: string | null) => (id && CATEGORIES[id]?.icon) || "🛒";
