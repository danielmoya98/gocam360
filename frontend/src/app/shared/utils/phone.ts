/** Países que más usan los eventos (Bolivia primero). Código = prefijo internacional. */
export interface PhoneCountry {
  iso: string;
  name: string;
  dial: string;
  flag: string;
}

export const PHONE_COUNTRIES: readonly PhoneCountry[] = [
  { iso: 'BO', name: 'Bolivia', dial: '+591', flag: '🇧🇴' },
  { iso: 'AR', name: 'Argentina', dial: '+54', flag: '🇦🇷' },
  { iso: 'BR', name: 'Brasil', dial: '+55', flag: '🇧🇷' },
  { iso: 'CL', name: 'Chile', dial: '+56', flag: '🇨🇱' },
  { iso: 'CO', name: 'Colombia', dial: '+57', flag: '🇨🇴' },
  { iso: 'EC', name: 'Ecuador', dial: '+593', flag: '🇪🇨' },
  { iso: 'ES', name: 'España', dial: '+34', flag: '🇪🇸' },
  { iso: 'US', name: 'Estados Unidos', dial: '+1', flag: '🇺🇸' },
  { iso: 'MX', name: 'México', dial: '+52', flag: '🇲🇽' },
  { iso: 'PY', name: 'Paraguay', dial: '+595', flag: '🇵🇾' },
  { iso: 'PE', name: 'Perú', dial: '+51', flag: '🇵🇪' },
  { iso: 'UY', name: 'Uruguay', dial: '+598', flag: '🇺🇾' },
  { iso: 'VE', name: 'Venezuela', dial: '+58', flag: '🇻🇪' },
];

export const DEFAULT_PHONE_COUNTRY = PHONE_COUNTRIES[0];

/**
 * Separa un teléfono guardado en país + número local. Sin "+" se asume el país
 * por defecto (los números viejos se guardaban sin prefijo).
 */
export function splitPhone(value: string | null | undefined, fallback: PhoneCountry = DEFAULT_PHONE_COUNTRY): {
  country: PhoneCountry;
  number: string;
} {
  const raw = (value ?? '').trim();
  if (!raw.startsWith('+')) return { country: fallback, number: raw.replace(/\D/g, '') };
  const digits = '+' + raw.replace(/\D/g, '');
  // El prefijo más largo primero (+591 antes que +5…).
  const match = [...PHONE_COUNTRIES].sort((a, b) => b.dial.length - a.dial.length).find((c) => digits.startsWith(c.dial));
  return match ? { country: match, number: digits.slice(match.dial.length) } : { country: fallback, number: digits.slice(1) };
}

/** Une país + número en formato internacional sin espacios (+59171234567); vacío si no hay número. */
export function joinPhone(country: PhoneCountry, number: string): string {
  const digits = number.replace(/\D/g, '');
  return digits ? `${country.dial}${digits}` : '';
}
