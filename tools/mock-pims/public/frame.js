(function () {
    'use strict';
    const params = new URLSearchParams(location.search);
    const patient = params.get('patient');
    const field = params.get('field') || 'iframe';
    const el = document.getElementById('notes');
    const count = document.getElementById('count');
    document.getElementById('origin').textContent = location.origin;

    // Only the mock PIMS ports may talk to this frame.
    const parentOrigin = (() => {
        try {
            return new URL(document.referrer).origin;
        } catch {
            return null;
        }
    })();
    const send = (msg) => parentOrigin && window.parent.postMessage({ source: 'mockpims-frame', patient, field, ...msg }, parentOrigin);
    const types = (dt) => (dt ? Array.from(dt.types || []).join(', ') || 'none' : 'none');
    const update = () => {
        count.textContent = `${el.value.length} chars`;
    };

    el.addEventListener('dragenter', (e) => send({ kind: 'log', event: 'dragenter', detail: `types: ${types(e.dataTransfer)}` }));
    el.addEventListener('drop', (e) => {
        const text = e.dataTransfer.getData('text/plain');
        send({ kind: 'log', event: 'drop', detail: `types: ${types(e.dataTransfer)}, ${text.length} chars` });
    });
    el.addEventListener('paste', (e) => {
        const text = e.clipboardData?.getData('text/plain') || '';
        send({ kind: 'log', event: 'paste', detail: `types: ${types(e.clipboardData)}, ${text.length} chars` });
    });
    el.addEventListener('input', () => {
        update();
        send({ kind: 'value', value: el.value });
    });
    window.addEventListener('message', (e) => {
        if (e.origin !== parentOrigin || e.data?.source !== 'mockpims-parent') return;
        if (e.data.kind === 'init') {
            el.value = e.data.value || '';
            update();
        }
    });
    update();
    send({ kind: 'ready' });
})();
