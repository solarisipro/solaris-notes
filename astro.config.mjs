import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

export default defineConfig({
  site: 'https://notes.solaris-sub.xyz',
  output: 'static',
  integrations: [sitemap()],
});
