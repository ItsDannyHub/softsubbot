const RLE = '\u202B'; // Right-to-Left Embedding
const PDF = '\u202C'; // Pop Directional Formatting
const RLM = '\u200F'; // Right-to-Left Mark
const ZWNJ = '\u200C'; // Zero-Width Non-Joiner

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

/**
 * Normalize Arabic characters to standard Persian forms.
 */
export function normalizeArabicToPersian(text) {
  return String(text || '')
    .replace(/\u064A/g, '\u06CC') // ي -> ی
    .replace(/\u0649/g, '\u06CC') // ى -> ی
    .replace(/\u0643/g, '\u06A9') // ك -> ک
    .replace(/\u06C0/g, '\u0647\u0654') // ۀ -> هٔ
    .replace(/\u0629/g, '\u0647') // ة -> ه
    .replace(/\u0623|\u0625/g, '\u0627') // أ إ -> ا
    .replace(/\u0624/g, '\u0648') // ؤ -> و
    .replace(/\u0640+/g, ''); // remove tatweel
}

/**
 * Apply clean Persian ZWNJ (نیم‌فاصله) spacing for standard prefixes & suffixes.
 */
export function applyPersianZwnj(text) {
  let out = String(text || '');
  // Normalize multiple spaces (preserve ASS \N line breaks)
  out = out.replace(/[ \t]{2,}/g, ' ');

  // Prefixes: می / نمی + Persian word
  out = out.replace(/(^|[\s«»(\[—\-])((?:ن)?می)\s+([\u0600-\u06FF]{2,})/g, `$1$2${ZWNJ}$3`);

  // Suffixes: ها / های / هایی / تر / ترین
  out = out.replace(/([\u0600-\u06FF])\s+(ها(?:ی|یی|یم|یت|یش|یمان|یتان|یشان)?|تر(?:ین)?)(?=[\s.,!؟،؛:«»)\]\-]|$)/g, `$1${ZWNJ}$2`);

  // Clean accidental spaces around ZWNJ
  out = out.replace(new RegExp(`\\s*${ZWNJ}+\\s*`, 'g'), ZWNJ);

  return out;
}

/**
 * Convert ASCII digits to Persian digits (or vice versa) without touching ASS override tags like {\pos(100,200)}.
 */
export function formatDigits(text, usePersianDigits = true) {
  const str = String(text || '');
  // Split around ASS override blocks {...} and \N / \n / \h
  const parts = str.split(/(\{[^}]*\}|\\[Nnh])/g);
  return parts
    .map((part) => {
      if (part.startsWith('{') || part.startsWith('\\')) return part;
      if (usePersianDigits) {
        return part.replace(/[0-9]/g, (d) => PERSIAN_DIGITS[Number(d)]);
      }
      return part.replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)));
    })
    .join('');
}

/**
 * Wrap each visual line in Unicode RTL controls so punctuation (., !, ?, ...)
 * and mixed Latin/numbers render cleanly in libass, mpv, VLC, IINA, and PotPlayer.
 */
export function wrapRtlLine(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed) return '';

  // Separate leading ASS tags like {\an8\pos(960,120)} from visible text
  const leadingTagsMatch = trimmed.match(/^((?:\{[^}]*\})+)(.*)$/s);
  const leadingTags = leadingTagsMatch ? leadingTagsMatch[1] : '';
  const body = (leadingTagsMatch ? leadingTagsMatch[2] : trimmed).trim();

  if (!body) return leadingTags;

  // Strip any stale bidi control chars before wrapping cleanly
  const cleanBody = body.replace(/[\u202A-\u202E\u200E\u200F\u2066-\u2069]/g, '');

  // If the line contains no Persian/Arabic characters at all, leave it LTR
  if (!/[\u0600-\u06FF]/.test(cleanBody)) {
    return `${leadingTags}${cleanBody}`;
  }

  // Convert ASCII question mark to Persian ؟ when appropriate
  const fixedPunct = cleanBody
    .replace(/\?/g, '؟')
    .replace(/,/g, '،');

  return `${leadingTags}${RLE}${RLM}${fixedPunct}${RLM}${PDF}`;
}

/**
 * Full Persian subtitle post-processing pipeline for multi-line ASS/SRT text.
 */
export function processPersianSubtitleText(text, { persianDigits = true } = {}) {
  const raw = String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\n/g, '\\N');

  const lines = raw.split(/\\N/g).map((line) => {
    let l = normalizeArabicToPersian(line);
    l = applyPersianZwnj(l);
    l = formatDigits(l, persianDigits);
    l = wrapRtlLine(l);
    return l;
  });

  return lines.join('\\N');
}
