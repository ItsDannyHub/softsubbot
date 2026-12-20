import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { getFontInfo, getSettings } from './config.js';
import { inspectMedia } from './subtitles/inspector.js';
import { getLanguageInfo } from './subtitles/languages.js';

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    proc.stderr.on('data', (c) => (stderr += c.toString('utf8')));
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) resolve(stderr);
      else reject(new Error(`ffmpeg mux failed (code ${code}): ${stderr.slice(-700)}`));
    });
  });
}

function orderAudioStreams(audioStreams = [], preferOriginalAudio = true) {
  if (!preferOriginalAudio || audioStreams.length <= 1) return audioStreams;
  const priority = (lang) => {
    const l = String(lang || '').toLowerCase();
    if (['eng', 'en'].includes(l)) return 100;
    if (['jpn', 'ja', 'jap'].includes(l)) return 95;
    if (['kor', 'ko'].includes(l)) return 85;
    if (['und', ''].includes(l)) return 50;
    return 10; // dubbed languages like por/spa/rus go after original
  };
  return [...audioStreams].sort((a, b) => priority(b.language) - priority(a.language));
}

/**
 * Losslessly mux original video + smart-ordered audio + arbitrary subtitle tracks
 * (supports all 5 languages: fa/fas, en/eng, zh/zho, ar/ara, fr/fra) + embedded Arad .ttf font.
 *
 * Accepts either:
 *  - `subtitleTracks`: [{ path, language, title, codec, isDefault }]
 *  - Or legacy named props: `persianAssPath`, `dualAssPath`, `persianSrtPath`, `englishSubPath`
 */
export async function muxSoftsubMkv({
  videoPath,
  subtitleTracks = null,
  persianAssPath = null,
  dualAssPath = null,
  persianSrtPath = null,
  englishSubPath = null,
  targetLang = 'fa',
  outputPath,
  fontFile = null,
  audioCompatMode = null,
}) {
  if (!fs.existsSync(videoPath)) throw new Error(`Video not found: ${videoPath}`);

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const settings = getSettings();
  const fontInfo = getFontInfo(fontFile);
  const compatMode = audioCompatMode || settings.audioCompatMode || 'copy';
  const primaryLang = getLanguageInfo(targetLang);

  // Build normalized track list
  let tracks = [];
  if (Array.isArray(subtitleTracks) && subtitleTracks.length > 0) {
    tracks = subtitleTracks
      .filter((t) => t && t.path && fs.existsSync(t.path))
      .map((t, idx) => {
        const lInfo = getLanguageInfo(t.language || 'fa');
        const extCodec = /\.(ass|ssa)$/i.test(t.path) ? 'ass' : 'srt';
        return {
          path: t.path,
          language: lInfo.iso639_2,
          title: t.title || lInfo.name,
          codec: t.codec || extCodec,
          isDefault: t.isDefault ?? idx === 0,
        };
      });
  } else {
    if (persianAssPath && fs.existsSync(persianAssPath)) {
      tracks.push({
        path: persianAssPath,
        language: primaryLang.iso639_2,
        title: primaryLang.code === 'fa' ? `Persian (${fontInfo.family})` : primaryLang.name,
        codec: 'ass',
        isDefault: true,
      });
    }
    if (dualAssPath && fs.existsSync(dualAssPath)) {
      tracks.push({
        path: dualAssPath,
        language: primaryLang.iso639_2,
        title: `Dual (${primaryLang.name} + English)`,
        codec: 'ass',
        isDefault: false,
      });
    }
    if (persianSrtPath && fs.existsSync(persianSrtPath)) {
      tracks.push({
        path: persianSrtPath,
        language: primaryLang.iso639_2,
        title: `${primaryLang.name} (SRT - TV / Windows)`,
        codec: 'srt',
        isDefault: tracks.length === 0,
      });
    }
    if (englishSubPath && fs.existsSync(englishSubPath)) {
      const isEngAss = /\.(ass|ssa)$/i.test(englishSubPath);
      tracks.push({
        path: englishSubPath,
        language: 'eng',
        title: 'English',
        codec: isEngAss ? 'ass' : 'srt',
        isDefault: false,
      });
    }
  }

  if (tracks.length === 0) {
    throw new Error('No valid subtitle tracks found to mux');
  }

  const sourceInfo = await inspectMedia(videoPath);
  const orderedAudio = orderAudioStreams(sourceInfo.audioStreams, settings.preferOriginalAudio !== false);

  const args = ['-y', '-i', videoPath];
  for (const t of tracks) {
    args.push('-i', t.path);
  }

  // Map primary video stream (skips MJPEG cover art)
  args.push('-map', '0:v:0');

  // Map audio streams in smart priority order (eng/jpn first & default)
  if (orderedAudio.length > 0) {
    for (const a of orderedAudio) {
      args.push('-map', `0:${a.index}`);
    }
  } else {
    args.push('-map', '0:a?');
  }

  // Map subtitle tracks in order
  tracks.forEach((_, idx) => {
    args.push('-map', `${idx + 1}:0`);
  });

  // Lossless video copy
  args.push('-c:v', 'copy');

  // Audio codec: lossless copy OR universal AAC Stereo 192k
  if (compatMode === 'aac-stereo') {
    args.push('-c:a', 'aac', '-ac', '2', '-b:a', '192k');
  } else {
    args.push('-c:a', 'copy');
  }

  // Set default disposition on first (preferred) audio track
  if (orderedAudio.length > 0) {
    orderedAudio.forEach((_, idx) => {
      args.push(`-disposition:a:${idx}`, idx === 0 ? 'default' : '0');
    });
  }

  // Per-track subtitle codecs & metadata
  tracks.forEach((t, idx) => {
    args.push(
      `-c:s:${idx}`, t.codec,
      `-metadata:s:s:${idx}`, `language=${t.language}`,
      `-metadata:s:s:${idx}`, `title=${t.title}`,
      `-disposition:s:${idx}`, t.isDefault ? 'default' : '0'
    );
  });

  // Attach Arad TTF font directly inside MKV so players render it without OS installation
  if (fontInfo.exists && fs.existsSync(fontInfo.path)) {
    args.push(
      '-attach', fontInfo.path,
      '-metadata:s:t:0', 'mimetype=application/x-truetype-font',
      '-metadata:s:t:0', `filename=${fontInfo.file}`
    );
  }

  args.push(outputPath);

  await runFfmpeg(args);

  const verification = await inspectMedia(outputPath);
  return {
    outputPath,
    fontAttached: fontInfo.exists ? fontInfo.file : null,
    verification,
  };
}
