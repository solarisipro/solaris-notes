import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

export default defineConfig({
  site: 'https://solaris-sub.xyz',
  output: 'static',
  integrations: [
    sitemap({
      customPages: ['https://solaris-sub.xyz/karvethium/'],
      filter: (page) => {
        const pathname = new URL(page).pathname;
        return (
          pathname !== '/me/' &&
          pathname !== '/en/me/' &&
          pathname !== '/admin/' &&
          pathname !== '/404/' &&
          pathname !== '/404.html'
        );
      },
    }),
  ],
});
