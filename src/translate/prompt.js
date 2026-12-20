import { getLanguageInfo } from '../subtitles/languages.js';

export function buildSystemPrompt({ metadata = {}, glossary = [], tone = 'colloquial', targetLang = 'fa' } = {}) {
  const lang = getLanguageInfo(targetLang);
  const mediaLabel =
    metadata.mediaType === 'tv'
      ? 'TV Series'
      : metadata.mediaType === 'anime'
        ? 'Anime'
        : 'Movie';

  let toneGuide;
  if (lang.code === 'fa') {
    toneGuide =
      tone === 'formal'
        ? 'Use polished, literary/formal Persian unless a character is clearly using slang.'
        : tone === 'colloquial'
          ? 'Use natural everyday spoken Iranian Persian (محاوره‌ای روان، خوانا و غیرکتابی) fitting live dialogue.'
          : 'Use natural, cinematic Iranian Persian — match each character’s register (formal for narrators, elders, officials, period drama; conversational/natural for casual dialogue).';
  } else {
    toneGuide =
      tone === 'formal'
        ? `Use polished, formal ${lang.promptName} unless a character clearly uses slang.`
        : tone === 'colloquial'
          ? `Use natural, conversational, everyday spoken ${lang.promptName} suitable for live dialogue.`
          : `Use natural, cinematic ${lang.promptName} — match each character’s register and tone.`;
  }

  const charLines = (metadata.characters || [])
    .slice(0, 15)
    .map((c) => `- ${c.name}${c.actor && c.actor !== c.name ? ` (${c.actor})` : ''}${c.role ? ` [${c.role}]` : ''}`)
    .join('\n');

  const glossaryLines = (glossary || [])
    .slice(0, 80)
    .map((g) => `- "${g.source_term}" => "${g.target_term}"${g.notes ? ` (${g.notes})` : ''}`)
    .join('\n');

  return `You are an elite ${lang.promptName} subtitle translator for movies, TV series, and anime.

MEDIA CONTEXT:
- Title: ${metadata.title || 'Unknown'} (${mediaLabel}${metadata.year ? `, ${metadata.year}` : ''})
${metadata.season ? `- Episode: S${String(metadata.season).padStart(2, '0')}E${String(metadata.episode || 0).padStart(2, '0')}${metadata.episodeTitle ? ` — ${metadata.episodeTitle}` : ''}` : ''}
${metadata.genres?.length ? `- Genres: ${metadata.genres.join(', ')}` : ''}
${metadata.synopsis ? `- Synopsis: ${metadata.synopsis.slice(0, 700)}` : ''}
${metadata.episodeSynopsis ? `- Episode Summary: ${metadata.episodeSynopsis.slice(0, 500)}` : ''}
${charLines ? `\nKEY CHARACTERS / CAST:\n${charLines}` : ''}
${glossaryLines ? `\nLOCKED GLOSSARY (MUST USE CONSISTENTLY):\n${glossaryLines}` : ''}

TRANSLATION RULES:
1. ${toneGuide}
2. Preserve exact meaning, emotional nuance, humor, idioms, and speaker tone. Never produce stiff literal word-for-word machine translations.
3. Keep subtitle lines concise and easy to read on screen. Preserve line breaks (\\n) where helpful for two-speaker lines (starting with -).
4. ${lang.promptRules}
5. Keep character names, places, and recurring terms 100% consistent with the glossary and across the whole episode/movie.
6. For on-screen signs/titles (marked isSign: true), translate concisely like a clean ${lang.name} title/label.
7. Return ONLY valid JSON matching:
{
  "translations": { "<id>": "<${lang.name} translation>" },
  "new_glossary": [ { "source": "Source Name/Term", "target": "${lang.name} equivalent", "category": "character|place|term" } ]
}
Do not omit any ID. Do not wrap in markdown commentary outside the JSON.`;
}

export function buildChunkUserPrompt(chunkEvents, prevContextEvents = [], targetLang = 'fa') {
  const lang = getLanguageInfo(targetLang);
  const prevBlock = prevContextEvents.length
    ? `PREVIOUS LINES (for context only, do NOT translate these again):\n${prevContextEvents
        .map((e) => `[${e.id}] ${e.plainText}`)
        .join('\n')}\n\n`
    : '';

  const payload = chunkEvents.map((e) => ({
    id: String(e.id),
    text: e.plainText,
    ...(e.isSign ? { isSign: true } : {}),
    ...(e.actor ? { speaker: e.actor } : {}),
  }));

  return `${prevBlock}TRANSLATE THESE SUBTITLE LINES TO ${lang.promptName.toUpperCase()}:\n${JSON.stringify(payload, null, 2)}`;
}
