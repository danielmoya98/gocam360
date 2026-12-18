import { Signal, computed } from '@angular/core';

/**
 * Separa la primera carga de las recargas a partir de un `isLoading`.
 * - `initial`: cargando por primera vez → mostrar esqueletos.
 * - `refreshing`: recargando con datos ya en pantalla → dejarlos y atenuarlos
 *   (atributo `data-refreshing` en la raíz de la página; estilos en styles.css).
 * Así el botón "Actualizar" no vacía la vista ni produce un corte.
 */
export function loadPhases(loading: Signal<boolean>) {
  let seenLoading = false;
  let loadedOnce = false;
  const initial = computed(() => {
    const l = loading();
    if (l) seenLoading = true;
    else if (seenLoading) loadedOnce = true;
    return l && !loadedOnce;
  });
  const refreshing = computed(() => loading() && !initial());
  return { initial, refreshing };
}
