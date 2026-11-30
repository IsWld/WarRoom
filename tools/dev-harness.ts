/**
 * Development harness for the client when Vite is not available (for example in sandboxes
 * without registry access). It bundles client/src with esbuild, emulating Vite's
 * `import.meta.glob` for content files, serves the result with a tiny HTTP server and can take
 * Playwright screenshots of the map.
 *
 *   node tools/dev-harness.ts serve [port]          # build and serve at http://localhost:port
 *   node tools/dev-harness.ts shots [out-folder]    # build, serve on a free port, screenshot
 *
 * Paths to esbuild, Playwright and Chrome can be overridden with the ESBUILD_PATH,
 * PLAYWRIGHT_PATH and CHROME_PATH environment variables. Neither tool is a project
 * dependency; production builds use Vite (`npm run build`).
 */
import { readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLIENT_SRC = join(ROOT, 'client', 'src');
const require = createRequire(import.meta.url);

const ESBUILD_PATH = process.env.ESBUILD_PATH ?? '/opt/npm-tools/node_modules/esbuild';
const PLAYWRIGHT_PATH =
  process.env.PLAYWRIGHT_PATH ?? '/home/claude/.npm-global/lib/node_modules/playwright';
const CHROME_PATH = process.env.CHROME_PATH ?? '/usr/bin/google-chrome';

// Minimal shapes of the external APIs used here (they are not project dependencies).
interface EsbuildPluginBuild {
  onLoad(
    options: { filter: RegExp },
    callback: (args: { path: string }) => { contents: string; loader: string } | undefined,
  ): void;
}
interface Esbuild {
  build(options: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }>;
}
interface PwPage {
  goto(url: string): Promise<unknown>;
  waitForFunction(fn: string, arg?: unknown, opts?: { timeout: number }): Promise<unknown>;
  evaluate<T>(fn: string): Promise<T>;
  screenshot(opts: { path: string }): Promise<unknown>;
  on(event: string, cb: (msg: { type(): string; text(): string }) => void): void;
  mouse: {
    move(x: number, y: number): Promise<void>;
    click(x: number, y: number, opts?: { button: string }): Promise<void>;
  };
  keyboard: { press(key: string): Promise<void>; type(text: string): Promise<void> };
  waitForTimeout(ms: number): Promise<void>;
  selectOption(selector: string, value: string): Promise<unknown>;
  click(selector: string): Promise<void>;
  textContent(selector: string): Promise<string | null>;
}
interface PwBrowser {
  newPage(opts: Record<string, unknown>): Promise<PwPage>;
  close(): Promise<void>;
}
interface Playwright {
  chromium: { launch(opts: Record<string, unknown>): Promise<PwBrowser> };
}

/** Converts a Vite glob like '../../content/core/**\/*.{json,yaml}' to a RegExp on paths. */
function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i]!;
    if (ch === '*' && glob[i + 1] === '*') {
      re += '(?:.*/)?';
      i += glob[i + 2] === '/' ? 2 : 1;
    } else if (ch === '*') re += '[^/]*';
    else if (ch === '{') {
      const end = glob.indexOf('}', i);
      re += `(?:${glob
        .slice(i + 1, end)
        .split(',')
        .map(escape)
        .join('|')})`;
      i = end;
    } else re += escape(ch);
  }
  return new RegExp(`^${re}$`);
}

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}

function walk(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map((entry) => join(dir, entry))
    .filter((path) => statSync(path).isFile());
}

/** Replaces each import.meta.glob(...) call in a client module with a literal object. */
function expandGlobs(source: string, importerDir: string): string {
  const call = /import\.meta\.glob\(\s*'([^']+)'\s*,\s*\{([^}]*)\}\s*\)/g;
  return source.replace(call, (_, pattern: string, opts: string) => {
    const asUrl = /query:\s*'\?url'/.test(opts);
    const regex = globToRegExp(pattern);
    // Search from the glob's static prefix.
    const prefix = pattern.slice(0, pattern.search(/[*{]/));
    const base = resolve(importerDir, prefix.slice(0, prefix.lastIndexOf('/') + 1));
    const entries: string[] = [];
    for (const file of walk(base).sort()) {
      let key = relative(importerDir, file).split(sep).join('/');
      if (!key.startsWith('.')) key = `./${key}`;
      if (!regex.test(key)) continue;
      const value = asUrl
        ? `/${relative(ROOT, file).split(sep).join('/')}`
        : readFileSync(file, 'utf8');
      entries.push(`${JSON.stringify(key)}: ${JSON.stringify(value)}`);
    }
    return `({${entries.join(',\n')}})`;
  });
}

/** Visible clickable elements smaller than 24 x 24 px (UI rule R6). */
const SMALL_TARGETS = `[...document.querySelectorAll('button, select, input, summary')]
      .filter((e) => e.offsetParent !== null && getComputedStyle(e).visibility !== 'hidden')
      .map((e) => [e, e.getBoundingClientRect()])
      .filter(([, r]) => r.width > 0 && (r.width < 24 || r.height < 24))
      .map(([e, r]) => (e.className || e.tagName) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height))`;

export async function bundle(entry = join(CLIENT_SRC, 'main.ts')): Promise<string> {
  const esbuild = require(ESBUILD_PATH) as Esbuild;
  const result = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    format: 'esm',
    target: 'es2022',
    write: false,
    sourcemap: 'inline',
    logLevel: 'warning',
    plugins: [
      {
        name: 'vite-glob',
        setup(build: EsbuildPluginBuild) {
          build.onLoad({ filter: /client[\\/]src[\\/].*\.ts$/ }, (args) => {
            const text = readFileSync(args.path, 'utf8');
            if (!text.includes('import.meta.glob')) return undefined;
            return { contents: expandGlobs(text, dirname(args.path)), loader: 'ts' };
          });
        },
      },
    ],
  });
  return result.outputFiles[0]!.text;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
};

export async function serve(port: number): Promise<Server> {
  const js = await bundle();
  // `new URL('./engine.worker.ts', import.meta.url)` in sim-client resolves next to bundle.js.
  const workerJs = await bundle(join(CLIENT_SRC, 'sim', 'engine.worker.ts'));
  const html = readFileSync(join(ROOT, 'client', 'index.html'), 'utf8')
    .replace('./src/style.css', '/client/src/style.css')
    .replace(
      /<script type="module" src="[^"]+"><\/script>/,
      '<script type="module" src="/bundle.js"></script>',
    );
  const server = createServer((req, res) => {
    const url = decodeURIComponent((req.url ?? '/').split('?')[0]!);
    const send = (status: number, type: string, body: string | Buffer) => {
      res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
      res.end(body);
    };
    if (url === '/' || url === '/index.html') return send(200, TYPES['.html']!, html);
    if (url === '/bundle.js') return send(200, TYPES['.js']!, js);
    if (url === '/engine.worker.ts') return send(200, TYPES['.js']!, workerJs);
    const file = resolve(ROOT, `.${url}`);
    const allowed = [join(ROOT, 'content'), join(ROOT, 'client')];
    if (!allowed.some((dir) => file.startsWith(dir + sep)))
      return send(404, 'text/plain', 'Not found');
    try {
      send(200, TYPES[extname(file)] ?? 'application/octet-stream', readFileSync(file));
    } catch {
      send(404, 'text/plain', 'Not found');
    }
  });
  await new Promise<void>((done) => server.listen(port, '127.0.0.1', done));
  return server;
}

async function shots(outDir: string): Promise<void> {
  mkdirSync(outDir, { recursive: true });
  const server = await serve(0);
  const port = (server.address() as AddressInfo).port;
  const playwright = require(PLAYWRIGHT_PATH) as Playwright;
  const browser = await playwright.chromium.launch({
    executablePath: CHROME_PATH,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
    page.on('console', (msg) => {
      if (msg.type() === 'error' || msg.type() === 'warning')
        console.log(`[browser ${msg.type()}] ${msg.text()}`);
    });
    await page.goto(`http://127.0.0.1:${port}/`);
    // Pre-game screen: screenshot it, then start observing.
    await page.waitForFunction(
      "document.querySelector('.pg-start') || window.__warroomStatus === 'error'",
      undefined,
      { timeout: 120000 },
    );
    const ruleResults: string[] = [];
    const rule = (id: string, ok: boolean, detail: string) =>
      ruleResults.push(`${ok ? 'ok  ' : 'FAIL'} ${id}: ${detail}`);
    if (await page.evaluate<boolean>("!!document.querySelector('.pg-start')")) {
      const startText = await page.evaluate<string>(
        "(() => { const b = document.querySelector('.pg-start'); return b && !b.disabled ? b.textContent : ''; })()",
      );
      rule('R12', startText.startsWith('Start as'), `one-click start button reads "${startText}"`);
      await page.waitForTimeout(300);
      const pre = join(outDir, '00-pregame.png');
      await page.screenshot({ path: pre });
      console.log(`wrote ${pre}`);
      await page.click('.pg-start');
    }
    await page.waitForFunction('window.__warroomStatus !== undefined', undefined, {
      timeout: 120000,
    });
    const status = await page.evaluate<string>('window.__warroomStatus');
    const shot = async (name: string) => {
      await page.evaluate('window.__warroom && window.__warroom.frame()');
      await page.waitForTimeout(150);
      const path = join(outDir, `${name}.png`);
      await page.screenshot({ path });
      console.log(`wrote ${path}`);
    };
    if (status !== 'ready') {
      await shot('error');
      return;
    }
    const map = (js: string) =>
      page.evaluate(`(async () => { const w = window.__warroom; ${js} })()`);
    // Map point -> page coordinates (the map area starts below the 48 px top bar).
    const toPage = async (x: number, y: number) =>
      page.evaluate<[number, number]>(
        `(() => { const c = window.__warroom.getCamera(); const a = document.querySelector('.map-area').getBoundingClientRect();
          return [(${x} - c.x) * c.zoom + a.width / 2 + a.left, (${y} - c.y) * c.zoom + a.height / 2 + a.top]; })()`,
      );
    const size = await page.evaluate<[number, number]>(
      `(() => { const c = window.__warroom.getCamera(); return [c.x * 2, c.y * 2]; })()`,
    );
    const [mw, mh] = size;

    await shot('01-political-far');

    await map(
      `w.setCamera({ x: ${mw * 0.62}, y: ${mh * 0.42}, zoom: 2.6 * ${Math.max(1, mw / 768)} })`,
    );
    await shot('02-political-mid');

    await map(
      `w.setCamera({ x: ${mw * 0.66}, y: ${mh * 0.5}, zoom: 7 * ${Math.max(1, mw / 768)} })`,
    );
    await shot('03-political-near');

    await map(
      `w.setCamera({ x: ${mw * 0.62}, y: ${mh * 0.45}, zoom: 3.4 * ${Math.max(1, mw / 768)} })`,
    );
    const [hx, hy] = await toPage(mw * 0.6, mh * 0.42);
    await page.mouse.move(hx, hy);
    await shot('04-hover');

    await page.mouse.click(hx, hy);
    await page.mouse.move(hx + 140, hy + 90);
    await shot('05-selected');

    await page.keyboard.press('Escape');
    await page.keyboard.press('2');
    await map(
      `w.setCamera({ x: ${mw * 0.62}, y: ${mh * 0.45}, zoom: 3 * ${Math.max(1, mw / 768)} })`,
    );
    await shot('06-terrain');
    await page.keyboard.press('3');
    await shot('07-states');
    await page.keyboard.press('4');
    await shot('08-supply');
    await page.keyboard.press('1');
    await map(`w.setCamera({ x: ${mw / 2}, y: ${mh / 2}, zoom: 0.01 })`);

    // The simulation: pick a country, run time, use the console.
    await page.selectOption('.player-select', 'GER');
    await page.click('.speed-pip:nth-child(5)');
    await page.keyboard.press('Space');
    await page.waitForTimeout(3000);
    await page.keyboard.press('Space');
    console.log(`date after 3 s at speed 5: ${await page.textContent('.date')}`);
    await page.keyboard.press('`');
    await page.keyboard.type('annex POL');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(400);
    await shot('09-game-console');
    // Divisions: spawn a stack for Germany and one for France, zoom in, order a move.
    const ids = await page.evaluate<number[]>('window.__warroomGame.provinceIdsOf("GER")');
    const fra = await page.evaluate<number[]>('window.__warroomGame.provinceIdsOf("FRA")');
    for (const line of [
      `spawn infantry_division ${ids[0]} 4`,
      `spawn infantry_division ${ids[3]} 2`,
      `spawn FRA infantry_division ${fra[0]} 3`,
      'war FRA',
    ]) {
      await page.keyboard.type(line);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(150);
    }
    await page.keyboard.press('Escape');
    await page.evaluate(`window.__warroomGame.focusProvince(${ids[0]}, 9)`);
    await page.waitForTimeout(300);
    await shot('10-units');
    // Select the German stack and order it into France.
    const [ux, uy] = await page.evaluate<[number, number]>(
      `window.__warroomGame.screenPointOf(${ids[0]})`,
    );
    await page.mouse.click(ux, uy);
    // Target: a German province on screen, away from the stack.
    const [tx, ty] = await page.evaluate<[number, number]>(`(() => {
      const g = window.__warroomGame;
      const pts = ${JSON.stringify(ids)}.map((id) => g.screenPointOf(id));
      const ok = pts.filter(([x, y]) => x > 200 && x < 1400 && y > 150 && y < 800 && Math.hypot(x - ${ux}, y - ${uy}) > 250);
      return ok[0] || pts[1];
    })()`);
    await page.mouse.click(tx, ty, { button: 'right' });
    await page.waitForTimeout(300);
    await shot('11-move-order');
    await page.click('.speed-pip:nth-child(3)');
    await page.keyboard.press('Space');
    await page.waitForTimeout(4000);
    await page.keyboard.press('Space');
    await shot('12-after-move');

    // Occupation: Germany takes control of a few French provinces.
    await page.keyboard.press('`');
    for (const id of fra.slice(0, 6)) {
      await page.keyboard.type(`control ${id} GER`);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(80);
    }
    await page.keyboard.press('Escape');
    await page.evaluate(`window.__warroomGame.focusProvince(${fra[2]}, 2.5)`);
    await page.waitForTimeout(400);
    await shot('12b-occupation');

    // Automated UI rule checks (docs/design/ui-rules.md).
    const csItems = await page.evaluate<number>("document.querySelectorAll('.cs-item').length");
    rule('R4', csItems > 0 && csItems <= 7, `${csItems} numbers in the top bar`);
    const pauseMs = await page.evaluate<number>(`new Promise((resolve) => {
      const b = document.querySelector('.pause-button');
      const before = b.textContent;
      const t0 = performance.now();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
      const check = () => (b.textContent !== before ? resolve(performance.now() - t0) : requestAnimationFrame(check));
      check();
    })`);
    await page.keyboard.press('Space');
    rule('R5', pauseMs < 400, `pause responds in ${pauseMs.toFixed(1)} ms`);
    const small = await page.evaluate<string[]>(SMALL_TARGETS);
    rule(
      'R6',
      small.length === 0,
      small.length
        ? `targets under 24 px: ${small.slice(0, 8).join(', ')}`
        : 'every target at least 24 px',
    );
    const toasts = await page.evaluate<number>("document.querySelectorAll('.toast').length");
    rule('R11', toasts <= 6, `${toasts} toasts on screen`);

    // Answer any waiting event so the panel can be used (events pause the game, R5).
    for (let i = 0; i < 5; i++) {
      const open = await page.evaluate<boolean>(
        "!!document.querySelector('.event-modal:not(.hidden) .event-option')",
      );
      if (!open) break;
      await page.click('.event-modal:not(.hidden) .event-option');
      await page.waitForTimeout(200);
    }

    // Country panel tabs (playing Germany).
    for (const [tab, name] of [
      ['Overview', '13-panel-overview'],
      ['Focus', '14-panel-focus'],
      ['Production', '15-panel-production'],
      ['Diplomacy', '16-panel-diplomacy'],
    ] as const) {
      await page.evaluate(
        `[...document.querySelectorAll('.cp-tab')].find((b) => b.firstChild.textContent === '${tab}')?.click()`,
      );
      await page.waitForTimeout(200);
      await shot(name);
      const tooSmall = await page.evaluate<string[]>(SMALL_TARGETS);
      rule(
        'R6',
        tooSmall.length === 0,
        `${tab} tab: ${tooSmall.length ? 'under 24 px: ' + tooSmall.slice(0, 6).join(', ') : 'all targets at least 24 px'}`,
      );
    }

    // Full-screen view (F): the panel pops out over the map with room for the whole tree.
    await page.evaluate(
      `[...document.querySelectorAll('.cp-tab')].find((b) => b.firstChild.textContent === 'Focus')?.click()`,
    );
    await page.keyboard.press('f');
    await page.waitForTimeout(300);
    const share = await page.evaluate<number>(
      "(() => { const r = document.querySelector('.country-panel.wide')?.getBoundingClientRect(); return r ? (r.width * r.height) / (innerWidth * innerHeight) : 0; })()",
    );
    rule('R7', share > 0.7, `full-screen panel covers ${Math.round(share * 100)}% of the screen`);
    for (const [tab, name] of [
      ['Focus', '16b-wide-focus'],
      ['Research', '16c-wide-research'],
      ['Production', '16d-wide-production'],
    ] as const) {
      await page.evaluate(
        `[...document.querySelectorAll('.cp-tab')].find((b) => b.firstChild.textContent === '${tab}')?.click()`,
      );
      await page.waitForTimeout(250);
      await shot(name);
      const tooSmall = await page.evaluate<string[]>(SMALL_TARGETS);
      rule(
        'R6',
        tooSmall.length === 0,
        `full-screen ${tab}: ${tooSmall.length ? 'under 24 px: ' + tooSmall.slice(0, 6).join(', ') : 'all targets at least 24 px'}`,
      );
    }
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    rule(
      'R7',
      await page.evaluate<boolean>("!document.querySelector('.country-panel.wide')"),
      'Esc closes the full-screen view',
    );

    // Save, run on, load: the date must come back.
    await page.keyboard.press('F10');
    await page.waitForTimeout(200);
    await page.click('.menu-box .cp-btn');
    await page.waitForTimeout(800);
    await shot('17-menu-saved');
    const savedDate = await page.textContent('.date');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Space');
    await page.waitForTimeout(2000);
    await page.keyboard.press('Space');
    const laterDate = await page.textContent('.date');
    await page.keyboard.press('F10');
    await page.waitForTimeout(500);
    await page.click('.menu-save .cp-btn');
    await page.waitForTimeout(1500);
    console.log(
      `save/load: saved at ${savedDate}, ran to ${laterDate}, loaded ${await page.textContent('.date')}`,
    );

    // War summary (R14): Germany takes all of Egypt, which capitulates the next day.
    const egy = await page.evaluate<number[]>('window.__warroomGame.provinceIdsOf("EGY")');
    await page.keyboard.press('`');
    for (const id of egy) {
      await page.keyboard.type(`control ${id} GER`);
      await page.keyboard.press('Enter');
    }
    await page.keyboard.press('Escape');
    await page.click('.speed-pip:nth-child(3)');
    await page.keyboard.press('Space');
    for (let i = 0; i < 40; i++) {
      await page.waitForTimeout(250);
      if (await page.evaluate<boolean>("!!document.querySelector('.war-summary:not(.hidden)')"))
        break;
    }
    await page.keyboard.press('Space');
    const summaryShown = await page.evaluate<boolean>(
      "!!document.querySelector('.war-summary:not(.hidden)')",
    );
    rule(
      'R14',
      summaryShown,
      summaryShown ? 'war summary shown after a capitulation' : 'no war summary appeared',
    );
    await shot('18-war-summary');

    console.log('UI rule checks:');
    for (const line of ruleResults) console.log(`  ${line}`);

    // Ownership repaint timing.
    const timing = await page.evaluate<string>(`(() => {
      const w = window.__warroom; const times = [];
      for (let i = 0; i < 20; i++) times.push(w.transferState(i % 5, i % 2 ? 'GER' : 'FRA'));
      times.sort((a, b) => a - b);
      return JSON.stringify({ medianRepaintMs: times[10], maxRepaintMs: times[19], ...w.stats() });
    })()`);
    console.log(`timing: ${timing}`);
  } finally {
    await browser.close();
    server.close();
  }
}

async function main(args: string[]): Promise<void> {
  const [command, arg] = args;
  if (command === 'serve') {
    const server = await serve(Number(arg ?? 5174));
    console.log(`Serving on http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  } else if (command === 'shots') {
    await shots(resolve(arg ?? join(ROOT, 'tmp-shots')));
  } else {
    console.error('Usage: node tools/dev-harness.ts serve [port] | shots [out-folder]');
    process.exitCode = 2;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2));
}
