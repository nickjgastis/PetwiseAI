import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

// Development only. Measures whether a Document PiP window can open when the vet leaves PetWise (using
// transient activation left over from a real click or keypress) and close when they come back.
// Independent of the real widget: own window, own state, nothing clinical. Keys are logged by category only.
// ?sink=1 mirrors the log to tools/pip-lab/sink.js (127.0.0.1:4199).

const SINK = 'http://127.0.0.1:4199/log';
const FULL = { width: 340, height: 460 };
const SETTLE_MS = 60;
// After an ambiguous blur (pointer left through the top edge: address bar or tab strip), wait this long for
// visibilitychange to prove a tab switch.
const TOP_EXIT_WAIT_MS = 400;
const RECENT_MS = 1500;

const ua = (w) => {
    try {
        const a = w?.navigator?.userActivation;
        return a ? `${a.isActive ? 'A' : '-'}${a.hasBeenActive ? 'h' : '-'}` : 'n/a';
    } catch {
        return 'err';
    }
};
const hasFocus = (w) => {
    try {
        return !!w?.document?.hasFocus();
    } catch {
        return false;
    }
};
const live = (w) => !!w && !w.closed;
const size = (w) => (live(w) ? `${w.outerWidth}x${w.outerHeight}@${w.screenX},${w.screenY}` : 'closed');
const errText = (e) => (e ? `${e.name}: ${e.message}` : '');
const keyKind = (k) => (['Meta', 'Alt', 'Control', 'Shift', 'Tab', 'Escape'].includes(k) ? k : k?.length === 1 ? 'char' : 'other');

const classify = (pip) => {
    if (live(pip) && hasFocus(pip)) return 'widget';
    if (document.visibilityState === 'hidden') return 'hidden';
    if (hasFocus(window)) return 'petwise';
    return 'elsewhere';
};

const DEFAULTS = { enabled: true, trigger: 'either', delay: 0, mitigation: 'cycle', gate: true, closeOnReturn: true };
// 'cycle' rotates through these, one per automatic open, so a single repeated action covers them all.
const VARIANTS = [
    { name: 'none', delay: 0, blur: false },
    { name: 'pip.blur', delay: 0, blur: true },
    { name: 'delay300', delay: 300, blur: false },
    { name: 'delay1000', delay: 1000, blur: false },
];

export default function PipLab() {
    const sink = new URLSearchParams(window.location.search).has('sink');
    const [pip, setPip] = useState(null);
    const [context, setContext] = useState(classify(null));
    const [log, setLog] = useState([]);
    // ?trigger=blur&delay=300&mitigation=none&gate=0 lets an automated harness pick a variant.
    const [cfg, setCfg] = useState(() => {
        const q = new URLSearchParams(window.location.search);
        const c = { ...DEFAULTS };
        if (q.has('trigger')) c.trigger = q.get('trigger');
        if (q.has('delay')) c.delay = Number(q.get('delay'));
        if (q.has('mitigation')) c.mitigation = q.get('mitigation');
        if (q.has('gate')) c.gate = q.get('gate') !== '0';
        return c;
    });
    const [scenario, setScenario] = useState('');
    const pipRef = useRef(null);
    const cfgRef = useRef(cfg);
    cfgRef.current = cfg;
    const scenarioRef = useRef(scenario);
    scenarioRef.current = scenario;
    const t0 = useRef(performance.now());
    const gesture = useRef({ main: 0, pip: 0 });
    const lastKey = useRef({ kind: null, t: 0 });
    const exit = useRef({ edge: null, t: 0 });
    const lastContext = useRef(context);
    const settle = useRef(null);
    const pending = useRef(null);
    const autoOpened = useRef(false);
    const pipKeys = useRef(0);
    const cycle = useRef(0);

    const write = useCallback(
        (src, type, extra = {}) => {
            const p = pipRef.current;
            const now = performance.now();
            const entry = {
                t: Math.round(now - t0.current),
                scenario: scenarioRef.current,
                src,
                type,
                ctx: classify(p),
                mainFocus: hasFocus(window),
                mainVis: document.visibilityState,
                pipFocus: live(p) ? hasFocus(p) : null,
                uaMain: ua(window),
                sinceGesture: gesture.current.main ? Math.round(now - gesture.current.main) : null,
                pipSize: size(p),
                ...extra,
            };
            setLog((l) => [entry, ...l].slice(0, 400));
            if (sink) {
                try {
                    fetch(SINK, { method: 'POST', mode: 'no-cors', keepalive: true, body: JSON.stringify(entry) });
                } catch {
                    // Sink not running.
                }
            }
            return entry;
        },
        [sink]
    );

    const attach = useCallback(
        (win, how) => {
            pipRef.current = win;
            setPip(win);
            pipKeys.current = 0;
            const d = win.document;
            d.title = 'PiP lab';
            d.body.style.margin = '0';
            const host = d.createElement('div');
            host.id = 'lab-root';
            d.body.appendChild(host);
            ['focus', 'blur'].forEach((type) => win.addEventListener(type, () => write('pip', type)));
            d.addEventListener('visibilitychange', () => write('pip', 'visibilitychange'));
            d.addEventListener('pointerdown', () => {
                gesture.current.pip = performance.now();
                write('pip', 'pointerdown');
            }, true);
            // Counts keystrokes that landed in the widget instead of the app the vet switched to.
            d.addEventListener('keydown', (e) => {
                pipKeys.current += 1;
                write('pip', 'keydown', { key: keyKind(e.key), pipKeys: pipKeys.current });
            }, true);
            win.addEventListener('pagehide', () => {
                write('pip', 'pagehide');
                if (pipRef.current === win) {
                    pipRef.current = null;
                    autoOpened.current = false;
                    setPip(null);
                }
            });
            write('lab', `opened:${how}`);
        },
        [write]
    );

    // requestWindow runs before the first await, so the transient activation is still current.
    const openWindow = useCallback(
        async (how) => {
            const at = ua(window);
            const startedHidden = document.visibilityState;
            try {
                const win = await window.documentPictureInPicture.requestWindow(FULL);
                attach(win, how);
                write('lab', `try:requestWindow:${how}`, { ok: true, atCall: at, docWas: startedHidden });
                return win;
            } catch (e) {
                write('lab', `try:requestWindow:${how}`, { ok: false, error: errText(e), atCall: at, docWas: startedHidden });
                return null;
            }
        },
        [attach, write]
    );

    const probeFocus = useCallback(
        (win, label) => {
            [100, 500, 1500, 3000].forEach((ms) =>
                setTimeout(() => {
                    if (live(win)) write('lab', `focus-probe:${label}+${ms}`, { pipKeys: pipKeys.current });
                }, ms)
            );
        },
        [write]
    );

    const autoOpen = useCallback(
        async (why, reason) => {
            const c = cfgRef.current;
            if (live(pipRef.current)) return;
            const active = !!navigator.userActivation?.isActive;
            const variant = c.mitigation === 'cycle' ? VARIANTS[cycle.current % VARIANTS.length] : { name: c.mitigation, delay: c.delay, blur: c.mitigation === 'pip.blur' };
            write('lab', `leave:${why}`, { reason, isActive: active, variant: variant.name });
            if (!active) return;
            if (c.mitigation === 'cycle') cycle.current += 1;
            const go = async () => {
                if (classify(pipRef.current) === 'petwise') return write('lab', 'skip:back-in-petwise');
                if (!navigator.userActivation?.isActive) return write('lab', 'skip:activation-expired-during-delay', { variant: variant.name });
                const win = await openWindow(`auto:${why}:${variant.name}`);
                if (!win) return;
                autoOpened.current = true;
                if (variant.blur) {
                    try {
                        win.blur();
                        write('lab', 'mitigation:pip.blur', { ok: true });
                    } catch (e) {
                        write('lab', 'mitigation:pip.blur', { ok: false, error: errText(e) });
                    }
                }
                probeFocus(win, `${why}:${variant.name}`);
            };
            if (variant.delay) setTimeout(go, variant.delay);
            else await go();
        },
        [openWindow, probeFocus, write]
    );

    // Why the page lost focus, from what it saw just before. Only some of these mean the vet left PetWise.
    const leaveReason = useCallback(() => {
        const now = performance.now();
        if (lastKey.current.t && now - lastKey.current.t < RECENT_MS && ['Meta', 'Alt', 'Control'].includes(lastKey.current.kind)) return 'keyboard-switch';
        if (exit.current.t && now - exit.current.t < 4000) return exit.current.edge === 'top' ? 'pointer-top' : 'pointer-left-window';
        return 'in-page';
    }, []);

    const onLeaveEvent = useCallback(
        (type) => {
            const c = cfgRef.current;
            if (!c.enabled || live(pipRef.current)) return;
            const hidden = document.visibilityState === 'hidden';
            if (type === 'visibilitychange' && hidden) {
                clearTimeout(pending.current);
                if (c.trigger === 'blur') return;
                return autoOpen('hidden', 'visibilitychange');
            }
            if (type !== 'blur' || c.trigger === 'hidden') return;
            const reason = leaveReason();
            if (!c.gate || reason === 'keyboard-switch' || reason === 'pointer-left-window') return autoOpen('blur', reason);
            if (reason === 'pointer-top' && c.trigger === 'either') {
                write('lab', 'wait:pointer-top', { isActive: !!navigator.userActivation?.isActive });
                clearTimeout(pending.current);
                pending.current = setTimeout(() => write('lab', 'deny:pointer-top-no-tab-switch', { isActive: !!navigator.userActivation?.isActive }), TOP_EXIT_WAIT_MS);
                return;
            }
            write('lab', `deny:${reason}`, { isActive: !!navigator.userActivation?.isActive });
        },
        [autoOpen, leaveReason, write]
    );

    const onContext = useCallback(
        (next, prev) => {
            const p = pipRef.current;
            if (next === 'petwise' && live(p) && cfgRef.current.closeOnReturn && cfgRef.current.enabled) {
                write('lab', 'close:returned', { wasAuto: autoOpened.current, from: prev });
                p.close();
            }
        },
        [write]
    );

    const evaluate = useCallback(
        (src, type) => {
            write(src, type);
            if (src === 'main') onLeaveEvent(type);
            clearTimeout(settle.current);
            // Settle so blur->focus hops between PetWise and the widget aren't read as a return.
            settle.current = setTimeout(() => {
                const next = classify(pipRef.current);
                if (next === lastContext.current) return;
                const prev = lastContext.current;
                lastContext.current = next;
                setContext(next);
                write('lab', `context:${prev}->${next}`);
                onContext(next, prev);
            }, SETTLE_MS);
        },
        [onContext, onLeaveEvent, write]
    );

    useEffect(() => {
        const onFocus = () => evaluate('main', 'focus');
        const onBlur = () => evaluate('main', 'blur');
        const onVis = () => evaluate('main', 'visibilitychange');
        const onDown = () => {
            gesture.current.main = performance.now();
            write('main', 'pointerdown');
        };
        const onKey = (e) => {
            lastKey.current = { kind: keyKind(e.key), t: performance.now() };
            if (e.key !== 'Escape' && !['Meta', 'Alt', 'Control', 'Shift'].includes(e.key)) gesture.current.main = performance.now();
            write('main', 'keydown', { key: keyKind(e.key) });
        };
        const onOut = (e) => {
            if (e.relatedTarget) return;
            const { clientX: x, clientY: y } = e;
            const d = { top: y, left: x, right: window.innerWidth - x, bottom: window.innerHeight - y };
            const edge = Object.entries(d).sort((a, b) => a[1] - b[1])[0][0];
            exit.current = { edge, t: performance.now() };
            write('main', 'pointer-exit', { edge });
        };
        const onOver = (e) => {
            if (!e.relatedTarget) exit.current = { edge: null, t: 0 };
        };
        window.addEventListener('focus', onFocus);
        window.addEventListener('blur', onBlur);
        document.addEventListener('visibilitychange', onVis);
        window.addEventListener('pointerdown', onDown, true);
        window.addEventListener('keydown', onKey, true);
        document.addEventListener('pointerout', onOut, true);
        document.addEventListener('pointerover', onOver, true);
        write('lab', 'ready', { supported: 'documentPictureInPicture' in window, ua: navigator.userAgent.match(/Chrome\/[\d.]+/)?.[0] });
        return () => {
            window.removeEventListener('focus', onFocus);
            window.removeEventListener('blur', onBlur);
            document.removeEventListener('visibilitychange', onVis);
            window.removeEventListener('pointerdown', onDown, true);
            window.removeEventListener('keydown', onKey, true);
            document.removeEventListener('pointerout', onOut, true);
            document.removeEventListener('pointerover', onOver, true);
        };
    }, [evaluate, write]);

    const measureActivation = () => {
        const start = performance.now();
        const tick = () => {
            if (navigator.userActivation?.isActive) return setTimeout(tick, 50);
            write('lab', 'activation-expired', { lastedMs: Math.round(performance.now() - start) });
        };
        tick();
    };

    const btn = { height: 30, padding: '0 12px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer', font: '600 12px system-ui' };
    const sel = { height: 28, borderRadius: 6, border: '1px solid #cbd5e1', font: '12px system-ui' };
    const set = (k) => (e) => setCfg((c) => ({ ...c, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.type === 'number' || k === 'delay' ? Number(e.target.value) : e.target.value }));
    const root = live(pip) ? pip.document.getElementById('lab-root') : null;

    return (
        <div style={{ font: '13px/1.4 system-ui', padding: 20, color: '#13233f' }}>
            <h1 style={{ fontSize: 18, margin: '0 0 8px' }}>PiP lab: open on leave (dev only)</h1>
            <p style={{ margin: '0 0 12px', color: '#64748b' }}>
                Context: <b>{context}</b> {'\u00b7'} window: <b>{size(pip)}</b> {'\u00b7'} sink: {sink ? 'on' : 'off (add ?sink=1)'} {'\u00b7'} close the real SmartPaste widget first.
            </p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
                <label>
                    <input type="checkbox" checked={cfg.enabled} onChange={set('enabled')} /> <b>Auto open on leave</b>
                </label>
                <label>
                    trigger{' '}
                    <select style={sel} value={cfg.trigger} onChange={set('trigger')}>
                        <option value="either">blur or hidden</option>
                        <option value="blur">blur only</option>
                        <option value="hidden">hidden only</option>
                    </select>
                </label>
                <label>
                    delay{' '}
                    <select style={sel} value={cfg.delay} onChange={set('delay')}>
                        {[0, 300, 1000, 2500].map((d) => (
                            <option key={d} value={d}>
                                {d}ms
                            </option>
                        ))}
                    </select>
                </label>
                <label>
                    after open{' '}
                    <select style={sel} value={cfg.mitigation} onChange={set('mitigation')}>
                        <option value="cycle">cycle all</option>
                        <option value="none">nothing</option>
                        <option value="pip.blur">pip.blur()</option>
                    </select>
                </label>
                <label>
                    <input type="checkbox" checked={cfg.gate} onChange={set('gate')} /> leave gate (ignore address bar, dialogs)
                </label>
                <label>
                    <input type="checkbox" checked={cfg.closeOnReturn} onChange={set('closeOnReturn')} /> close on return
                </label>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
                <label>
                    scenario{' '}
                    <input style={{ ...sel, width: 70, padding: '0 6px' }} value={scenario} onChange={(e) => setScenario(e.target.value)} placeholder="S1" />
                </label>
                <button style={btn} onClick={() => openWindow('manual')}>
                    Open manually
                </button>
                <button style={btn} disabled={!pip} onClick={() => pip?.close()}>
                    Close
                </button>
                <button style={btn} onClick={measureActivation}>
                    Measure activation lifetime
                </button>
                <button style={btn} onClick={() => window.alert('Lab alert: close me')}>
                    Open alert()
                </button>
                <label style={{ ...btn, display: 'inline-flex', alignItems: 'center' }}>
                    Open file picker
                    <input type="file" style={{ display: 'none' }} />
                </label>
                <input style={{ ...sel, width: 160, padding: '0 6px' }} placeholder="Type here (keys counted only)" />
                <button style={btn} onClick={() => setLog([])}>
                    Clear log
                </button>
            </div>
            <div style={{ fontFamily: 'ui-monospace, monospace', fontSize: 11, maxHeight: 460, overflow: 'auto', border: '1px solid #e2e8f0', borderRadius: 10 }}>
                {log.map((e, i) => (
                    <div key={i} style={{ padding: '3px 8px', borderBottom: '1px solid #f1f5f9', color: e.ok === false || e.type.startsWith('deny') ? '#b91c1c' : e.src === 'lab' ? '#1d4ed8' : '#13233f' }}>
                        {e.t}ms [{e.scenario}] {e.src}:{e.type} ctx={e.ctx} mainF={String(e.mainFocus)} mainV={e.mainVis} pipF={String(e.pipFocus)} ua={e.uaMain} g={e.sinceGesture} {e.variant || ''} {e.reason || ''} {e.edge || ''} {e.key || ''} {e.isActive !== undefined ? `isActive=${e.isActive}` : ''} {e.pipKeys !== undefined ? `pipKeys=${e.pipKeys}` : ''} {e.lastedMs !== undefined ? `lasted=${e.lastedMs}` : ''} {e.error || ''}
                    </div>
                ))}
            </div>
            {root &&
                createPortal(
                    <div style={{ font: '13px system-ui', padding: 12 }}>
                        <b style={{ fontSize: 15 }}>SmartPaste lab</b>
                        <p style={{ margin: '6px 0', color: '#64748b' }}>Opened while you were away. Keystrokes that land here are counted: {context}</p>
                        <input placeholder="Click here to test widget focus" style={{ ...sel, width: '100%', padding: '0 6px', boxSizing: 'border-box' }} />
                    </div>,
                    root
                )}
        </div>
    );
}
