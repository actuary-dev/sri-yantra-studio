/** Ready-made colour families for the colour tool. */
import type { TKey } from './i18n';

export interface Palette {
  id: string;
  name: TKey;
  colors: string[];
}

export const PALETTES: Palette[] = [
  { id: 'tradition', name: 'pal.tradition', colors: ['#b3261e', '#e07b1a', '#f2c230', '#1f7a4d', '#1f5fa8', '#6a2c70', '#fffaf0', '#1c1b1a'] },
  { id: 'planets', name: 'pal.planets', colors: ['#d7352b', '#f4efe2', '#c0392b', '#2e8b57', '#f0b429', '#f8d7e0', '#2b3a67', '#6b5b73', '#8d6748'] },
  { id: 'elements', name: 'pal.elements', colors: ['#e3b22b', '#dfe8ee', '#cf2e2e', '#4f8f8a', '#6aa5dc'] },
  { id: 'chakras', name: 'pal.chakras', colors: ['#d32f2f', '#f57c00', '#fbc02d', '#388e3c', '#1976d2', '#303f9f', '#7b1fa2'] },
  { id: 'lotus', name: 'pal.lotus', colors: ['#f8c8d8', '#ec8fb0', '#d65a8a', '#a62c63', '#cfe3c4', '#7fae75', '#3f6f4d', '#fff5dc'] },
  { id: 'metals', name: 'pal.metals', colors: ['#d4a017', '#f0d27a', '#b87333', '#e0a678', '#8c6a3f', '#c0c5cb', '#7d858d', '#3a3f45'] },
  { id: 'earth', name: 'pal.earth', colors: ['#8c2f1b', '#c4622d', '#dfa559', '#f0dcb4', '#7a7c45', '#3f4f3a', '#33415c', '#231f1c'] },
  { id: 'calm', name: 'pal.calm', colors: ['#f6d6ad', '#f2b5a7', '#d9a7c7', '#b5b8e0', '#a8d0e0', '#b5dcc5', '#e4e6b8', '#fffdf6'] },
  { id: 'grey', name: 'pal.grey', colors: ['#000000', '#3d3d3d', '#6e6e6e', '#9c9c9c', '#c6c6c6', '#e4e4e4', '#ffffff'] },
];

export const paletteOf = (id: string): Palette => PALETTES.find((p) => p.id === id) ?? PALETTES[0];
