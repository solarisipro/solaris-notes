import rss from '@astrojs/rss';
import { getCollection } from 'astro:content';
import { SITE } from '../config/site';
import { getNotePermalink, sortNotesByDateDesc } from '../utils/notes';

export async function GET(context) {
  const notes = sortNotesByDateDesc(await getCollection('notes'));
  return rss({
    title: `${SITE.brand} · ${SITE.subBrand}`,
    description: SITE.copy.zh.description,
    site: context.site ?? SITE.siteUrl,
    items: notes.map((note) => ({
      title: note.data.title,
      description: note.data.summary,
      pubDate: note.data.date,
      link: getNotePermalink(note),
    })),
  });
}
