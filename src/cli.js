#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { DOWNLOADS_DIR, getAvailableFonts, getSettings, OUTPUT_DIR } from './config.js';
import { searchMedia, resolveMediaContext, parseMediaFilename } from './metadata/index.js';
import { searchReleases } from './sources/index.js';
import { downloadTorrent } from './sources/torrent.js';
import { downloadDirect } from './sources/direct.js';
import { inspectMedia, inspectAndExtractEnglishSub } from './subtitles/inspector.js';
import { findAndDownloadEnglishSub } from './subtitles/finder.js';
import { prepareAgentJob, finalizeAgentJob } from './translate/agentBridge.js';
import { muxSoftsubMkv } from './muxer.js';
import { runFolderBatch, runPipelineJob } from './orchestrator.js';
import { startServer } from './server.js';

function parseArgs(argv) {
  const args = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok.startsWith('--')) {
      const key = tok.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      args.push(tok);
    }
  }
  return { command: args[0], positional: args.slice(1), flags };
}

function printHelp() {
  console.log(`
SoftSubBot CLI — Universal Movie, TV Series & Anime Downloader + Persian Softsub Builder

Usage:
  node src/cli.js search <query> [--type movie|tv|anime|all]
  node src/cli.js releases <query> [--type movie|tv|anime] [--imdb tt...] [--season N] [--episode N]
  node src/cli.js download <magnet-or-url> [--id jobId]
  node src/cli.js inspect <videoPath>
  node src/cli.js find-sub --title <title> [--imdb tt...] [--type movie|tv|anime] [--season N] [--episode N] [--out dir]
  node src/cli.js process <localVideo|magnet|url> [--title ...] [--type movie|tv|anime] [--season N] [--episode N] [--sub en.srt] [--lang fa|en|zh|ar|fr] [--langs fa,ar,fr] [--provider agent|gemini|openai|openrouter|deepseek|ollama|google] [--font AradFD-SemiBold.ttf]
  node src/cli.js process-folder <folderPath> [--title ...] [--type tv|anime|movie] [--imdb tt...] [--lang fa|en|zh|ar|fr] [--langs fa,ar,fr] [--provider gemini|google|agent] [--font AradFD-SemiBold.ttf]
  node src/cli.js app [--port 3456]
  node src/cli.js agent-prepare <videoOrSubPath> [--title ...] [--type movie|tv|anime] [--season N] [--episode N] [--sub en.srt]
  node src/cli.js agent-finalize <translation_job.json> [--done translation_done.json] [--font AradFD-SemiBold.ttf]
  node src/cli.js mux <videoPath> <fa.ass> [--en en.srt] [--out output.FA.mkv] [--font AradFD-SemiBold.ttf]
  node src/cli.js fonts
  node src/cli.js serve [--port 3456]
`);
}

async function main() {
  const { command, positional, flags } = parseArgs(process.argv.slice(2));

  if (!command || command === 'help' || flags.help) {
    printHelp();
    return;
  }

  switch (command) {
    case 'search': {
      const query = positional.join(' ');
      if (!query) throw new Error('Query is required');
      const results = await searchMedia(query, flags.type || 'all');
      console.log(JSON.stringify(results, null, 2));
      break;
    }

    case 'releases': {
      const query = positional.join(' ');
      const results = await searchReleases({
        query,
        mediaType: flags.type || 'movie',
        imdbId: flags.imdb || null,
        season: flags.season ? Number(flags.season) : null,
        episode: flags.episode ? Number(flags.episode) : null,
        preferredResolution: flags.res || null,
      });
      console.log(JSON.stringify(results, null, 2));
      break;
    }

    case 'download': {
      const target = positional[0];
      if (!target) throw new Error('Magnet or URL is required');
      const jobId = flags.id || `dl-${Date.now()}`;
      const isTorrent = /^magnet:/i.test(target) || /\.torrent(\?|$)/i.test(target);
      const res = isTorrent
        ? await downloadTorrent(target, {
            jobId,
            onProgress: ({ percent, speed }) => process.stderr.write(`\rDownloading: ${percent}% ${speed || ''}   `),
          })
        : await downloadDirect(target, {
            jobId,
            onProgress: ({ percent }) => process.stderr.write(`\rDownloading: ${percent}%   `),
          });
      process.stderr.write('\n');
      console.log(JSON.stringify(res, null, 2));
      break;
    }

    case 'inspect': {
      const videoPath = positional[0];
      if (!videoPath) throw new Error('Video path is required');
      const info = await inspectMedia(videoPath);
      console.log(JSON.stringify(info, null, 2));
      break;
    }

    case 'find-sub': {
      const outDir = flags.out || DOWNLOADS_DIR;
      const res = await findAndDownloadEnglishSub(
        {
          query: flags.title || positional.join(' '),
          imdbId: flags.imdb || null,
          mediaType: flags.type || 'movie',
          season: flags.season ? Number(flags.season) : null,
          episode: flags.episode ? Number(flags.episode) : null,
        },
        outDir,
        flags.title || 'subtitle'
      );
      console.log(JSON.stringify(res, null, 2));
      break;
    }

    case 'process': {
      const input = positional[0];
      if (!input) throw new Error('Input video path, magnet, or URL is required');
      const job = await runPipelineJob({
        input,
        title: flags.title || null,
        mediaType: flags.type || null,
        year: flags.year ? Number(flags.year) : null,
        season: flags.season ? Number(flags.season) : null,
        episode: flags.episode ? Number(flags.episode) : null,
        imdbId: flags.imdb || null,
        subtitlePath: flags.sub || null,
        provider: flags.provider || null,
        fontFile: flags.font || null,
        targetLang: flags.lang || null,
        targetLanguages: flags.langs || null,
      });
      console.log(JSON.stringify(job, null, 2));
      break;
    }

    case 'process-folder': {
      const folderPath = positional[0];
      if (!folderPath) throw new Error('Folder path is required');
      const jobs = await runFolderBatch({
        folderPath,
        title: flags.title || null,
        mediaType: flags.type || 'tv',
        imdbId: flags.imdb || null,
        provider: flags.provider || null,
        fontFile: flags.font || null,
        targetLang: flags.lang || null,
        targetLanguages: flags.langs || null,
      });
      console.log(JSON.stringify(jobs, null, 2));
      break;
    }

    case 'app': {
      const { launchStandaloneApp } = await import('./app-launcher.js');
      await launchStandaloneApp(flags.port ? Number(flags.port) : undefined);
      break;
    }

    case 'agent-prepare': {
      const target = positional[0];
      if (!target || !fs.existsSync(target)) throw new Error('Existing video or subtitle file path is required');
      const isSub = /\.(srt|ass|ssa)$/i.test(target);
      const guessed = parseMediaFilename(target);
      const metadata = await resolveMediaContext({
        title: flags.title || guessed.title,
        mediaType: flags.type || guessed.mediaType,
        year: flags.year ? Number(flags.year) : guessed.year,
        season: flags.season ? Number(flags.season) : guessed.season,
        episode: flags.episode ? Number(flags.episode) : guessed.episode,
        imdbId: flags.imdb || null,
      });

      let videoPath = isSub ? null : path.resolve(target);
      let subtitlePath = isSub ? path.resolve(target) : (flags.sub ? path.resolve(flags.sub) : null);
      const workDir = path.join(DOWNLOADS_DIR, `agent-${Date.now()}`);
      fs.mkdirSync(workDir, { recursive: true });

      if (!subtitlePath && videoPath) {
        const ext = await inspectAndExtractEnglishSub(videoPath, workDir);
        subtitlePath = ext.subtitlePath;
      }
      if (!subtitlePath) {
        const found = await findAndDownloadEnglishSub(
          {
            query: metadata.title,
            imdbId: metadata.imdbId,
            mediaType: metadata.mediaType,
            season: metadata.season,
            episode: metadata.episode,
          },
          workDir,
          metadata.title
        );
        subtitlePath = found.subtitlePath;
      }
      if (!subtitlePath) throw new Error('No English subtitle found. Pass --sub <path>');

      const prepared = prepareAgentJob({
        jobId: path.basename(workDir),
        videoPath,
        subtitlePath,
        metadata,
        workDir,
      });
      console.log(JSON.stringify(prepared, null, 2));
      break;
    }

    case 'agent-finalize': {
      const jobJsonPath = positional[0];
      if (!jobJsonPath) throw new Error('Path to translation_job.json is required');
      const res = await finalizeAgentJob({
        jobJsonPath,
        doneJsonPath: flags.done || null,
        outputDir: flags.out || OUTPUT_DIR,
        fontFile: flags.font || null,
      });
      console.log(JSON.stringify(res, null, 2));
      break;
    }

    case 'mux': {
      const [videoPath, faAssPath] = positional;
      if (!videoPath || !faAssPath) throw new Error('Usage: mux <videoPath> <fa.ass>');
      const base = path.basename(videoPath, path.extname(videoPath));
      const outPath = flags.out || path.join(getSettings().outputDir, `${base}.FA.mkv`);
      const res = await muxSoftsubMkv({
        videoPath,
        persianAssPath: faAssPath,
        englishSubPath: flags.en || null,
        outputPath: outPath,
        fontFile: flags.font || null,
      });
      console.log(JSON.stringify(res, null, 2));
      break;
    }

    case 'fonts': {
      console.log(JSON.stringify(getAvailableFonts(), null, 2));
      break;
    }

    case 'serve': {
      startServer(flags.port ? Number(flags.port) : undefined);
      break;
    }

    default:
      printHelp();
      process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
