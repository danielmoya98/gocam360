import { Pipe, PipeTransform } from '@angular/core';

/** Nombre del rol para mostrar en la interfaz (en la base: SUPER_ADMIN / ADMIN). */
export function roleLabel(role: string | null | undefined): string {
  if (role === 'SUPER_ADMIN' || role === 'SUPERADMIN') return 'Dueño';
  if (role === 'ADMIN') return 'Operador';
  return role ?? '';
}

@Pipe({ name: 'roleLabel' })
export class RoleLabelPipe implements PipeTransform {
  transform(role: string | null | undefined): string {
    return roleLabel(role);
  }
}
