import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DOWNLOADS_DIR } from '../config.js';

const VIDEO_EXTS = new Set(['.mkv', '.mp4', '.avi', '.mov', '.webm', '.m4v', '.ts']);

export function resolveAria2Bin() {
  if (process.platform === 'win32') {
    const wingetLink = path.join(
      process.env.LOCALAPPDATA || '',
      'Microsoft',
      'WinGet',
      'Links',
      'aria2c.exe'
    );
    if (fs.existsSync(wingetLink)) return wingetLink;
  }
  return 'aria2c';
}

function findLargestVideo(dir) {
  let best = null;
  function walk(current) {
    if (!fs.existsSync(current)) return;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (VIDEO_EXTS.has(path.extname(entry.name).toLowerCase())) {
        const stat = fs.statSync(full);
        if (!best || stat.size > best.size) {
          best = { path: full, size: stat.size };
        }
      }
    }
  }
  walk(dir);
  return best?.path || null;
}

export async function downloadTorrent(magnetOrTorrent, { jobId = 'manual', onProgress = null } = {}) {
  const targetDir = path.join(DOWNLOADS_DIR, jobId);
  fs.mkdirSync(targetDir, { recursive: true });

  const aria2 = resolveAria2Bin();
  const args = [
    '--dir', targetDir,
    '--seed-time=0',
    '--bt-stop-timeout=300',
    '--max-connection-per-server=8',
    '--split=8',
    '--file-allocation=none',
    '--summary-interval=2',
    '--follow-torrent=true',
    magnetOrTorrent,
  ];

  return new Promise((resolve, reject) => {
    const proc = spawn(aria2, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let lastStderr = '';

    const parseOutput = (chunk) => {
      const text = chunk.toString('utf8');
      const pctMatch = text.match(/\((\d{1,3})%\)/);
      const speedMatch = text.match(/DL:([^\s\]]+)/);
      if (pctMatch && onProgress) {
        onProgress({
          percent: Number(pctMatch[1]),
          speed: speedMatch ? speedMatch[1] : '',
          raw: text.trim().split('\n').pop(),
        });
      }
    };

    proc.stdout.on('data', parseOutput);
    proc.stderr.on('data', (chunk) => {
      lastStderr = chunk.toString('utf8');
      parseOutput(chunk);
    });

    proc.on('error', (err) => {
      reject(new Error(`aria2c failed to start (${aria2}): ${err.message}`));
    });

    proc.on('close', (code) => {
      const videoPath = findLargestVideo(targetDir);
      if (videoPath) {
        resolve({ videoPath, downloadDir: targetDir });
      } else if (code !== 0) {
        reject(new Error(`aria2c exited with code ${code}: ${lastStderr.slice(0, 400)}`));
      } else {
        reject(new Error(`Download finished but no video file found in ${targetDir}`));
      }
    });
  });
}
