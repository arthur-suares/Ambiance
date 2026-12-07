export interface MapbiomasQuickClass {
  id: number;
  label: string;
  color: string;
}

export const MAPBIOMAS_QUICK_CLASSES: MapbiomasQuickClass[] = [
  { id: 3, label: "Floresta", color: "#1f8d49" },
  { id: 4, label: "Savana", color: "#7dc975" },
  { id: 15, label: "Pastagem", color: "#edde8e" },
  { id: 39, label: "Soja", color: "#f5b3c8" },
  { id: 41, label: "Outras lavouras", color: "#f54ca9" },
  { id: 24, label: "Área urbana", color: "#d4271e" },
  { id: 30, label: "Mineração", color: "#9c0027" },
  { id: 33, label: "Água", color: "#2532e4" },
];
