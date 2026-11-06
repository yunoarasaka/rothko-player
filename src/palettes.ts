export interface RothkoPalette {
  id: string;
  name: string;
  year: string;
  subtitle: string;
  ground: string;       // Raw outer gallery/canvas ground
  topField: string;     // Top large rectangle (55-65%)
  topGlow: string;      // Subtle inner pigment bloom for top field
  horizonBand: string;  // Middle thin band / horizon (5-15%)
  horizonBleed: string; // Active seek luminosity bleed color
  bottomField: string;  // Bottom rectangle (25-35%)
  bottomGlow: string;   // Inner pigment bloom for bottom field
  textPrimary: string;  // Ghostly typography tint
  isExtracted?: boolean;
}

export const CURATED_ROTHKO_PALETTES: RothkoPalette[] = [
  {
    id: "seagram-1958",
    name: "Seagram Murals",
    year: "1958",
    subtitle: "Deep Maroon, Oxblood & Charcoal Black",
    ground: "#141215",
    topField: "#3B0E14",
    topGlow: "#5A181E",
    horizonBand: "#270B0F",
    horizonBleed: "#7D2329",
    bottomField: "#5A181E",
    bottomGlow: "#451116",
    textPrimary: "#E6D5D2",
  },
  {
    id: "no-61-rust-blue-1953",
    name: "No. 61 (Rust and Blue)",
    year: "1953",
    subtitle: "Earthy Rust, Dusty Indigo & Deep Slate Blue",
    ground: "#1D293A",
    topField: "#6E352C",
    topGlow: "#874338",
    horizonBand: "#2B384E",
    horizonBleed: "#566D8E",
    bottomField: "#1D293A",
    bottomGlow: "#2B384E",
    textPrimary: "#D7DFEA",
  },
  {
    id: "orange-and-yellow-1956",
    name: "Orange and Yellow",
    year: "1956",
    subtitle: "Warm Ochre, Burnt Tangerine & Soft Crimson Ground",
    ground: "#7A201C",
    topField: "#D9822B",
    topGlow: "#E89B48",
    horizonBand: "#A83820",
    horizonBleed: "#F2B35E",
    bottomField: "#C84B24",
    bottomGlow: "#DE6435",
    textPrimary: "#FCEAD6",
  },
  {
    id: "black-on-grey-1969",
    name: "Untitled (Black on Grey)",
    year: "1969",
    subtitle: "Obsidian Black, Ash Grey & Raw Canvas Border",
    ground: "#1A1917",
    topField: "#121214",
    topGlow: "#1E1E22",
    horizonBand: "#2E2D2A",
    horizonBleed: "#94928B",
    bottomField: "#6E6D68",
    bottomGlow: "#82817B",
    textPrimary: "#E5E4DF",
  },
  {
    id: "no-14-1960",
    name: "No. 14",
    year: "1960",
    subtitle: "Deep Ultramarine, Bruised Violet & Dark Sienna",
    ground: "#18121E",
    topField: "#1B264F",
    topGlow: "#273770",
    horizonBand: "#3D1E16",
    horizonBleed: "#6E382A",
    bottomField: "#2E1F3B",
    bottomGlow: "#412B54",
    textPrimary: "#DFD9E8",
  },
  {
    id: "white-center-1950",
    name: "White Center (Yellow, Pink and Lavender on Rose)",
    year: "1950",
    subtitle: "Venetian Rose, Warm Ochre, Luminous Chalk & Aubergine",
    ground: "#6B242B",
    topField: "#C6862C",
    topGlow: "#DDA044",
    horizonBand: "#D8CFC2",
    horizonBleed: "#F7F1E5",
    bottomField: "#47293B",
    bottomGlow: "#613850",
    textPrimary: "#F4E8E6",
  },
];

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      case b:
        h = (r - g) / d + 4;
        break;
    }
    h /= 6;
  }
  return [h * 360, s * 100, l * 100];
}

function hslToHex(h: number, s: number, l: number): string {
  h = ((h % 360) + 360) % 360;
  s = Math.max(0, Math.min(100, s)) / 100;
  l = Math.max(0, Math.min(100, l)) / 100;

  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0,
    g = 0,
    b = 0;

  if (0 <= h && h < 60) {
    r = c;
    g = x;
    b = 0;
  } else if (60 <= h && h < 120) {
    r = x;
    g = c;
    b = 0;
  } else if (120 <= h && h < 180) {
    r = 0;
    g = c;
    b = x;
  } else if (180 <= h && h < 240) {
    r = 0;
    g = x;
    b = c;
  } else if (240 <= h && h < 300) {
    r = x;
    g = 0;
    b = c;
  } else {
    r = c;
    g = 0;
    b = x;
  }

  const toHex = (n: number) =>
    Math.round((n + m) * 255)
      .toString(16)
      .padStart(2, "0");

  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * Extracts dominant colors from embedded album cover art and maps them into
 * deep, muted, matte Mark Rothko oil/acrylic pigment tones.
 */
export async function extractRothkoPaletteFromCover(
  coverDataUrl: string,
  albumName: string
): Promise<RothkoPalette> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "Anonymous";
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        const size = 24;
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(CURATED_ROTHKO_PALETTES[0]);
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;

        // Sample upper, middle, and lower regions of cover art and convert to muted Rothko pigment HSL
        let topR = 0,
          topG = 0,
          topB = 0,
          topCount = 0;
        let midR = 0,
          midG = 0,
          midB = 0,
          midCount = 0;
        let botR = 0,
          botG = 0,
          botB = 0,
          botCount = 0;

        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const idx = (y * size + x) * 4;
            const r = data[idx];
            const g = data[idx + 1];
            const b = data[idx + 2];
            if (y < size * 0.45) {
              topR += r;
              topG += g;
              topB += b;
              topCount++;
            } else if (y < size * 0.65) {
              midR += r;
              midG += g;
              midB += b;
              midCount++;
            } else {
              botR += r;
              botG += g;
              botB += b;
              botCount++;
            }
          }
        }

        const [h1, s1, l1] = rgbToHsl(
          topR / topCount,
          topG / topCount,
          topB / topCount
        );
        const [h2, s2, l2] = rgbToHsl(
          midR / midCount,
          midG / midCount,
          midB / midCount
        );
        const [h3, s3, l3] = rgbToHsl(
          botR / botCount,
          botG / botCount,
          botB / botCount
        );

        // Clamp into authentic Rothko pigment ranges (deep, matte, high emotional weight)
        const muteS = (s: number) => Math.max(22, Math.min(62, s * 0.78));
        const muteL = (l: number, min: number, max: number) =>
          Math.max(min, Math.min(max, l * 0.65));

        const ground = hslToHex(h1, muteS(s1) * 0.6, 10);
        const topField = hslToHex(h1, muteS(s1), muteL(l1, 18, 38));
        const topGlow = hslToHex(h1, muteS(s1) * 1.1, muteL(l1, 26, 48));
        const horizonBand = hslToHex(h2, muteS(s2), muteL(l2, 16, 32));
        const horizonBleed = hslToHex(
          (h2 + 12) % 360,
          Math.min(72, muteS(s2) * 1.25),
          muteL(l2, 38, 58)
        );
        const bottomField = hslToHex(h3, muteS(s3), muteL(l3, 16, 34));
        const bottomGlow = hslToHex(h3, muteS(s3) * 1.1, muteL(l3, 24, 44));
        const textPrimary = hslToHex(h1, 18, 88);

        resolve({
          id: `extracted-${albumName}`,
          name: `Pigment Study (${albumName.slice(0, 24)})`,
          year: "Extracted",
          subtitle: "Album Cover Pigment Distillation",
          ground,
          topField,
          topGlow,
          horizonBand,
          horizonBleed,
          bottomField,
          bottomGlow,
          textPrimary,
          isExtracted: true,
        });
      } catch {
        resolve(CURATED_ROTHKO_PALETTES[0]);
      }
    };
    img.onerror = () => resolve(CURATED_ROTHKO_PALETTES[0]);
    img.src = coverDataUrl;
  });
}
