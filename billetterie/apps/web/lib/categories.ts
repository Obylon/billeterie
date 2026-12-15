export const CATEGORIES = {
  CONCERT: { label: "Concert", plural: "Concerts", gel: "#ee7a96" },
  THEATRE: { label: "Théâtre", plural: "Théâtre", gel: "#e9785a" },
  FESTIVAL: { label: "Festival", plural: "Festivals", gel: "#eab54e" },
  HUMOUR: { label: "Humour", plural: "Humour", gel: "#94c57f" },
  OPERA: { label: "Opéra", plural: "Opéra", gel: "#9b98f2" },
  DANSE: { label: "Danse", plural: "Danse", gel: "#62bfcb" },
} as const;

export type Category = keyof typeof CATEGORIES;

export const isCategory = (value: unknown): value is Category =>
  typeof value === "string" && Object.hasOwn(CATEGORIES, value);

/** Éclaire le fond de la page avec la couleur d'une catégorie. */
export function lightStage(category: Category) {
  document.documentElement.style.setProperty("--cyclo", CATEGORIES[category].gel);
}
