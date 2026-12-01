import type { Theme } from "@/lib/theme";
import "./ascii.css";

export const theme: Theme = {
  id: "ascii",
  name: "ASCII",
  note: "Green phosphor terminal: text boxes, [ buttons ], scanlines.",
  dark: true,
  font: "jetbrains",
  effects: ["underglow", "neon"],
  order: 11,
};
