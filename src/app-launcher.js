import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { SERVER_HOST, SERVER_PORT } from './config.js';
import { startServer } from './server.js';

function findAppBrowser() {
  if (process.platform === 'win32') {
    const candidates = [
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    ];
    for (const exe of candidates) {
      if (fs.existsSync(exe)) return exe;
    }
  } else if (process.platform === 'darwin') {
    const macCandidates = [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ];
    for (const exe of macCandidates) {
      if (fs.existsSync(exe)) return exe;
    }
  }
  return null;
}

function openWindow(url) {
  const browser = findAppBrowser();
  if (browser) {
    const child = spawn(browser, [`--app=${url}`, '--window-size=1280,820'], {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
    return;
  }

  // Fallback to system default browser
  if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  }
}

export async function launchStandaloneApp(port = SERVER_PORT, host = SERVER_HOST) {
  const url = `http://${host}:${port}`;
  startServer(port, host);
  await new Promise((r) => setTimeout(r, 400));
  console.log(`Opening SoftSubBot Standalone App at ${url} ...`);
  openWindow(url);
}

// Run directly when executed as `node src/app-launcher.js`
if (import.meta.url.endsWith(process.argv[1]?.replace(/\\/g, '/') || '')) {
  launchStandaloneApp();
}
