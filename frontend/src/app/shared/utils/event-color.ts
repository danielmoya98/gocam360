/** Color del evento validado (#RRGGBB) o el de respaldo. */
export function safeEventColor(color: string | null | undefined, fallback = '#6C5CFF'): string {
  return color && /^#[0-9a-f]{6}$/i.test(color) ? color : fallback;
}

/** Texto legible sobre ese color: blanco o casi negro, el de mayor contraste (WCAG). */
export function inkOn(hexColor: string): '#FFFFFF' | '#0B0A14' {
  const hex = hexColor.slice(1);
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (lum + 0.05) >= (lum + 0.05) / 0.06 ? '#FFFFFF' : '#0B0A14';
}
