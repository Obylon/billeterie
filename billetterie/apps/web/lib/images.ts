// Photos Unsplash (licence Unsplash : usage libre, y compris commercial). Sources dans public/images/CREDITS.md.
const PHOTOS = new Set([
  "basse-continue", "contrepoids", "grand-jour", "la-nuit-des-miroirs", "la-visite", "le-dernier-metro-fantome",
  "le-jardin-de-cendre", "les-heures-creuses", "marees-hautes", "neon-pastoral", "pas-de-cote", "quai-sonore",
  "reunion-de-crise", "rouge-gorge", "seule-en-tongs", "tout-va-tres-bien",
]);

/** Photo d'un spectacle, ou null s'il n'en a pas : l'affichage retombe alors sur un dégradé de sa catégorie. */
export const eventImage = (slug: string) => (PHOTOS.has(slug) ? `/images/evenements/${slug}.jpg` : null);
