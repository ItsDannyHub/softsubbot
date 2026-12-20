import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { getFontInfo, getSettings } from './config.js';
import { inspectMedia } from './subtitles/inspector.js';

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
 * Losslessly mux original video + smart-ordered audio + 4 subtitle tracks:
 * Track 1 (default): Persian .ass (AradFD SemiBold)
 * Track 2: Dual Persian + English .ass
 * Track 3: Persian .srt (Smart TV / Windows Media Player / KMPlayer fallback)
 * Track 4: English subtitle
 * + embedded Arad .ttf font attachment.
 */
export async function muxSoftsubMkv({
  videoPath,
  persianAssPath,
  dualAssPath = null,
  persianSrtPath = null,
  englishSubPath = null,
  outputPath,
  fontFile = null,
  audioCompatMode = null,
}) {
  if (!fs.existsSync(videoPath)) throw new Error(`Video not found: ${videoPath}`);
  if (!fs.existsSync(persianAssPath)) throw new Error(`Persian ASS not found: ${persianAssPath}`);

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const settings = getSettings();
  const fontInfo = getFontInfo(fontFile);
  const compatMode = audioCompatMode || settings.audioCompatMode || 'copy';

  const sourceInfo = await inspectMedia(videoPath);
  const orderedAudio = orderAudioStreams(sourceInfo.audioStreams, settings.preferOriginalAudio !== false);

  const args = ['-y', '-i', videoPath, '-i', persianAssPath];
  const hasDualAss = Boolean(dualAssPath && fs.existsSync(dualAssPath));
  const hasPersianSrt = Boolean(persianSrtPath && fs.existsSync(persianSrtPath));
  const hasEnglish = Boolean(englishSubPath && fs.existsSync(englishSubPath));

  let inputIdx = 2;
  const dualInputIdx = hasDualAss ? inputIdx++ : null;
  const srtInputIdx = hasPersianSrt ? inputIdx++ : null;
  const engInputIdx = hasEnglish ? inputIdx++ : null;

  if (hasDualAss) args.push('-i', dualAssPath);
  if (hasPersianSrt) args.push('-i', persianSrtPath);
  if (hasEnglish) args.push('-i', englishSubPath);

  // Map primary video stream (skips MJPEG cover art!)
  args.push('-map', '0:v:0');

  // Map audio streams in smart priority order (eng/jpn first & default!)
  if (orderedAudio.length > 0) {
    for (const a of orderedAudio) {
      args.push('-map', `0:${a.index}`);
    }
  } else {
    args.push('-map', '0:a?');
  }

  // Map subtitle tracks in order
  args.push('-map', '1:0');
  if (hasDualAss) args.push('-map', `${dualInputIdx}:0`);
  if (hasPersianSrt) args.push('-map', `${srtInputIdx}:0`);
  if (hasEnglish) args.push('-map', `${engInputIdx}:0`);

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

  let subOutIdx = 0;

  // Track 1 (default): Persian ASS with embedded Arad font
  args.push(
    `-c:s:${subOutIdx}`, 'ass',
    `-metadata:s:s:${subOutIdx}`, 'language=fas',
    `-metadata:s:s:${subOutIdx}`, `title=Persian (${fontInfo.family})`,
    `-disposition:s:${subOutIdx}`, 'default'
  );
  subOutIdx++;

  // Track 2: Dual Persian + English ASS
  if (hasDualAss) {
    args.push(
      `-c:s:${subOutIdx}`, 'ass',
      `-metadata:s:s:${subOutIdx}`, 'language=fas',
      `-metadata:s:s:${subOutIdx}`, 'title=Dual (Persian + English)',
      `-disposition:s:${subOutIdx}`, '0'
    );
    subOutIdx++;
  }

  // Track 3: Persian SRT (Universal fallback for Smart TVs, Windows Media Player, KMPlayer)
  if (hasPersianSrt) {
    args.push(
      `-c:s:${subOutIdx}`, 'srt',
      `-metadata:s:s:${subOutIdx}`, 'language=fas',
      `-metadata:s:s:${subOutIdx}`, 'title=Persian (SRT - TV / Windows)',
      `-disposition:s:${subOutIdx}`, '0'
    );
    subOutIdx++;
  }

  // Track 4: Original English subtitle
  if (hasEnglish) {
    const isEngAss = /\.(ass|ssa)$/i.test(englishSubPath);
    args.push(
      `-c:s:${subOutIdx}`, isEngAss ? 'ass' : 'srt',
      `-metadata:s:s:${subOutIdx}`, 'language=eng',
      `-metadata:s:s:${subOutIdx}`, 'title=English',
      `-disposition:s:${subOutIdx}`, '0'
    );
  }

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
