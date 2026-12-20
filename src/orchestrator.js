import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { DOWNLOADS_DIR, getSettings } from './config.js';
import { createJob, getJob, updateJob } from './db.js';
import { parseMediaFilename, resolveMediaContext } from './metadata/index.js';
import { downloadTorrent } from './sources/torrent.js';
import { downloadDirect } from './sources/direct.js';
import { inspectAndExtractEnglishSub } from './subtitles/inspector.js';
import { findAndDownloadEnglishSub } from './subtitles/finder.js';
import { buildDualAss, buildPersianAss, buildPersianSrt, parseSubtitleFile } from './subtitles/ass.js';
import { translateParsedSubtitles } from './translate/pipeline.js';
import { finalizeAgentJob, prepareAgentJob } from './translate/agentBridge.js';
import { muxSoftsubMkv } from './muxer.js';

export const jobEvents = new EventEmitter();

function emitUpdate(job) {
  if (job) jobEvents.emit('job', job);
  return job;
}

function logJob(jobId, patch) {
  const updated = updateJob(jobId, patch);
  return emitUpdate(updated);
}

/**
 * Full end-to-end processing pipeline for any Movie, TV Series, or Anime.
 * Accepts a local video path, magnet/torrent URL, or direct HTTP/HLS URL.
 */
export async function runPipelineJob({
  input,
  title = null,
  mediaType = null,
  year = null,
  season = null,
  episode = null,
  imdbId = null,
  tmdbId = null,
  tvmazeId = null,
  anilistId = null,
  subtitlePath = null,
  provider = null,
  fontFile = null,
} = {}) {
  const settings = getSettings();
  const activeProvider = provider || settings.provider || 'agent';

  const isMagnetOrTorrent =
    typeof input === 'string' && (/^magnet:/i.test(input) || /\.torrent(\?|$)/i.test(input));
  const isHttpUrl =
    typeof input === 'string' && /^https?:\/\//i.test(input) && !isMagnetOrTorrent;
  const isLocalFile = typeof input === 'string' && !isMagnetOrTorrent && !isHttpUrl && fs.existsSync(input);

  const guessed = isLocalFile ? parseMediaFilename(input) : {};
  const finalTitle = title || guessed.title || 'Untitled Media';
  const finalType = mediaType || guessed.mediaType || 'movie';
  const finalSeason = season != null ? Number(season) : guessed.season ?? null;
  const finalEpisode = episode != null ? Number(episode) : guessed.episode ?? null;
  const finalYear = year != null ? Number(year) : guessed.year ?? null;

  const job = createJob({
    title: finalTitle,
    mediaType: finalType,
    season: finalSeason,
    episode: finalEpisode,
    provider: activeProvider,
    sourceUrl: isLocalFile ? null : input || null,
    videoPath: isLocalFile ? path.resolve(input) : null,
  });
  emitUpdate(job);

  const workDir = path.join(DOWNLOADS_DIR, job.id);
  fs.mkdirSync(workDir, { recursive: true });

  try {
    // Stage 1: Metadata Enrichment
    logJob(job.id, {
      status: 'running',
      stage: 'metadata',
      progress: 5,
      logMessage: `دریافت اطلاعات و کانتکست (${finalType}): ${finalTitle}`,
    });

    const metadata = await resolveMediaContext({
      title: finalTitle,
      mediaType: finalType,
      year: finalYear,
      season: finalSeason,
      episode: finalEpisode,
      imdbId,
      tmdbId,
      tvmazeId,
      anilistId,
    });
    logJob(job.id, { metadata, title: metadata.title || finalTitle, progress: 10 });

    // Stage 2: Download (if magnet/torrent or direct URL)
    let videoPath = isLocalFile ? path.resolve(input) : null;
    if (isMagnetOrTorrent) {
      logJob(job.id, {
        stage: 'downloading',
        progress: 12,
        logMessage: 'شروع دانلود تورنت با aria2c...',
      });
      const dl = await downloadTorrent(input, {
        jobId: job.id,
        onProgress: ({ percent, speed }) => {
          const mapped = 12 + Math.round(percent * 0.38);
          logJob(job.id, {
            progress: mapped,
            logMessage: speed ? `دانلود تورنت: ${percent}% (${speed})` : undefined,
          });
        },
      });
      videoPath = dl.videoPath;
      logJob(job.id, {
        videoPath,
        progress: 50,
        logMessage: `دانلود کامل شد: ${path.basename(videoPath)}`,
      });
    } else if (isHttpUrl) {
      logJob(job.id, {
        stage: 'downloading',
        progress: 12,
        logMessage: 'شروع دانلود مستقیم...',
      });
      const dl = await downloadDirect(input, {
        jobId: job.id,
        onProgress: ({ percent }) => {
          const mapped = 12 + Math.round((percent || 0) * 0.38);
          logJob(job.id, { progress: mapped });
        },
      });
      videoPath = dl.videoPath;
      logJob(job.id, {
        videoPath,
        progress: 50,
        logMessage: `دانلود مستقیم کامل شد: ${path.basename(videoPath)}`,
      });
    }

    // Stage 3: Inspect embedded subtitles or auto-find English subtitle
    let enSubPath = subtitlePath && fs.existsSync(subtitlePath) ? path.resolve(subtitlePath) : null;
    if (!enSubPath && videoPath) {
      logJob(job.id, {
        stage: 'subtitles',
        progress: 54,
        logMessage: 'بررسی زیرنویس انگلیسی داخلی با ffprobe/ffmpeg...',
      });
      const extracted = await inspectAndExtractEnglishSub(videoPath, workDir);
      if (extracted.subtitlePath) {
        enSubPath = extracted.subtitlePath;
        logJob(job.id, {
          enSubPath,
          progress: 60,
          logMessage: `زیرنویس انگلیسی داخلی استخراج شد: ${path.basename(enSubPath)}`,
        });
      }
    }

    if (!enSubPath) {
      logJob(job.id, {
        stage: 'subtitles',
        progress: 58,
        logMessage: 'زیرنویس داخلی یافت نشد؛ جستجوی خودکار زیرنویس انگلیسی...',
      });
      const baseName = videoPath
        ? path.basename(videoPath, path.extname(videoPath))
        : finalTitle;
      const found = await findAndDownloadEnglishSub(
        {
          query: metadata.title || finalTitle,
          imdbId: metadata.imdbId || imdbId,
          mediaType: metadata.mediaType || finalType,
          season: finalSeason,
          episode: finalEpisode,
        },
        workDir,
        baseName
      );
      if (!found.subtitlePath) {
        throw new Error('زیرنویس انگلیسی داخلی یا آنلاین پیدا نشد. لطفاً فایل .srt یا .ass را دستی انتخاب کنید.');
      }
      enSubPath = found.subtitlePath;
      logJob(job.id, {
        enSubPath,
        progress: 62,
        logMessage: `زیرنویس انگلیسی از ${found.candidate?.source || 'منبع آنلاین'} دانلود شد.`,
      });
    } else {
      logJob(job.id, { enSubPath, progress: 62 });
    }

    // Stage 4: Agent Mode vs Automated AI Translation
    if (activeProvider === 'agent') {
      const prepared = prepareAgentJob({
        jobId: job.id,
        videoPath,
        subtitlePath: enSubPath,
        metadata,
        workDir,
      });
      return logJob(job.id, {
        status: 'awaiting_agent',
        stage: 'awaiting_agent',
        progress: 70,
        agentJobPath: prepared.jobJsonPath,
        agentDonePath: prepared.doneJsonPath,
        logMessage: `آماده برای ترجمه توسط ایجنت (${prepared.totalLines} خط): ${prepared.jobJsonPath}`,
      });
    }

    logJob(job.id, {
      stage: 'translating',
      progress: 65,
      logMessage: `شروع ترجمه هوشمند فارسی با ${activeProvider}...`,
    });

    const parsed = parseSubtitleFile(enSubPath);
    const translatedMap = await translateParsedSubtitles(parsed, {
      metadata,
      provider: activeProvider,
      onProgress: ({ completed, total, percent }) => {
        const mapped = 65 + Math.round(percent * 0.25);
        logJob(job.id, {
          progress: mapped,
          logMessage: `ترجمه: ${completed}/${total} خط (${percent}%)`,
        });
      },
    });

    // Stage 5: Build Arad-styled .fa.ass
    const outDir = settings.outputDir;
    fs.mkdirSync(outDir, { recursive: true });
    const baseName = videoPath
      ? path.basename(videoPath, path.extname(videoPath))
      : path.basename(enSubPath, path.extname(enSubPath)).replace(/\.en$/i, '');

    const faAssPath = path.join(outDir, `${baseName}.fa.ass`);
    const dualAssPath = path.join(outDir, `${baseName}.dual.ass`);
    const faSrtPath = path.join(outDir, `${baseName}.fa.srt`);
    const assContent = buildPersianAss(parsed, translatedMap, {
      title: metadata.title || finalTitle,
      fontFile: fontFile || settings.fontFile,
    });
    const dualContent = buildDualAss(parsed, translatedMap, {
      title: `${metadata.title || finalTitle} (FA+EN)`,
      fontFile: fontFile || settings.fontFile,
    });
    const srtContent = buildPersianSrt(parsed, translatedMap, {
      fontFile: fontFile || settings.fontFile,
    });
    fs.writeFileSync(faAssPath, assContent, 'utf8');
    fs.writeFileSync(dualAssPath, dualContent, 'utf8');
    fs.writeFileSync(faSrtPath, srtContent, 'utf8');
    logJob(job.id, {
      faSubPath: faAssPath,
      stage: 'muxing',
      progress: 92,
      logMessage: `فایل‌های زیرنویس فارسی و دوزبانه ساخته شدند: ${path.basename(faAssPath)}`,
    });

    // Stage 6: Lossless MKV Softsub Muxing
    let outputPath = null;
    if (videoPath && fs.existsSync(videoPath)) {
      const outMkvPath = path.join(outDir, `${baseName}.FA.mkv`);
      const muxRes = await muxSoftsubMkv({
        videoPath,
        persianAssPath: faAssPath,
        dualAssPath,
        persianSrtPath: faSrtPath,
        englishSubPath: settings.keepEnglishTrack ? enSubPath : null,
        outputPath: outMkvPath,
        fontFile: fontFile || settings.fontFile,
      });
      outputPath = muxRes.outputPath;
      logJob(job.id, {
        outputPath,
        status: 'completed',
        stage: 'done',
        progress: 100,
        logMessage: `خروجی سافت‌ساب MKV آماده شد: ${path.basename(outputPath)} (فونت ${muxRes.fontAttached} ضمیمه شد)`,
      });
    } else {
      logJob(job.id, {
        status: 'completed',
        stage: 'done',
        progress: 100,
        logMessage: `زیرنویس فارسی آماده شد: ${path.basename(faAssPath)}`,
      });
    }

    return getJob(job.id);
  } catch (err) {
    return logJob(job.id, {
      status: 'failed',
      stage: 'error',
      error: err.message,
      logMessage: `خطا: ${err.message}`,
    });
  }
}

export async function runFolderBatch({
  folderPath,
  title = null,
  mediaType = 'tv',
  imdbId = null,
  provider = null,
  fontFile = null,
} = {}) {
  if (!folderPath || !fs.existsSync(folderPath)) {
    throw new Error(`Folder not found: ${folderPath}`);
  }
  const videoExts = new Set(['.mkv', '.mp4', '.avi', '.mov', '.webm', '.m4v']);
  const files = fs
    .readdirSync(folderPath)
    .filter((f) => videoExts.has(path.extname(f).toLowerCase()) && !/\.FA\.mkv$/i.test(f))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .map((f) => path.join(folderPath, f));

  if (files.length === 0) {
    throw new Error(`No video files found in ${folderPath}`);
  }

  const results = [];
  for (const filePath of files) {
    const guessed = parseMediaFilename(filePath);
    const job = await runPipelineJob({
      input: filePath,
      title: title || guessed.title,
      mediaType: mediaType || guessed.mediaType,
      season: guessed.season,
      episode: guessed.episode,
      imdbId,
      provider,
      fontFile,
    });
    results.push(job);
  }
  return results;
}

export async function finalizeJobFromAgent(jobId, { doneJsonPath = null, fontFile = null } = {}) {
  const job = getJob(jobId);
  if (!job) throw new Error(`Job not found: ${jobId}`);
  if (!job.agentJobPath) throw new Error(`Job ${jobId} has no translation_job.json`);

  logJob(job.id, {
    status: 'running',
    stage: 'muxing',
    progress: 85,
    logMessage: 'دریافت ترجمه ایجنت و ساخت خروجی ASS و MKV سافت‌ساب...',
  });

  try {
    const res = await finalizeAgentJob({
      jobJsonPath: job.agentJobPath,
      doneJsonPath: doneJsonPath || job.agentDonePath,
      fontFile,
    });
    return logJob(job.id, {
      status: 'completed',
      stage: 'done',
      progress: 100,
      faSubPath: res.faAssPath,
      outputPath: res.outputPath,
      logMessage: res.outputPath
        ? `خروجی سافت‌ساب MKV آماده شد: ${path.basename(res.outputPath)} (${res.translatedCount}/${res.totalLines} خط)`
        : `زیرنویس فارسی آماده شد: ${path.basename(res.faAssPath)} (${res.translatedCount}/${res.totalLines} خط)`,
    });
  } catch (err) {
    return logJob(job.id, {
      status: 'failed',
      stage: 'error',
      error: err.message,
      logMessage: `خطا در نهایی‌سازی ایجنت: ${err.message}`,
    });
  }
}
