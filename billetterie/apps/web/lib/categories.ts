export const CATEGORIES = {
  CONCERT: { label: "Concert", plural: "Concerts", gel: "#ff8da8" },
  THEATRE: { label: "Théâtre", plural: "Théâtre", gel: "#f5795c" },
  FESTIVAL: { label: "Festival", plural: "Festivals", gel: "#ffc83d" },
  HUMOUR: { label: "Humour", plural: "Humour", gel: "#97d46c" },
  OPERA: { label: "Opéra", plural: "Opéra", gel: "#a3a9ff" },
  DANSE: { label: "Danse", plural: "Danse", gel: "#6fd0dc" },
} as const;

export type Category = keyof typeof CATEGORIES;

export const isCategory = (value: unknown): value is Category =>
  typeof value === "string" && Object.hasOwn(CATEGORIES, value);

/** Éclaire le fond de la page avec la couleur d'une catégorie. */
export function lightStage(category: Category) {
  document.documentElement.style.setProperty("--cyclo", CATEGORIES[category].gel);
}
