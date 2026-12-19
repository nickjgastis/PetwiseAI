// Development only: probes Chrome's browser-initiated auto PiP (media session 'enterpictureinpicture') for
// eligibility and focus behaviour. Run: node tools/pip-lab/autopip.mjs [filter]
// Mic input is Chrome's fake capture device in a throwaway profile, so mic results are synthetic, not production.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer as createHttps } from 'node:https';
import { createServer as createHttp } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9334;
const HTTPS = 'https://localhost:4443/';
const HTTP = 'http://localhost:4080/';
const PIMS = `data:text/html,${encodeURIComponent(`<title>Mock PIMS</title><body style="font:14px system-ui;padding:20px"><input id="f" style="width:300px;height:30px"><script>window.__ev=[];['focus','blur'].forEach(t=>addEventListener(t,()=>__ev.push([t,Date.now()])));</script></body>`)}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const filter = process.argv[2] || '';

const tmp = mkdtempSync(path.join(tmpdir(), 'pw-autopip-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${tmp}/k.pem`, '-out', `${tmp}/c.pem`, '-days', '1', '-subj', '/CN=localhost'], { stdio: 'ignore' });
const files = {
    '/': ['text/html', readFileSync(`${DIR}/autopip/index.html`)],
    '/manifest.json': ['application/manifest+json', readFileSync(`${DIR}/autopip/manifest.json`)],
    '/icon.png': ['image/png', readFileSync(`${DIR}/../../public/apple-touch-icon.png`)],
};
const serve = (req, res) => {
    const f = files[req.url.split('?')[0]];
    if (!f) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': f[0] }).end(f[1]);
};
const servers = [createHttps({ key: readFileSync(`${tmp}/k.pem`), cert: readFileSync(`${tmp}/c.pem`) }, serve).listen(4443), createHttp(serve).listen(4080)];

let chrome;
let ws;
let nextId = 0;
const waiting = new Map();
const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
        const id = ++nextId;
        waiting.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params, sessionId }));
    });

async function launch(allowAutoPip) {
    const profile = path.join(tmp, allowAutoPip ? 'allow' : 'default');
    if (allowAutoPip) {
        mkdirSync(`${profile}/Default`, { recursive: true });
        const exceptions = { auto_picture_in_picture: { 'https://localhost:4443,*': { setting: 1 } } };
        writeFileSync(`${profile}/Default/Preferences`, JSON.stringify({ profile: { content_settings: { exceptions } } }));
    }
    chrome = spawn(CHROME, [`--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check', '--ignore-certificate-errors', '--use-fake-device-for-media-stream', ...(process.env.FAKE_UI ? ['--use-fake-ui-for-media-stream'] : []), 'about:blank'], { stdio: 'ignore' });
    let version;
    for (let i = 0; i < 50 && !version; i += 1) {
        try {
            version = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
        } catch {
            await sleep(200);
        }
    }
    ws = new WebSocket(version.webSocketDebuggerUrl);
    ws.addEventListener('message', (m) => {
        const msg = JSON.parse(m.data);
        if (msg.id && waiting.has(msg.id)) {
            const { resolve, reject } = waiting.get(msg.id);
            waiting.delete(msg.id);
            msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
        }
    });
    await new Promise((r) => ws.addEventListener('open', r, { once: true }));
    for (const origin of [HTTPS, HTTP]) await send('Browser.grantPermissions', { origin: origin.slice(0, -1), permissions: ['audioCapture'] });
}
const quit = async () => {
    try {
        await send('Browser.close');
    } catch {}
    chrome.kill();
    await sleep(1000);
};
process.on('exit', () => chrome?.kill());

const attach = async (targetId) => {
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Runtime.enable', {}, sessionId);
    return { targetId, sessionId };
};
const open = async (url, newWindow) => attach((await send('Target.createTarget', { url, newWindow })).targetId);
const evaluate = async (t, expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: false }, t.sessionId)).result.value;
const click = async (t, x, y) => {
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }, t.sessionId);
};
const place = async (t, left, top, width, height) => {
    const { windowId } = await send('Browser.getWindowForTarget', { targetId: t.targetId });
    await send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
    await send('Browser.setWindowBounds', { windowId, bounds: { left, top, width, height } });
};
const front = () => {
    try {
        const asn = execFileSync('lsappinfo', ['front']).toString().trim();
        const pid = Number(execFileSync('lsappinfo', ['info', '-only', 'pid', asn]).toString().match(/=(\d+)/)?.[1]);
        return pid === chrome.pid ? 'chrome' : execFileSync('lsappinfo', ['info', '-only', 'name', asn]).toString().match(/"([^"]+)"$/m)?.[1];
    } catch {
        return '?';
    }
};
const textEdit = (bounds) => {
    execFileSync('open', ['-a', 'TextEdit']);
    execFileSync('osascript', ['-e', `tell application "TextEdit"\nif (count of windows) = 0 then make new document\nset bounds of window 1 to {${bounds}}\nend tell`]);
};

// Lab window at 100,100 600x400. "cover" destinations fully cover it, "side" ones sit next to it.
const LEAVE = {
    tab: async (ctx) => {
        ctx.dest = await open(PIMS, false);
        await send('Page.bringToFront', {}, ctx.dest.sessionId);
        if (process.env.TRACE) {
            const w = async (t) => (await send('Browser.getWindowForTarget', { targetId: t.targetId })).windowId;
            console.error('tab window', await w(ctx.dest), 'lab window', await w(ctx.lab));
        }
    },
    'window-side': async (ctx) => {
        ctx.dest = ctx.pims;
        await place(ctx.pims, 760, 100, 600, 400);
        await send('Page.bringToFront', {}, ctx.pims.sessionId);
        await click(ctx.pims, 170, 35);
    },
    'window-cover': async (ctx) => {
        ctx.dest = ctx.pims;
        await place(ctx.pims, 0, 25, 1000, 700);
        await send('Page.bringToFront', {}, ctx.pims.sessionId);
        await click(ctx.pims, 170, 35);
    },
    'native-side': async () => textEdit('760, 100, 1360, 500'),
    'native-cover': async () => textEdit('0, 25, 1000, 750'),
};

async function cycle(ctx, dest) {
    await evaluate(ctx.lab, 'documentPictureInPicture.window?.close(), (__ev = []), 0');
    if (ctx.pims) await evaluate(ctx.pims, '(__ev = []), 0');
    await place(ctx.pims, 1500, 600, 300, 200);
    await send('Page.bringToFront', {}, ctx.lab.sessionId);
    await sleep(600);
    const left = Date.now();
    await LEAVE[dest](ctx);
    const apps = [];
    while (Date.now() - left < 3000) {
        if (dest.startsWith('native')) apps.push([front(), Date.now()]);
        await sleep(50);
    }
    const ev = await evaluate(ctx.lab, '__ev');
    const destEv = ctx.dest ? await evaluate(ctx.dest, '__ev') : [];
    const openAt = ev.find(([t]) => t === 'pip:open')?.[1];
    const destBlur = openAt && destEv.find(([t, at]) => t === 'blur' && at >= openAt - 5);
    const appSteal = openAt && apps.find(([n, at]) => at > openAt && n !== 'TextEdit');
    const pipFocus = ev.some(([t]) => t === 'pip:focus' || t === 'pip:hasFocus=true');
    await send('Page.bringToFront', {}, ctx.lab.sessionId);
    if (dest.startsWith('native')) execFileSync('osascript', ['-e', 'tell application "TextEdit" to set bounds of window 1 to {1500, 600, 1800, 800}']);
    await sleep(1000);
    const closedOnReturn = await evaluate(ctx.lab, '!documentPictureInPicture.window');
    if (dest === 'tab') await send('Target.closeTarget', { targetId: ctx.dest.targetId });
    ctx.dest = null;
    return {
        opened: !!openAt,
        handler: ev.find(([t]) => t.startsWith('handler'))?.[0] ?? null,
        err: ev.find(([t]) => t.startsWith('pip:err'))?.[0],
        pipFocus,
        stolen: dest.startsWith('native') ? !!appSteal : !!destBlur || (dest !== 'tab' && pipFocus),
        endApp: dest.startsWith('native') ? apps.at(-1)?.[0] : undefined,
        closedOnReturn: openAt ? closedOnReturn : undefined,
        ...(process.env.TRACE ? { ev: ev.map(([t, at]) => `${t}@${at - left}`) } : {}),
    };
}

async function setupLab(url) {
    const lab = await open(url, true);
    const pims = await open(PIMS, true);
    await place(lab, 100, 100, 600, 400);
    await sleep(1500);
    await click(lab, 300, 200);
    return { lab, pims };
}

const run = async (key, fn) => {
    if (filter && !key.includes(filter)) return;
    try {
        console.log(JSON.stringify({ key, ...(await fn()) }));
    } catch (e) {
        console.log(JSON.stringify({ key, error: e.message }));
    }
};

// Phase 1: default profile (auto PiP content setting at its default, "ask").
await launch(false);
let ctx = await setupLab(HTTPS);
await run('https/no-handler/no-media/tab', () => cycle(ctx, 'tab'));
await evaluate(ctx.lab, 'register()');
await run('https/handler/no-media/tab', () => cycle(ctx, 'tab'));
await run('https/handler/no-media/native-cover', () => cycle(ctx, 'native-cover'));
await run('https/handler/no-media/window-cover', () => cycle(ctx, 'window-cover'));
console.error('mic', await evaluate(ctx.lab, 'mic().catch((e) => e.name + ":" + e.message)'));
for (const dest of Object.keys(LEAVE)) for (let i = 1; i <= 3; i += 1) await run(`https/handler/mic-live/${dest}#${i}`, () => cycle(ctx, dest));
await evaluate(ctx.lab, 'attachMic()');
for (const dest of Object.keys(LEAVE)) for (let i = 1; i <= 3; i += 1) await run(`https/handler/mic-live+element/${dest}#${i}`, () => cycle(ctx, dest));
await evaluate(ctx.lab, 'muteMic()');
await run('https/handler/mic-muted(enabled=false)/tab', () => cycle(ctx, 'tab'));
await evaluate(ctx.lab, 'stopMic()');
for (const wait of [0, 1, 5, 10, 30, 60]) {
    if (filter && !`stopped+${wait}s`.includes(filter) && !'https/handler/mic-stopped'.includes(filter)) continue;
    await evaluate(ctx.lab, 'mic()');
    await sleep(1500);
    await evaluate(ctx.lab, 'stopMic()');
    await sleep(wait * 1000);
    await run(`https/handler/mic-stopped+${wait}s/tab`, () => cycle(ctx, 'tab'));
}
await click(ctx.lab, 300, 200);
await evaluate(ctx.lab, 'play()');
await sleep(1500);
await run('https/handler/audible-playback/tab', () => cycle(ctx, 'tab'));
await evaluate(ctx.lab, 'stopPlay()');
const http = await setupLab(HTTP);
await evaluate(http.lab, 'register(), mic()');
await run('http-localhost/handler/mic-live/tab', () => cycle(http, 'tab'));
await quit();

// Phase 2: auto PiP explicitly allowed for the origin.
await launch(true);
ctx = await setupLab(HTTPS);
await evaluate(ctx.lab, 'register()');
await run('allow/https/handler/no-media/tab', () => cycle(ctx, 'tab'));
await run('allow/https/handler/no-media/native-cover', () => cycle(ctx, 'native-cover'));
await evaluate(ctx.lab, 'mic()');
await run('allow/https/handler/mic-live/native-cover', () => cycle(ctx, 'native-cover'));
await evaluate(ctx.lab, 'stopMic()');
await sleep(1000);
await run('allow/https/handler/mic-stopped+1s/tab', () => cycle(ctx, 'tab'));
await click(ctx.lab, 300, 200);
await evaluate(ctx.lab, 'play()');
await sleep(2000);
await run('allow/https/handler/audible-playback/tab', () => cycle(ctx, 'tab'));
await run('allow/https/handler/audible-playback/native-cover', () => cycle(ctx, 'native-cover'));
await evaluate(ctx.lab, 'stopPlay()');
await quit();

servers.forEach((s) => s.close());
process.exit(0);
