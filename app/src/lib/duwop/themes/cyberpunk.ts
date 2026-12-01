import type { Theme } from "@/lib/theme";
import "./cyberpunk.css";

export const theme: Theme = {
  id: "cyberpunk",
  name: "Cyberpunk",
  note: "Hazard yellow and cyan, hard edges.",
  dark: true,
  font: "chakra",
  effects: ["underglow", "neon"],
  display: "Orbitron",
  order: 9,
};
