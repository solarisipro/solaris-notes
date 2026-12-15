import type { CollectionEntry } from 'astro:content';
import type { Lang } from '../config/site';

export type NoteEntry = CollectionEntry<'notes'>;

export function getNoteSlug(entry: NoteEntry): string {
  return entry.data.translationKey;
}

export function getNotePermalink(entry: NoteEntry): string {
  return `/notes/${entry.data.lang}/${getNoteSlug(entry)}/`;
}

export function formatNoteDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function sortNotesByDateDesc(entries: NoteEntry[]): NoteEntry[] {
  return [...entries].sort(
    (a, b) => b.data.date.getTime() - a.data.date.getTime(),
  );
}

export function getNotesByLang(entries: NoteEntry[], lang: Lang): NoteEntry[] {
  return sortNotesByDateDesc(entries.filter((entry) => entry.data.lang === lang));
}

export function findTranslation(
  entries: NoteEntry[],
  entry: NoteEntry,
): NoteEntry | undefined {
  const targetLang: Lang = entry.data.lang === 'zh' ? 'en' : 'zh';
  return entries.find(
    (item) =>
      item.data.translationKey === entry.data.translationKey &&
      item.data.lang === targetLang,
  );
}

export function getSlidesForNote(entry: NoteEntry) {
  if (entry.data.slides.length > 0) {
    return entry.data.slides;
  }
  if (entry.data.cover) {
    return [{ src: entry.data.cover, caption: entry.data.title }];
  }
  return [];
}
