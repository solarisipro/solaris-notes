import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

const notes = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/notes' }),
  schema: z.object({
    title: z.string(),
    summary: z.string(),
    date: z.coerce.date(),
    lang: z.enum(['zh', 'en']),
    translationKey: z.string(),
    category: z.enum(['ai-workflow', 'indie-dev', 'growth', 'postmortem']),
    tags: z.array(z.string()).default([]),
    cover: z.string(),
    coverRatio: z.enum(['3/4', '4/3']).default('4/3'),
    slides: z
      .array(
        z.object({
          src: z.string(),
          caption: z.string(),
        }),
      )
      .default([]),
    productCta: z
      .enum(['solaris-hub', 'cultucore', 'redditlead', 'mv3-kit'])
      .default('solaris-hub'),
    takeaways: z.array(z.string()).default([]),
    sourceType: z.enum(['original', 'digest']).default('original'),
    sourceUrl: z.string().url().optional(),
    sourceLabel: z.string().optional(),
  }),
});

export const collections = { notes };
