import qrcode from 'qrcode-generator';

/**
 * Código QR generado en el navegador, como imagen SVG (data URL) para un <img>.
 * Sin servicios externos: los enlaces (con el token de la galería) no salen del
 * dispositivo y el QR funciona aunque el salón no tenga internet.
 */
export function qrDataUrl(text: string, opts: { margin?: number } = {}): string {
  if (!text) return '';
  const qr = qrcode(0, 'M'); // tamaño automático, corrección media (~15 %)
  // Los enlaces son ASCII (encodeURI): no hace falta otra codificación.
  qr.addData(encodeURI(decodeURI(text)), 'Byte');
  qr.make();
  const svg = qr.createSvgTag({ cellSize: 8, margin: opts.margin ?? 4, scalable: true });
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
