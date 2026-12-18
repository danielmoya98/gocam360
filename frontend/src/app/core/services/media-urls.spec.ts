import { TestBed } from '@angular/core/testing';
import { CloudinaryService } from './cloudinary.service';
import { StorageMediaService } from './storage-media.service';
import { SupabaseService } from './supabase.service';
import { FakeSupabase } from '../../../testing/fake-supabase';
import { environment } from '../../../environments/environment';

// URLs de medios: las arma el navegador y las valida la base (triggers) y el
// servicio media. Si cambian aquí sin cambiar allá, las fotos dejan de verse.
describe('URLs de medios (Storage + servicio media + Cloudinary)', () => {
  const base = environment.supabase.url.replace(/\/$/, '');
  const ev = 'd11b00ff-e4ef-4dbb-aa1b-8303d65c90c4';
  const photo = 'aaaaaaaa-0000-4000-8000-000000000001';
  const path = `events/${ev}/photos/${photo}.jpg`;
  const original = `${base}/storage/v1/object/public/media/${path}`;

  let storage: StorageMediaService;
  let media: CloudinaryService;

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: new FakeSupabase() }] });
    storage = TestBed.inject(StorageMediaService);
    media = TestBed.inject(CloudinaryService);
  });

  describe('StorageMediaService', () => {
    it('reconoce URLs propias y no las de Cloudinary', () => {
      expect(storage.isStorageUrl(original)).toBe(true);
      expect(storage.isStorageUrl(`${base}/media/v1/strip/${photo}.jpg?w=600`)).toBe(true);
      expect(storage.isStorageUrl('https://res.cloudinary.com/demo/image/upload/v1/x.jpg')).toBe(false);
      expect(storage.isStorageUrl(null)).toBe(false);
    });

    it('saca la ruta del bucket', () => {
      expect(storage.pathFromUrl(original)).toBe(path);
      expect(storage.publicUrl(path)).toBe(original);
    });

    it('redimensiona con imgproxy', () => {
      expect(storage.resizedUrl(original, { width: 600 })).toBe(
        `${base}/storage/v1/render/image/public/media/${path}?width=600&resize=contain&quality=75`,
      );
      expect(storage.resizedUrl(original, { width: 400, height: 300, quality: 60 })).toBe(
        `${base}/storage/v1/render/image/public/media/${path}?width=400&height=300&resize=cover&quality=60`,
      );
    });

    it('arma la URL de impresión', () => {
      expect(storage.printUrl(photo)).toBe(`${base}/media/v1/print/${photo}.jpg`);
    });
  });

  describe('CloudinaryService (fachada única de medios)', () => {
    it('en Storage la impresión la arma el servicio media desde la fila de la foto', () => {
      expect(media.buildPrintUrl(original, { photoRowId: photo })).toBe(`${base}/media/v1/print/${photo}.jpg`);
      // Sin id de fila no puede armarla: devuelve la foto tal cual.
      expect(media.buildPrintUrl(original)).toBe(original);
    });

    it('en la nube una tira sale dos veces en la hoja, sin repetir el marco', () => {
      const url = media.buildPrintUrl(`https://res.cloudinary.com/x/image/upload/v1/gocam360/events/${ev}/photos/abc.jpg`, {
        isStrip: true,
        frameOverlayUrl: 'https://res.cloudinary.com/x/image/upload/v1/gocam360/frames/marco.png',
      });
      expect(url).toContain(`/c_fill,w_620,h_1844/c_pad,g_west,w_1240,h_1844,b_white/l_gocam360:events:${ev}:photos:abc/`);
      expect(url).not.toContain('marco');
    });

  });
});
