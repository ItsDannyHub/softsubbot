import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const TEXT_SUB_CODECS = new Set(['ass', 'ssa', 'subrip', 'srt', 'webvtt', 'mov_text', 'text']);

function runExec(bin, args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (c) => (stdout += c.toString('utf8')));
    proc.stderr.on('data', (c) => (stderr += c.toString('utf8')));
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${bin} exited with code ${code}: ${stderr.slice(-500)}`));
    });
  });
}

export async function inspectMedia(videoPath) {
  if (!fs.existsSync(videoPath)) {
    throw new Error(`Video file not found: ${videoPath}`);
  }
  const { stdout } = await runExec('ffprobe', [
    '-v', 'quiet',
    '-print_format', 'json',
    '-show_format',
    '-show_streams',
    videoPath,
  ]);
  const data = JSON.parse(stdout);
  const streams = data.streams || [];

  const videoStreams = [];
  const audioStreams = [];
  const subtitleStreams = [];
  const attachments = [];

  let subRelIndex = 0;
  for (const s of streams) {
    const tags = s.tags || {};
    const lang = (tags.language || tags.LANGUAGE || '').toLowerCase();
    const title = tags.title || tags.TITLE || '';
    const disposition = s.disposition || {};

    if (s.codec_type === 'video') {
      videoStreams.push({
        index: s.index,
        codec: s.codec_name,
        width: s.width,
        height: s.height,
        fps: s.r_frame_rate,
      });
    } else if (s.codec_type === 'audio') {
      audioStreams.push({
        index: s.index,
        codec: s.codec_name,
        language: lang || 'und',
        title,
        channels: s.channels,
        isDefault: Boolean(disposition.default),
      });
    } else if (s.codec_type === 'subtitle') {
      subtitleStreams.push({
        index: s.index,
        subIndex: subRelIndex++,
        codec: s.codec_name,
        language: lang || 'und',
        title,
        isDefault: Boolean(disposition.default),
        isForced: Boolean(disposition.forced),
        isText: TEXT_SUB_CODECS.has((s.codec_name || '').toLowerCase()),
      });
    } else if (s.codec_type === 'attachment') {
      attachments.push({
        index: s.index,
        filename: tags.filename || '',
        mimetype: tags.mimetype || '',
      });
    }
  }

  return {
    path: videoPath,
    duration: Number(data.format?.duration || 0),
    sizeBytes: Number(data.format?.size || 0),
    formatName: data.format?.format_name || '',
    videoStreams,
    audioStreams,
    subtitleStreams,
    attachments,
  };
}

export function pickBestEnglishSubtitle(subtitleStreams = []) {
  const textSubs = subtitleStreams.filter((s) => s.isText);
  if (textSubs.length === 0) return null;

  const scoreTrack = (s) => {
    let score = 0;
    const lang = (s.language || '').toLowerCase();
    const title = (s.title || '').toLowerCase();

    if (['eng', 'en', 'english'].includes(lang)) score += 100;
    else if (lang === 'und' && /eng|english/i.test(title)) score += 80;
    else if (lang === 'und') score += 20;
    else return -100;

    if (s.codec === 'ass' || s.codec === 'ssa') score += 15;
    if (s.codec === 'subrip' || s.codec === 'srt') score += 12;
    if (s.isDefault) score += 8;
    if (s.isForced || /forced|signs|songs/i.test(title)) score -= 50;
    if (/sdh|cc|hearing/i.test(title)) score -= 8;
    if (/full|dialogue|normal|retail/i.test(title)) score += 10;

    return score;
  };

  const ranked = textSubs
    .map((s) => ({ track: s, score: scoreTrack(s) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score);

  return ranked[0]?.track || null;
}

export async function extractSubtitle(videoPath, track, outputDir = null) {
  const dir = outputDir || path.dirname(videoPath);
  fs.mkdirSync(dir, { recursive: true });

  const base = path.basename(videoPath, path.extname(videoPath));
  const isAss = track.codec === 'ass' || track.codec === 'ssa';
  const ext = isAss ? '.ass' : '.srt';
  const outPath = path.join(dir, `${base}.en${ext}`);

  const args = [
    '-y',
    '-i', videoPath,
    '-map', `0:${track.index}`,
    '-c:s', isAss ? 'ass' : 'srt',
    outPath,
  ];

  await runExec('ffmpeg', args);
  if (!fs.existsSync(outPath) || fs.statSync(outPath).size === 0) {
    throw new Error('Extracted subtitle file is empty');
  }
  return outPath;
}

export async function inspectAndExtractEnglishSub(videoPath, outputDir = null) {
  const info = await inspectMedia(videoPath);
  const track = pickBestEnglishSubtitle(info.subtitleStreams);
  if (!track) {
    return { info, track: null, subtitlePath: null };
  }
  const subtitlePath = await extractSubtitle(videoPath, track, outputDir);
  return { info, track, subtitlePath };
}
