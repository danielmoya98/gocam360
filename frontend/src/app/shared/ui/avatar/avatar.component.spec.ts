import { TestBed } from '@angular/core/testing';
import { AvatarComponent } from './avatar.component';

describe('AvatarComponent', () => {
  async function render(src: string | null) {
    const fixture = TestBed.createComponent(AvatarComponent);
    fixture.componentRef.setInput('src', src);
    fixture.componentRef.setInput('name', 'Ana');
    await fixture.whenStable();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('sin foto muestra la silueta', async () => {
    const { el } = await render(null);
    expect(el.querySelector('svg')).toBeTruthy();
    expect(el.querySelector('img')).toBeNull();
  });

  it('con foto la muestra, y vuelve a la silueta si no carga', async () => {
    const { fixture, el } = await render('https://fotos.test/ana.jpg');
    const img = el.querySelector('img')!;
    expect(img.getAttribute('src')).toBe('https://fotos.test/ana.jpg');
    img.dispatchEvent(new Event('error'));
    await fixture.whenStable();
    expect(el.querySelector('svg')).toBeTruthy();
  });
});
