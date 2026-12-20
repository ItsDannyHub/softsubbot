import fs from 'node:fs';
import { getFontInfo, getSettings } from '../config.js';
import { processPersianSubtitleText } from './persian.js';
import { getLanguageInfo, processSubtitleText } from './languages.js';

function pad(n, width = 2) {
  return String(Math.floor(n)).padStart(width, '0');
}

export function msToAssTime(ms) {
  const totalCs = Math.max(0, Math.round(ms / 10));
  const cs = totalCs % 100;
  const totalSec = Math.floor(totalCs / 100);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  return `${h}:${pad(m)}:${pad(s)}.${pad(cs)}`;
}

export function assTimeToMs(str) {
  const m = String(str || '').trim().match(/^(\d+):(\d{1,2}):(\d{1,2})[.,](\d{1,3})$/);
  if (!m) return 0;
  const h = Number(m[1]);
  const min = Number(m[2]);
  const sec = Number(m[3]);
  const frac = m[4].length === 2 ? Number(m[4]) * 10 : Number(m[4].padEnd(3, '0'));
  return ((h * 3600 + min * 60 + sec) * 1000) + frac;
}

export function srtTimeToMs(str) {
  const m = String(str || '').trim().match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/);
  if (!m) return 0;
  return (
    Number(m[1]) * 3600000 +
    Number(m[2]) * 60000 +
    Number(m[3]) * 1000 +
    Number(m[4].padEnd(3, '0'))
  );
}

function cleanSrtText(raw) {
  return String(raw || '')
    .replace(/<i[^>]*>/gi, '{\\i1}')
    .replace(/<\/i>/gi, '{\\i0}')
    .replace(/<b[^>]*>/gi, '{\\b1}')
    .replace(/<\/b>/gi, '{\\b0}')
    .replace(/<[^>]+>/g, '')
    .replace(/\r\n/g, '\n')
    .trim();
}

export function stripAssTags(text) {
  return String(text || '')
    .replace(/\{[^}]*\}/g, '')
    .replace(/\\N/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\\h/g, ' ')
    .trim();
}

export function extractLeadingAssTags(text) {
  const m = String(text || '').match(/^((?:\{[^}]*\})+)/);
  return m ? m[1] : '';
}

function isSignEvent(styleName, rawText) {
  const st = String(styleName || '').toLowerCase();
  if (/sign|title|op|ed|karaoke|lyric|caption|note|banner|screen/i.test(st)) {
    return true;
  }
  if (/\\(?:pos|move|org|clip|iclip|fad|fade|p[1-9])\b/i.test(String(rawText || ''))) {
    return true;
  }
  return false;
}

export function parseSrt(content) {
  const blocks = String(content || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/);

  const events = [];
  let idx = 1;
  for (const block of blocks) {
    const lines = block.trim().split('\n');
    if (lines.length < 2) continue;
    const timeLineIndex = lines.findIndex((l) => l.includes('-->'));
    if (timeLineIndex === -1) continue;
    const [startStr, endStr] = lines[timeLineIndex].split('-->').map((s) => s.trim().split(/\s+/)[0]);
    const rawText = cleanSrtText(lines.slice(timeLineIndex + 1).join('\n'));
    const plainText = stripAssTags(rawText);
    if (!plainText) continue;

    events.push({
      id: idx++,
      startMs: srtTimeToMs(startStr),
      endMs: srtTimeToMs(endStr),
      start: msToAssTime(srtTimeToMs(startStr)),
      end: msToAssTime(srtTimeToMs(endStr)),
      layer: 0,
      style: 'Default',
      actor: '',
      rawText,
      plainText,
      leadingTags: extractLeadingAssTags(rawText),
      isSign: false,
    });
  }

  return { format: 'srt', events, playResX: 1920, playResY: 1080 };
}

export function parseAss(content) {
  const lines = String(content || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .split('\n');

  let playResX = 1920;
  let playResY = 1080;
  let section = '';
  let formatCols = ['Layer', 'Start', 'End', 'Style', 'Name', 'MarginL', 'MarginR', 'MarginV', 'Effect', 'Text'];
  const events = [];
  let idx = 1;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith(';')) continue;
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      section = trimmed.toLowerCase();
      continue;
    }

    if (section === '[script info]') {
      const mX = trimmed.match(/^PlayResX:\s*(\d+)/i);
      const mY = trimmed.match(/^PlayResY:\s*(\d+)/i);
      if (mX) playResX = Number(mX[1]);
      if (mY) playResY = Number(mY[1]);
    } else if (section === '[events]') {
      if (/^Format:/i.test(trimmed)) {
        formatCols = trimmed
          .slice(7)
          .split(',')
          .map((c) => c.trim());
        continue;
      }
      if (/^Dialogue:/i.test(trimmed)) {
        const payload = trimmed.slice(9).trim();
        const parts = [];
        let rest = payload;
        for (let i = 0; i < formatCols.length - 1; i++) {
          const commaIdx = rest.indexOf(',');
          if (commaIdx === -1) break;
          parts.push(rest.slice(0, commaIdx).trim());
          rest = rest.slice(commaIdx + 1);
        }
        parts.push(rest);

        const obj = {};
        formatCols.forEach((col, i) => {
          obj[col.toLowerCase()] = parts[i] ?? '';
        });

        const rawText = obj.text || '';
        const plainText = stripAssTags(rawText);
        if (!plainText) continue;

        const startMs = assTimeToMs(obj.start);
        const endMs = assTimeToMs(obj.end);
        const style = obj.style || 'Default';

        events.push({
          id: idx++,
          startMs,
          endMs,
          start: msToAssTime(startMs),
          end: msToAssTime(endMs),
          layer: Number(obj.layer || 0),
          style,
          actor: obj.name || '',
          rawText,
          plainText,
          leadingTags: extractLeadingAssTags(rawText),
          isSign: isSignEvent(style, rawText),
        });
      }
    }
  }

  return { format: 'ass', events, playResX, playResY };
}

export function parseSubtitleFile(filePath) {
  const content = fs.readFileSync(filePath, 'utf8');
  if (filePath.toLowerCase().endsWith('.ass') || filePath.toLowerCase().endsWith('.ssa') || content.includes('[Script Info]')) {
    return parseAss(content);
  }
  return parseSrt(content);
}

/**
 * Build a styled .ass subtitle file for ANY supported language (fa, en, zh, ar, fr).
 */
export function buildLocalizedAss(parsed, translatedMap, options = {}) {
  const settings = getSettings();
  const langInfo = getLanguageInfo(options.targetLang || settings.targetLang || 'fa');
  const fontInfo = getFontInfo(options.fontFile || settings.fontFile);
  const fontName = langInfo.code === 'zh'
    ? 'Microsoft YaHei'
    : (langInfo.code === 'fa' ? fontInfo.family : (options.fontFile ? fontInfo.family : langInfo.preferredFont));

  const title = options.title || `SoftSubBot ${langInfo.name} Subtitle`;
  const playResX = 1920;
  const playResY = 1080;

  const fontSize = Number(options.fontSize ?? settings.fontSize ?? 58);
  const signFontSize = Math.round(fontSize * 0.84);
  const outline = Number(options.outlineSize ?? settings.outlineSize ?? 3.2);
  const shadow = Number(options.shadowSize ?? settings.shadowSize ?? 1.6);
  const marginV = Number(options.marginV ?? settings.marginV ?? 52);
  const primaryColor = options.primaryColor || settings.primaryColor || '&H00FFFFFF';
  const outlineColor = options.outlineColor || settings.outlineColor || '&H00000000';
  const backColor = options.backColor || settings.backColor || '&H78000000';

  const header = [
    '[Script Info]',
    `; Generated by SoftSubBot (${langInfo.name} / ${langInfo.code})`,
    `Title: ${title}`,
    'ScriptType: v4.00+',
    `PlayResX: ${playResX}`,
    `PlayResY: ${playResY}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    'YCbCr Matrix: TV.709',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,${fontName},${fontSize},${primaryColor},&H000000FF,${outlineColor},${backColor},0,0,0,0,100,100,0,0,1,${outline},${shadow},2,64,64,${marginV},1`,
    `Style: Top,${fontName},${fontSize},${primaryColor},&H000000FF,${outlineColor},${backColor},0,0,0,0,100,100,0,0,1,${outline},${shadow},8,64,64,42,1`,
    `Style: Sign,${fontName},${signFontSize},&H00F2F5FF,&H000000FF,${outlineColor},${backColor},0,0,0,0,100,100,0,0,1,2.6,1.2,8,48,48,38,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const scaleX = parsed.playResX ? playResX / parsed.playResX : 1;
  const scaleY = parsed.playResY ? playResY / parsed.playResY : 1;

  const dialogueLines = [];
  for (const ev of parsed.events) {
    const translated = translatedMap.get(ev.id) ?? translatedMap.get(String(ev.id));
    const textToUse = translated != null && String(translated).trim() !== ''
      ? String(translated)
      : ev.plainText;

    const processed = processSubtitleText(textToUse, langInfo.code, {
      persianDigits: fontInfo.persianDigits,
    });

    let prefixTags = '';
    if (ev.isSign && ev.leadingTags) {
      prefixTags = ev.leadingTags.replace(/\\pos\(\s*([\d.]+)\s*,\s*([\d.]+)\s*\)/gi, (_, x, y) => {
        return `\\pos(${Math.round(Number(x) * scaleX)},${Math.round(Number(y) * scaleY)})`;
      });
    } else if (ev.leadingTags && /\\an8|\\i1/i.test(ev.leadingTags)) {
      const kept = ev.leadingTags.match(/\\(?:an8|i1)/gi);
      if (kept) prefixTags = `{${kept.join('')}}`;
    }

    const styleName = ev.isSign ? 'Sign' : 'Default';
    const actorClean = String(ev.actor || '').replace(/,/g, ' ');
    dialogueLines.push(
      `Dialogue: ${ev.layer || 0},${ev.start},${ev.end},${styleName},${actorClean},0,0,0,,${prefixTags}${processed}`
    );
  }

  return [...header, ...dialogueLines, ''].join('\r\n');
}

/**
 * Build a polished Persian .ass subtitle file using Arad font (default AradFD-SemiBold).
 */
export function buildPersianAss(parsed, translatedMap, options = {}) {
  return buildLocalizedAss(parsed, translatedMap, { ...options, targetLang: 'fa' });
}

export function msToSrtTime(ms) {
  const safe = Math.max(0, Math.round(ms));
  const millis = safe % 1000;
  const totalSec = Math.floor(safe / 1000);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(millis, 3)}`;
}

/**
 * Build a universal UTF-8 BOM .srt subtitle for ANY supported language (fa, en, zh, ar, fr).
 */
export function buildLocalizedSrt(parsed, translatedMap, options = {}) {
  const settings = getSettings();
  const langInfo = getLanguageInfo(options.targetLang || settings.targetLang || 'fa');
  const fontInfo = getFontInfo(options.fontFile || settings.fontFile);
  const blocks = [];
  let seq = 1;

  for (const ev of parsed.events) {
    const translated = translatedMap.get(ev.id) ?? translatedMap.get(String(ev.id));
    const textToUse = translated != null && String(translated).trim() !== ''
      ? String(translated)
      : ev.plainText;

    const processed = processSubtitleText(textToUse, langInfo.code, {
      persianDigits: fontInfo.persianDigits,
    })
      .replace(/\{[^}]*\}/g, '')
      .replace(/\\N/g, '\r\n');

    blocks.push(
      `${seq++}\r\n${msToSrtTime(ev.startMs)} --> ${msToSrtTime(ev.endMs)}\r\n${processed}`
    );
  }

  return '\uFEFF' + blocks.join('\r\n\r\n') + '\r\n';
}

export function buildPersianSrt(parsed, translatedMap, options = {}) {
  return buildLocalizedSrt(parsed, translatedMap, { ...options, targetLang: 'fa' });
}

/**
 * Build a sleek Dual-Language (Target Language + English/Source) .ass subtitle.
 * Primary line sits above in crisp white; secondary line sits below in softer pale gold.
 */
export function buildDualAss(parsed, translatedMap, options = {}) {
  const settings = getSettings();
  const langInfo = getLanguageInfo(options.targetLang || settings.targetLang || 'fa');
  const fontInfo = getFontInfo(options.fontFile || settings.fontFile);
  const primaryFont = langInfo.code === 'zh'
    ? 'Microsoft YaHei'
    : (langInfo.code === 'fa' ? fontInfo.family : langInfo.preferredFont);
  const title = options.title || `SoftSubBot Dual Subtitle (${langInfo.code.toUpperCase()} + EN)`;
  const playResX = 1920;
  const playResY = 1080;

  const primarySize = Number(options.fontSize ?? settings.fontSize ?? 58) - 2;
  const secondarySize = Math.max(32, Math.round(primarySize * 0.68));
  const outline = Number(options.outlineSize ?? settings.outlineSize ?? 3.2);
  const shadow = Number(options.shadowSize ?? settings.shadowSize ?? 1.6);
  const primaryColor = options.primaryColor || settings.primaryColor || '&H00FFFFFF';
  const outlineColor = options.outlineColor || settings.outlineColor || '&H00000000';
  const backColor = options.backColor || settings.backColor || '&H78000000';

  const header = [
    '[Script Info]',
    `; Generated by SoftSubBot (Dual ${langInfo.name} + English)`,
    `Title: ${title}`,
    'ScriptType: v4.00+',
    `PlayResX: ${playResX}`,
    `PlayResY: ${playResY}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    'YCbCr Matrix: TV.709',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Primary,${primaryFont},${primarySize},${primaryColor},&H000000FF,${outlineColor},${backColor},0,0,0,0,100,100,0,0,1,${outline},${shadow},2,64,64,78,1`,
    `Style: English,${fontInfo.family},${secondarySize},&H00B8EAFF,&H000000FF,${outlineColor},${backColor},0,0,0,0,100,100,0,0,1,2.4,1.2,2,64,64,22,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const dialogueLines = [];
  for (const ev of parsed.events) {
    const translated = translatedMap.get(ev.id) ?? translatedMap.get(String(ev.id));
    const primaryRaw = translated != null && String(translated).trim() !== '' ? String(translated) : ev.plainText;
    const primaryProcessed = processSubtitleText(primaryRaw, langInfo.code, { persianDigits: fontInfo.persianDigits });
    const enClean = String(ev.plainText || '').replace(/\r\n/g, '\n').replace(/\n/g, '\\N').trim();
    const actorClean = String(ev.actor || '').replace(/,/g, ' ');

    dialogueLines.push(
      `Dialogue: 0,${ev.start},${ev.end},Primary,${actorClean},0,0,0,,${primaryProcessed}`
    );
    if (enClean && langInfo.code !== 'en') {
      dialogueLines.push(
        `Dialogue: 0,${ev.start},${ev.end},English,${actorClean},0,0,0,,${enClean}`
      );
    }
  }

  return [...header, ...dialogueLines, ''].join('\r\n');
}
