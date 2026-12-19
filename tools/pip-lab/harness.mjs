// Development only: drives /dev/pip-lab in a separate Chrome over the DevTools protocol to test opening the
// widget when the vet leaves PetWise. Run: node tools/pip-lab/harness.mjs [filter]
// Needs the dev server on :3000. Uses its own throwaway Chrome profile.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9333;
const LAB = 'http://localhost:3000/dev/pip-lab';
const PIMS = `data:text/html,${encodeURIComponent(`<title>Mock PIMS</title><body style="font:14px system-ui;padding:20px"><h3>Mock PIMS</h3><input id="f" style="width:300px;height:30px" placeholder="Clinical notes field"><script>
window.__ev=[];['focus','blur'].forEach(t=>addEventListener(t,()=>__ev.push([t,Date.now()])));document.addEventListener('visibilitychange',()=>__ev.push([document.visibilityState,Date.now()]));</script></body>`)}`;
// Records the widget window's own focus events, by wall clock, so they can be lined up with the destination's.
const RECORDER = `(() => { window.__pipEv = []; documentPictureInPicture.addEventListener('enter', (e) => { const w = e.window; __pipEv.push(['open', Date.now()]); ['focus', 'blur'].forEach((t) => w.addEventListener(t, () => __pipEv.push([t, Date.now()]))); }); return 0; })()`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const filter = process.argv[2] || '';

const profile = mkdtempSync(path.join(tmpdir(), 'pw-pip-lab-'));
const chrome = spawn(CHROME, [`--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check', '--disable-features=Translate', 'about:blank'], { stdio: 'ignore' });
const cleanup = () => {
    try {
        chrome.kill();
    } catch {}
};
process.on('exit', cleanup);
process.on('SIGINT', () => process.exit(1));

let version;
for (let i = 0; i < 50 && !version; i += 1) {
    try {
        version = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
    } catch {
        await sleep(200);
    }
}
const ws = new WebSocket(version.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let nextId = 0;
const waiting = new Map();
ws.addEventListener('message', (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && waiting.has(msg.id)) {
        const { resolve, reject } = waiting.get(msg.id);
        waiting.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    }
});
const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
        const id = ++nextId;
        waiting.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params, sessionId }));
    });

const open = async (url, newWindow) => {
    const { targetId } = await send('Target.createTarget', { url, newWindow });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Runtime.enable', {}, sessionId);
    return { targetId, sessionId };
};
const evaluate = async (t, expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, t.sessionId)).result.value;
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
        const info = execFileSync('lsappinfo', ['info', '-only', 'pid', asn]).toString();
        const name = execFileSync('lsappinfo', ['info', '-only', 'name', asn]).toString();
        const pid = Number(info.match(/=(\d+)/)?.[1]);
        return pid === chrome.pid ? 'test-chrome' : name.match(/"([^"]+)"$/m)?.[1] || name.trim();
    } catch {
        return '?';
    }
};
const activateApp = (app) => execFileSync('open', ['-a', app]);

const STATE = `(() => { const p = documentPictureInPicture.window; return { labFocus: document.hasFocus(), labVis: document.visibilityState, pipOpen: !!p, pipFocus: p ? p.document.hasFocus() : null, active: navigator.userActivation.isActive }; })()`;

const lab = await open('about:blank', true);
const pimsWin = await open(PIMS, true);
await place(lab, 0, 30, 900, 800);
await place(pimsWin, 920, 30, 700, 500);
activateApp('TextEdit');
await sleep(800);

// One leave/return cycle. Returns what happened to focus after the widget had a chance to open.
async function cycle(variant, dest, preMs) {
    await send('Page.bringToFront', {}, lab.sessionId);
    await sleep(400);
    await evaluate(lab, 'documentPictureInPicture.window?.close(), window.__pipEv = [], 0');
    await evaluate(pimsWin, '__ev = [], 0');
    await sleep(200);
    await click(lab, 450, 20);
    if (preMs) await sleep(preMs);
    let pimsTab;
    const left = Date.now();
    if (dest === 'window') {
        await send('Page.bringToFront', {}, pimsWin.sessionId);
        await click(pimsWin, 170, 75);
    } else if (dest === 'tab') {
        pimsTab = await open(PIMS, false);
        await send('Page.bringToFront', {}, pimsTab.sessionId);
    } else {
        activateApp('TextEdit');
    }
    const apps = [];
    const t0 = Date.now();
    while (Date.now() - t0 < 1800 + (variant.delay || 0)) {
        if (dest === 'native') apps.push([front(), Date.now()]);
        await sleep(dest === 'native' ? 40 : 200);
    }
    const pipEv = await evaluate(lab, 'window.__pipEv');
    const destEv = dest === 'native' ? [] : await evaluate(pimsTab || pimsWin, '__ev');
    const openAt = pipEv.find(([t]) => t === 'open')?.[1] ?? null;
    const pipFocused = pipEv.find(([t]) => t === 'focus')?.[1] ?? null;
    // Stolen: after the widget opened, the destination lost focus (or another app than TextEdit became frontmost).
    const destBlur = openAt && destEv.find(([t, at]) => t === 'blur' && at >= openAt - 5)?.[1];
    const appSteal = openAt && apps.find(([name, at]) => at >= openAt && name !== 'TextEdit');
    const stolen = dest === 'native' ? !!appSteal : !!destBlur;
    const end = dest === 'native' ? apps[apps.length - 1]?.[0] : null;
    // Return to PetWise: the widget must close by itself.
    await send('Page.bringToFront', {}, lab.sessionId);
    await sleep(500);
    const after = await evaluate(lab, STATE);
    if (pimsTab) await send('Target.closeTarget', { targetId: pimsTab.targetId });
    return {
        opened: !!openAt,
        openMs: openAt ? openAt - left : null,
        stolen,
        stealMs: stolen ? (dest === 'native' ? appSteal[1] : destBlur) - openAt : null,
        pipGotFocus: !!pipFocused,
        endApp: end,
        closedOnReturn: !after.pipOpen,
        ...(process.env.TRACE ? { trace: [...pipEv.map(([t, at]) => `pip:${t}@${at - left}`), ...destEv.map(([t, at]) => `dest:${t}@${at - left}`), ...apps.filter((a, i) => i === 0 || a[0] !== apps[i - 1][0]).map(([n, at]) => `app:${n}@${at - left}`)].sort((a, b) => Number(a.split('@')[1]) - Number(b.split('@')[1])) } : {}),
    };
}

const VARIANTS = [
    { name: 'blur+0', trigger: 'blur', delay: 0, mitigation: 'none' },
    { name: 'blur+100', trigger: 'blur', delay: 100, mitigation: 'none' },
    { name: 'blur+300', trigger: 'blur', delay: 300, mitigation: 'none' },
    { name: 'blur+1000', trigger: 'blur', delay: 1000, mitigation: 'none' },
    { name: 'blur+2500', trigger: 'blur', delay: 2500, mitigation: 'none' },
    { name: 'blur+0+pip.blur', trigger: 'blur', delay: 0, mitigation: 'pip.blur' },
    { name: 'hidden+0', trigger: 'hidden', delay: 0, mitigation: 'none' },
];
const DESTS = ['window', 'tab', 'native'];
const REPEAT = 3;

const rows = [];
for (const v of VARIANTS) {
    for (const dest of DESTS) {
        const key = `${v.name}/${dest}`;
        if (filter && !key.includes(filter)) continue;
        await send('Page.navigate', { url: `${LAB}?trigger=${v.trigger}&delay=${v.delay}&mitigation=${v.mitigation}&gate=0` }, lab.sessionId);
        await sleep(2500);
        await evaluate(lab, RECORDER);
        for (let i = 1; i <= REPEAT; i += 1) {
            const r = await cycle(v, dest, 300);
            rows.push({ key, i, ...r });
            console.log(JSON.stringify({ key, i, ...r }));
        }
    }
}
// Activation lifetime: leaving N ms after the click.
for (const pre of [3000, 4500, 5500]) {
    if (filter && !`pre${pre}`.includes(filter)) continue;
    await send('Page.navigate', { url: `${LAB}?trigger=blur&delay=0&mitigation=none&gate=0` }, lab.sessionId);
    await sleep(2500);
    await evaluate(lab, RECORDER);
    const r = await cycle({ delay: 0 }, 'window', pre);
    console.log(JSON.stringify({ key: `pre${pre}/window`, ...r }));
}
cleanup();
process.exit(0);
