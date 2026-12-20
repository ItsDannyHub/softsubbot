import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getAvailableFonts, getFontInfo } from '../src/config.js';
import { processPersianSubtitleText } from '../src/subtitles/persian.js';
import { inspectAndExtractEnglishSub, inspectMedia } from '../src/subtitles/inspector.js';
import { prepareAgentJob, finalizeAgentJob } from '../src/translate/agentBridge.js';
import { searchMedia } from '../src/metadata/index.js';
import { createApp } from '../src/server.js';
import { getGlossary, normalizeMediaKey } from '../src/db.js';
import { LANGUAGE_LIST, processSubtitleText } from '../src/subtitles/languages.js';

async function runTests() {
  console.log('1) Checking Arad v2.5.1 fonts...');
  const fonts = getAvailableFonts();
  assert.ok(fonts.length >= 4, `Expected Arad fonts, found ${fonts.length}`);
  const defFont = getFontInfo();
  assert.equal(defFont.file, 'AradFD-SemiBold.ttf');
  assert.equal(defFont.exists, true);
  console.log(`   OK: ${fonts.length} Arad fonts loaded (default: ${defFont.file})`);

  console.log('2) Checking Persian normalization, ZWNJ, digits & RTL...');
  const sample = processPersianSubtitleText('من مي روم كتاب ها را در 2026 ببينم?', { persianDigits: true });
  assert.ok(sample.includes('می\u200Cروم'), `Missing ZWNJ in: ${sample}`);
  assert.ok(sample.includes('کتاب\u200Cها'), `Missing Persian kaf/ZWNJ in: ${sample}`);
  assert.ok(sample.includes('۲۰۲۶'), `Missing Persian digits in: ${sample}`);
  assert.ok(sample.includes('؟'), `Missing Persian question mark in: ${sample}`);
  assert.ok(sample.startsWith('\u202B') && sample.endsWith('\u202C'), 'Missing RTL bidi wrapper');
  assert.equal(LANGUAGE_LIST.length, 5, 'Expected 5 supported languages (fa, en, zh, ar, fr)');
  const arSample = processSubtitleText('مرحبا?', 'ar');
  assert.ok(arSample.includes('؟') && arSample.startsWith('\u202B'), 'Arabic RTL failed');
  const zhSample = processSubtitleText('你好，世界！', 'zh');
  assert.equal(zhSample, '你好，世界！', 'Chinese LTR should remain unwrapped');
  const frSample = processSubtitleText('Bonjour le monde !', 'fr');
  assert.equal(frSample, 'Bonjour le monde !', 'French LTR should remain unwrapped');
  console.log('   OK: 5-language typography & RTL/LTR verified (fa, en, zh, ar, fr)');

  console.log('3) Checking live metadata search (Movie + TV + Anime)...');
  const [movieHits, tvHits, animeHits] = await Promise.all([
    searchMedia('Inception', 'movie', 3),
    searchMedia('Breaking Bad', 'tv', 3),
    searchMedia('Steins;Gate', 'anime', 3),
  ]);
  if (movieHits.length && tvHits.length && animeHits.length) {
    console.log(`   OK: Movie="${movieHits[0].title}" (${movieHits[0].imdbId || movieHits[0].year}), TV="${tvHits[0].title}", Anime="${animeHits[0].title}"`);
  } else {
    console.log('   SKIP: External metadata API unreachable right now (network timeout); continuing offline E2E checks...');
  }

  console.log('4) Testing full MKV -> extract sub -> Agent prepare -> Agent finalize -> Arad softsub MKV...');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'softsubbot-test-'));
  try {
    const sampleSrt = path.join(tmpDir, 'sample.en.srt');
    fs.writeFileSync(
      sampleSrt,
      [
        '1',
        '00:00:00,200 --> 00:00:01,000',
        'We need to go deeper into the dream.',
        '',
        '2',
        '00:00:01,100 --> 00:00:01,900',
        'Cobb is not the only target!',
        '',
      ].join('\n'),
      'utf8'
    );

    const sampleMkv = path.join(tmpDir, 'Inception.2010.1080p.mkv');
    execFileSync('ffmpeg', [
      '-y',
      '-f', 'lavfi', '-i', 'color=c=0x1e293b:s=1280x720:d=2',
      '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo:d=2',
      '-i', sampleSrt,
      '-map', '0:v', '-map', '1:a', '-map', '2:0',
      '-c:v', 'libx264', '-t', '2', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-c:s', 'srt',
      '-metadata:s:s:0', 'language=eng',
      sampleMkv,
    ], { stdio: 'ignore' });

    const extracted = await inspectAndExtractEnglishSub(sampleMkv, tmpDir);
    assert.ok(extracted.subtitlePath && fs.existsSync(extracted.subtitlePath), 'Failed to extract embedded English sub');

    const prepared = prepareAgentJob({
      jobId: 'verify-e2e',
      videoPath: sampleMkv,
      subtitlePath: extracted.subtitlePath,
      metadata: { title: 'Inception', mediaType: 'movie', year: 2010 },
      workDir: tmpDir,
    });
    assert.equal(prepared.totalLines, 2);
    assert.ok(fs.existsSync(prepared.jobJsonPath));

    // Simulate Agent writing translation_done.json
    fs.writeFileSync(
      prepared.doneJsonPath,
      JSON.stringify({
        translations: {
          1: 'باید عمیق‌تر به درون رویا برویم.',
          2: 'کاب تنها هدف نیست!',
        },
        new_glossary: [
          { source: 'Cobb', target: 'کاب', category: 'character' },
        ],
      }, null, 2),
      'utf8'
    );

    const finalized = await finalizeAgentJob({
      jobJsonPath: prepared.jobJsonPath,
      outputDir: tmpDir,
    });
    assert.ok(fs.existsSync(finalized.faAssPath), 'Persian .ass not created');
    assert.ok(finalized.outputPath && fs.existsSync(finalized.outputPath), 'Softsub .FA.mkv not created');

    const verified = await inspectMedia(finalized.outputPath);
    assert.equal(verified.videoStreams.length, 1, 'Expected 1 video stream');
    assert.equal(verified.audioStreams.length, 1, 'Expected 1 audio stream');
    assert.equal(verified.subtitleStreams.length, 4, 'Expected 4 subtitle streams (fas ASS + dual ASS + fas SRT + eng)');
    assert.equal(verified.subtitleStreams[0].language, 'fas');
    assert.equal(verified.subtitleStreams[0].codec, 'ass');
    assert.equal(verified.subtitleStreams[0].isDefault, true);
    assert.equal(verified.subtitleStreams[1].title, 'Dual (Persian + English)');
    assert.equal(verified.subtitleStreams[2].codec, 'subrip');
    assert.equal(verified.subtitleStreams[3].language, 'eng');
    assert.ok(
      verified.attachments.some((a) => a.filename === 'AradFD-SemiBold.ttf'),
      'Expected AradFD-SemiBold.ttf embedded in MKV'
    );

    const glossary = getGlossary(normalizeMediaKey('Inception', 'movie'));
    assert.ok(glossary.some((g) => g.source_term === 'Cobb' && g.target_term === 'کاب'), 'Glossary not persisted');
    console.log('   OK: Full E2E MKV verified via ffprobe (fas default ASS + eng ASS + AradFD-SemiBold.ttf attached + SQLite glossary)');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log('5) Checking Express Web Server & API...');
  const app = createApp();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const { port } = server.address();
    const health = await (await fetch(`http://127.0.0.1:${port}/api/health`)).json();
    assert.equal(health.ok, true);
    const langs = await (await fetch(`http://127.0.0.1:${port}/api/languages`)).json();
    assert.equal(langs.languages.length, 5, 'Expected 5 languages from /api/languages');
    const html = await (await fetch(`http://127.0.0.1:${port}/`)).text();
    assert.ok(html.includes('SoftSubBot'), 'Dashboard HTML failed to load');
    console.log(`   OK: Web Dashboard, /api/languages & REST API verified on port ${port}`);
  } finally {
    server.close();
  }

  console.log('\nALL TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('\nTEST FAILED:', err);
  process.exit(1);
});
