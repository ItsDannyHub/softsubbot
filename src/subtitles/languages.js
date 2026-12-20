import { processPersianSubtitleText } from './persian.js';

const RLE = '\u202B';
const PDF = '\u202C';
const RLM = '\u200F';

export const SUPPORTED_LANGUAGES = {
  fa: {
    code: 'fa',
    iso639_2: 'fas',
    googleCode: 'fa',
    name: 'Persian',
    nativeName: 'فارسی',
    dir: 'rtl',
    preferredFont: 'AradFD SemiBold',
    useAradFont: true,
    persianDigits: true,
    previewSample: 'جایرو تنها هدفش نیست. ما تا نیمه‌شب به شهر می‌رسیم!',
    promptName: 'Persian (Farsi)',
    promptRules:
      'Use proper Persian characters (ی / ک) and half-space ZWNJ (می‌روم، کتاب‌ها، نمی‌دونم). Match character register naturally.',
  },
  en: {
    code: 'en',
    iso639_2: 'eng',
    googleCode: 'en',
    name: 'English',
    nativeName: 'English',
    dir: 'ltr',
    preferredFont: 'Arad SemiBold',
    useAradFont: false,
    persianDigits: false,
    previewSample: "Gyro isn't his only target. We'll reach the city before midnight!",
    promptName: 'English',
    promptRules:
      'Use natural, idiomatic, concise English suitable for on-screen subtitles. Fix awkward phrasing or typos cleanly.',
  },
  zh: {
    code: 'zh',
    iso639_2: 'zho',
    googleCode: 'zh-CN',
    name: 'Chinese',
    nativeName: '中文 (简体)',
    dir: 'ltr',
    preferredFont: 'Microsoft YaHei',
    useAradFont: false,
    persianDigits: false,
    previewSample: '杰洛并不是他唯一的目标。我们会在午夜前赶到城市！',
    promptName: 'Simplified Chinese (简体中文)',
    promptRules:
      'Use natural, concise Simplified Chinese (简体中文) suitable for cinema subtitles. Use standard Chinese punctuation (，。？！). Avoid stiff literal translation.',
  },
  ar: {
    code: 'ar',
    iso639_2: 'ara',
    googleCode: 'ar',
    name: 'Arabic',
    nativeName: 'العربية',
    dir: 'rtl',
    preferredFont: 'Arad SemiBold',
    useAradFont: false,
    persianDigits: false,
    previewSample: 'جايرو ليس هدفه الوحيد. سنصل إلى المدينة قبل منتصف الليل!',
    promptName: 'Arabic (العربية)',
    promptRules:
      'Use natural, modern, easy-to-read Arabic (فصحى حديثة سلسة أو لهجة محايدة تناسب الحوار). Use proper Arabic punctuation (، ؟).',
  },
  fr: {
    code: 'fr',
    iso639_2: 'fra',
    googleCode: 'fr',
    name: 'French',
    nativeName: 'Français',
    dir: 'ltr',
    preferredFont: 'Arad SemiBold',
    useAradFont: false,
    persianDigits: false,
    previewSample: "Gyro n'est pas sa seule cible. Nous atteindrons la ville avant minuit !",
    promptName: 'French (Français)',
    promptRules:
      'Use natural, fluent, idiomatic French suitable for cinema subtitles. Respect proper French accents and punctuation.',
  },
};

export const LANGUAGE_LIST = Object.values(SUPPORTED_LANGUAGES);

const ALIAS_MAP = {
  fa: 'fa', fas: 'fa', per: 'fa', persian: 'fa', farsi: 'fa',
  en: 'en', eng: 'en', english: 'en',
  zh: 'zh', zho: 'zh', chi: 'zh', 'zh-cn': 'zh', 'zh-hans': 'zh', chinese: 'zh',
  ar: 'ar', ara: 'ar', arabic: 'ar',
  fr: 'fr', fra: 'fr', fre: 'fr', french: 'fr',
};

export function normalizeLanguageCode(code, fallback = 'fa') {
  const key = String(code || '').trim().toLowerCase();
  return ALIAS_MAP[key] || fallback;
}

export function getLanguageInfo(code) {
  return SUPPORTED_LANGUAGES[normalizeLanguageCode(code)];
}

export function parseLanguageList(input, fallback = ['fa']) {
  if (!input) return [...fallback];
  const arr = Array.isArray(input)
    ? input
    : String(input).split(/[,\s]+/).filter(Boolean);
  const unique = [];
  for (const raw of arr) {
    const code = normalizeLanguageCode(raw, null);
    if (code && !unique.includes(code)) unique.push(code);
  }
  return unique.length > 0 ? unique : [...fallback];
}

function wrapArabicRtlLine(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed) return '';
  const leadingTagsMatch = trimmed.match(/^((?:\{[^}]*\})+)(.*)$/s);
  const leadingTags = leadingTagsMatch ? leadingTagsMatch[1] : '';
  const body = (leadingTagsMatch ? leadingTagsMatch[2] : trimmed).trim();
  if (!body) return leadingTags;

  const cleanBody = body.replace(/[\u202A-\u202E\u200E\u200F\u2066-\u2069]/g, '');
  if (!/[\u0600-\u06FF]/.test(cleanBody)) return `${leadingTags}${cleanBody}`;

  const fixedPunct = cleanBody.replace(/\?/g, '؟').replace(/,/g, '،');
  return `${leadingTags}${RLE}${RLM}${fixedPunct}${RLM}${PDF}`;
}

/**
 * Process subtitle text for any of the 5 supported languages.
 */
export function processSubtitleText(text, targetLang = 'fa', options = {}) {
  const code = normalizeLanguageCode(targetLang);
  if (code === 'fa') {
    return processPersianSubtitleText(text, {
      persianDigits: options.persianDigits ?? true,
    });
  }

  const raw = String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\n/g, '\\N');

  if (code === 'ar') {
    return raw.split(/\\N/g).map((line) => wrapArabicRtlLine(line)).join('\\N');
  }

  // LTR languages: en, zh, fr
  return raw
    .split(/\\N/g)
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').trim())
    .join('\\N');
}
