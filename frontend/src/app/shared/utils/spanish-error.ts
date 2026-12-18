/** Mensajes en inglés de Supabase y del navegador → texto para la persona. */
const RULES: [RegExp, string][] = [
  [/invalid login credentials/i, 'Correo o contraseña incorrectos.'],
  [/email not confirmed/i, 'Esta cuenta todavía no confirmó su correo.'],
  [/already (been )?registered|duplicate key/i, 'Ya existe un registro con esos datos.'],
  [/different from the old/i, 'La nueva contraseña debe ser distinta de la anterior.'],
  [/password should|weak password/i, 'La contraseña es muy débil: usa al menos 8 caracteres.'],
  [/rate limit|too many requests|only request this after/i, 'Demasiados intentos. Espera un momento e inténtalo de nuevo.'],
  [/failed to fetch|networkerror|load failed|network request failed/i, 'No se pudo conectar. Revisa tu internet e inténtalo de nuevo.'],
  [/jwt|refresh token|session.*(missing|expired|not found)/i, 'Tu sesión venció. Vuelve a ingresar.'],
  [/row-level security|permission denied/i, 'No tienes permiso para hacer esto.'],
  [/timeout|timed out/i, 'El servidor tardó demasiado en responder. Inténtalo de nuevo.'],
];

/** Traduce los errores conocidos; los que ya vienen en español pasan igual. */
export function spanishError(message: string): string {
  return RULES.find(([re]) => re.test(message))?.[1] ?? message;
}
