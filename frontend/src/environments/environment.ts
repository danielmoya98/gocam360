export const environment = {
  production: true,
  apiUrl: 'https://gocam360-api.onrender.com',
  supabase: {
    url: 'https://azlqivppzpgflbrjljoy.supabase.co',
    anonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImF6bHFpdnBwenBnZmxicmpsam95Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYzMDg2MjYsImV4cCI6MjExMTg4NDYyNn0.4W5F_oEN-gJ9fFgBq-dXuRaKR9PFtKkankZ3F9UR0gk',
  },
  /** 'cloudinary' (nube) o 'storage' (Supabase Storage en servidor propio). */
  media: { provider: 'cloudinary' as 'cloudinary' | 'storage' },
  cloudinary: {
    cloudName: 'dvw5h3ccw',
  },
};
