import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { DOWNLOADS_DIR } from '../config.js';

function sanitizeFilename(name) {
  return String(name || 'video.mkv')
    .replace(/[<>:"/\\|?*]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Download direct HTTP(S) MP4/MKV or HLS (.m3u8) stream without needing torrents.
 */
export async function downloadDirect(url, { jobId = 'manual', filename = null, onProgress = null } = {}) {
  const targetDir = path.join(DOWNLOADS_DIR, jobId);
  fs.mkdirSync(targetDir, { recursive: true });

  const isHls = /\.m3u8(\?|$)/i.test(url) || url.includes('m3u8');
  if (isHls) {
    const outName = sanitizeFilename(filename || 'stream.mkv').replace(/\.[^.]+$/, '') + '.mkv';
    const outPath = path.join(targetDir, outName);
    await new Promise((resolve, reject) => {
      const proc = spawn(
        'ffmpeg',
        ['-y', '-i', url, '-c', 'copy', '-bsf:a', 'aac_adtstoasc', outPath],
        { stdio: ['ignore', 'pipe', 'pipe'] }
      );
      let errBuf = '';
      proc.stderr.on('data', (chunk) => {
        errBuf += chunk.toString('utf8').slice(-400);
        if (onProgress) onProgress({ percent: 50, raw: 'Downloading HLS stream...' });
      });
      proc.on('error', reject);
      proc.on('close', (code) => {
        if (code === 0 && fs.existsSync(outPath)) resolve();
        else reject(new Error(`HLS ffmpeg download failed (code ${code}): ${errBuf}`));
      });
    });
    return { videoPath: outPath, downloadDir: targetDir };
  }

  // Standard direct HTTP file download
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 SoftSubBot/1.0' },
  });
  if (!res.ok) {
    throw new Error(`Direct download failed: HTTP ${res.status} ${res.statusText}`);
  }

  const totalBytes = Number(res.headers.get('content-length') || 0);
  const urlPath = new URL(url).pathname;
  const guessed = path.basename(urlPath) || 'video.mp4';
  const outName = sanitizeFilename(filename || (guessed.includes('.') ? guessed : `${guessed}.mp4`));
  const outPath = path.join(targetDir, outName);

  let downloaded = 0;
  const bodyStream = Readable.fromWeb(res.body);
  bodyStream.on('data', (chunk) => {
    downloaded += chunk.length;
    if (onProgress && totalBytes > 0) {
      const percent = Math.min(100, Math.round((downloaded / totalBytes) * 100));
      onProgress({ percent, downloadedBytes: downloaded, totalBytes });
    }
  });

  await pipeline(bodyStream, fs.createWriteStream(outPath));
  return { videoPath: outPath, downloadDir: targetDir };
}
