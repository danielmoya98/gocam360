import { signal } from '@angular/core';
import { describe, expect, it } from 'vitest';
import { loadPhases } from './load-phases';

describe('loadPhases', () => {
  it('muestra esqueleto solo en la primera carga y atenúa en las recargas', () => {
    const loading = signal(true);
    const phase = loadPhases(loading);
    expect(phase.initial()).toBe(true);
    expect(phase.refreshing()).toBe(false);

    loading.set(false);
    expect(phase.initial()).toBe(false);
    expect(phase.refreshing()).toBe(false);

    loading.set(true);
    expect(phase.initial()).toBe(false);
    expect(phase.refreshing()).toBe(true);
  });

  it('si arranca en false espera a la primera carga real', () => {
    const loading = signal(false);
    const phase = loadPhases(loading);
    expect(phase.initial()).toBe(false);
    loading.set(true);
    expect(phase.initial()).toBe(true);
  });
});
