/* Mock PIMS. Synthetic data only. Nothing here talks to PetWise. */
(function () {
    'use strict';

    const STORE_KEY = 'mockpims:v1';
    const FRAME_ORIGIN = `${location.protocol}//${location.hostname}:${Number(location.port || 80) + 1}`;

    const PATIENTS = [
        { id: 'max-dog', name: 'Max', species: 'Canine', breed: 'Labrador Retriever', owner: 'Jordan Lee', chart: '10482' },
        { id: 'max-cat', name: 'Max', species: 'Feline', breed: 'Domestic Shorthair', owner: 'Priya Shah', chart: '20917' },
        { id: 'luna', name: 'Luna', species: 'Feline', breed: 'Siamese', owner: 'Alex Morgan', chart: '31044' },
        { id: 'bella', name: 'Bella', species: 'Canine', breed: 'Beagle', owner: 'Sam Rivera', chart: '41210' },
    ];

    const ta = (id, label, extra = '') => `<div class="field"><label for="${id}">${label}<span class="count" data-count-for="${id}"></span></label><textarea id="${id}" data-field="${id}" ${extra}></textarea></div>`;
    const input = (id, label, extra = '') => `<div class="field"><label for="${id}">${label}<span class="count" data-count-for="${id}"></span></label><input type="text" id="${id}" data-field="${id}" ${extra} /></div>`;
    const editable = (id, label, kind) => `<div class="field"><span class="label">${label}<span class="count" data-count-for="${id}"></span></span>${kind === 'html' ? toolbar(id) : ''}<div class="editable" id="${id}" contenteditable="true" role="textbox" aria-multiline="true" aria-label="${label}" data-field="${id}" data-kind="${kind}"></div></div>`;
    const toolbar = (id) => `<div class="toolbar" data-toolbar-for="${id}"><button type="button" data-cmd="bold"><b>B</b></button><button type="button" data-cmd="italic"><i>I</i></button><button type="button" data-cmd="insertUnorderedList">&bull;</button></div>`;

    const SCENARIOS = [
        {
            id: 'soap',
            label: 'Separate SOAP fields',
            desc: 'Four textareas. Drag each SmartPaste section into its matching field.',
            html: () => `<div class="grid-2">${ta('soap.s', 'Subjective')}${ta('soap.o', 'Objective')}${ta('soap.a', 'Assessment')}${ta('soap.p', 'Plan')}</div>`,
        },
        {
            id: 'combined',
            label: 'Combined clinical notes',
            desc: 'One big field, like most PIMS. Drag Full SOAP, or drop sections one after another.',
            html: () => ta('combined.notes', 'Clinical notes', 'class="big"'),
        },
        {
            id: 'mixed',
            label: 'Inputs and textareas',
            desc: 'Single-line inputs collapse line breaks. Check what a multi-line section looks like in one.',
            html: () => `<div class="grid-2">${input('mixed.reason', 'Reason for visit')}${input('mixed.weight', 'Weight')}</div>${ta('mixed.history', 'History')}${ta('mixed.exam', 'Physical exam')}`,
        },
        {
            id: 'editable',
            label: 'Contenteditable',
            desc: 'Plain contenteditable regions, as used by many web editors.',
            html: () => `${editable('editable.notes', 'Visit notes', 'text')}${editable('editable.plan', 'Plan', 'text')}`,
        },
        {
            id: 'rich',
            label: 'Rich text',
            desc: 'A rich editor with formatting. SmartPaste sends plain text only, so nothing arrives styled.',
            html: () => editable('rich.notes', 'Medical record', 'html'),
        },
        {
            id: 'iframes',
            label: 'Iframes',
            desc: 'A same-origin iframe and a cross-origin one (port +1). Drag and drop should work into both.',
            html: (p) => `<div class="field"><span class="label">Same-origin iframe</span><iframe title="Same-origin notes" src="/frame.html?patient=${p.id}&field=iframe.same"></iframe></div><div class="field"><span class="label">Cross-origin iframe (${FRAME_ORIGIN})</span><iframe title="Cross-origin notes" src="${FRAME_ORIGIN}/frame.html?patient=${p.id}&field=iframe.cross"></iframe></div>`,
        },
        {
            id: 'react',
            label: 'React controlled',
            desc: 'Controlled React textareas. A drop must update React state, so the count next to each label must change.',
            html: () => '<div id="react-root"></div>',
        },
        {
            id: 'restricted',
            label: 'Restricted fields',
            desc: 'Drop is rejected in the first field (paste still works). The second stops at 500 characters. The third is read only.',
            html: () => `${ta('restricted.nodrop', 'Rejects drop, accepts paste', 'data-reject-drop="true"')}${ta('restricted.limit', 'Limited to 500 characters', 'maxlength="500"')}${ta('restricted.readonly', 'Read only', 'readonly')}`,
        },
        {
            id: 'desktop',
            label: 'Desktop style',
            desc: 'A dense legacy desktop layout. Small fields, Apply saves.',
            html: () => `<div class="desktop"><div class="titlebar"><span>VetPractice Desktop - Medical Record</span><span>_ &#9633; &times;</span></div><div class="menubar"><span>File</span><span>Edit</span><span>View</span><span>Patient</span><span>Help</span></div><div class="body">${[
                ['desktop.complaint', 'Complaint', 'input'],
                ['desktop.history', 'History'],
                ['desktop.exam', 'Exam'],
                ['desktop.assessment', 'Assessment'],
                ['desktop.plan', 'Treatment plan'],
                ['desktop.comms', 'Client comms'],
            ]
                .map(([id, label, kind]) => `<label for="${id}">${label}:</label>${kind === 'input' ? `<input type="text" id="${id}" data-field="${id}" />` : `<textarea id="${id}" data-field="${id}"></textarea>`}<span class="count" data-count-for="${id}"></span>`)
                .join('')}</div><div class="buttons"><button type="button" data-action="save">Apply</button><button type="button" data-action="reload">Cancel</button></div></div>`,
        },
    ];

    const readStore = () => {
        try {
            return JSON.parse(localStorage.getItem(STORE_KEY)) || {};
        } catch {
            return {};
        }
    };
    const writeStore = (data) => localStorage.setItem(STORE_KEY, JSON.stringify(data));

    const state = { patient: PATIENTS[0], scenario: SCENARIOS[0], drafts: {}, reactRoot: null };
    const draftsFor = (pid) => (state.drafts[pid] = state.drafts[pid] || { ...(readStore()[pid] || {}) });

    const $ = (sel, root = document) => root.querySelector(sel);
    const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

    // Inspector
    const logEl = $('#log');
    const log = (field, event, detail = '') => {
        const li = document.createElement('li');
        const t = new Date().toLocaleTimeString([], { hour12: false });
        li.innerHTML = `<span class="t">${t}</span> <span class="e ${event}">${event}</span> <span class="f"></span><div class="d"></div>`;
        li.querySelector('.f').textContent = field;
        li.querySelector('.d').textContent = detail;
        logEl.prepend(li);
        while (logEl.children.length > 80) logEl.lastChild.remove();
    };
    const typesOf = (dt) => (dt ? Array.from(dt.types || []).join(', ') || 'none' : 'none');
    const lines = (s) => (s ? s.split('\n').length : 0);

    const valueOf = (el) => {
        if (el.dataset.kind === 'html') return el.innerHTML;
        if (el.dataset.kind === 'text') return el.innerText;
        return el.value;
    };
    const lengthOf = (el) => (el.dataset.kind ? el.innerText.replace(/\n$/, '').length : el.value.length);

    const updateCount = (el) => {
        const c = $(`[data-count-for="${CSS.escape(el.dataset.field)}"]`);
        if (!c) return;
        const len = lengthOf(el);
        const max = el.maxLength > 0 ? el.maxLength : null;
        c.textContent = max ? `${len}/${max}` : `${len} chars`;
        c.classList.toggle('over', !!max && len >= max);
    };

    // Shared by plain DOM fields and React fields.
    const attachInspector = (el, field) => {
        let depth = 0;
        el.addEventListener('dragenter', (e) => {
            if (depth++ === 0) log(field, 'dragenter', `types: ${typesOf(e.dataTransfer)}`);
            el.classList.add(el.dataset.rejectDrop ? 'rejecting' : 'drop-hover');
        });
        el.addEventListener('dragleave', () => {
            if (--depth <= 0) {
                depth = 0;
                el.classList.remove('drop-hover', 'rejecting');
            }
        });
        el.addEventListener('dragover', (e) => {
            if (el.dataset.rejectDrop) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'none';
            }
        });
        el.addEventListener('drop', (e) => {
            depth = 0;
            el.classList.remove('drop-hover', 'rejecting');
            const text = e.dataTransfer.getData('text/plain');
            if (el.dataset.rejectDrop) {
                e.preventDefault();
                log(field, 'rejected', `drop blocked by this field. types: ${typesOf(e.dataTransfer)}, ${text.length} chars. Try paste instead.`);
                return;
            }
            const room = el.maxLength > 0 ? el.maxLength - el.value.length : null;
            log(field, 'drop', `types: ${typesOf(e.dataTransfer)}, ${text.length} chars, ${lines(text)} lines${room !== null && text.length > room ? `, truncated to ${Math.max(room, 0)}` : ''}`);
        });
        el.addEventListener('paste', (e) => {
            const text = e.clipboardData?.getData('text/plain') || '';
            log(field, 'paste', `types: ${typesOf(e.clipboardData)}, ${text.length} chars, ${lines(text)} lines`);
            if (el.dataset.kind === 'text') {
                e.preventDefault();
                document.execCommand('insertText', false, text);
            }
        });
        el.addEventListener('beforeinput', (e) => {
            if (el.readOnly) log(field, 'blocked', 'read only');
            else if (e.inputType === 'insertFromDrop' || e.inputType === 'insertFromPaste') log(field, 'beforeinput', e.inputType);
        });
    };

    const hydrate = (root, pid) => {
        const drafts = draftsFor(pid);
        $$('[data-field]', root).forEach((el) => {
            const field = el.dataset.field;
            const saved = drafts[field] || '';
            if (el.dataset.kind === 'html') el.innerHTML = saved;
            else if (el.dataset.kind === 'text') el.innerText = saved;
            else el.value = saved;
            updateCount(el);
            attachInspector(el, field);
            el.addEventListener('input', () => {
                drafts[field] = valueOf(el);
                updateCount(el);
                markDirty();
            });
            if (el.readOnly) el.value = `Locked by the PIMS. Chart #${state.patient.chart}`;
        });
        $$('[data-toolbar-for] button', root).forEach((b) =>
            b.addEventListener('mousedown', (e) => {
                e.preventDefault();
                document.execCommand(b.dataset.cmd);
            })
        );
        $$('[data-action]', root).forEach((b) => b.addEventListener('click', () => (b.dataset.action === 'save' ? save() : reload())));
    };

    const mountReact = (pid) => {
        const h = window.React && window.React.createElement;
        const host = $('#react-root');
        if (!h || !window.ReactDOM) {
            host.textContent = 'React UMD build not found. Run npm install in the repo root.';
            return;
        }
        const FIELDS = [
            ['react.subjective', 'Subjective'],
            ['react.objective', 'Objective'],
            ['react.assessment', 'Assessment'],
            ['react.plan', 'Plan'],
        ];
        const drafts = draftsFor(pid);
        function Field({ id, label }) {
            const [value, setValue] = window.React.useState(drafts[id] || '');
            const ref = window.React.useRef(null);
            window.React.useEffect(() => attachInspector(ref.current, id), [id]);
            return h('div', { className: 'field' }, h('label', { htmlFor: id }, label, h('span', { className: 'count' }, `${value.length} chars (React state)`)), h('textarea', {
                id,
                ref,
                value,
                onChange: (e) => {
                    setValue(e.target.value);
                    drafts[id] = e.target.value;
                    markDirty();
                },
            }));
        }
        function Form() {
            return h('div', { className: 'grid-2' }, FIELDS.map(([id, label]) => h(Field, { key: id, id, label })));
        }
        state.reactRoot = window.ReactDOM.createRoot(host);
        state.reactRoot.render(h(Form));
    };

    // Iframes report events and values via postMessage, so the cross-origin one works the same way.
    window.addEventListener('message', (e) => {
        if (e.origin !== location.origin && e.origin !== FRAME_ORIGIN) return;
        const m = e.data;
        if (!m || m.source !== 'mockpims-frame' || m.patient !== state.patient.id) return;
        if (m.kind === 'log') log(m.field, m.event, m.detail);
        if (m.kind === 'value') {
            draftsFor(m.patient)[m.field] = m.value;
            markDirty();
        }
        if (m.kind === 'ready') e.source.postMessage({ source: 'mockpims-parent', kind: 'init', value: draftsFor(m.patient)[m.field] || '' }, e.origin);
    });

    const setStatus = (msg) => {
        $('#status').textContent = msg;
    };
    const markDirty = () => setStatus('Unsaved changes');
    const who = (p) => `${p.name} (${p.species.toLowerCase()}, ${p.owner})`;

    const save = () => {
        const store = readStore();
        store[state.patient.id] = { ...draftsFor(state.patient.id) };
        writeStore(store);
        setStatus(`Saved for ${who(state.patient)} at ${new Date().toLocaleTimeString()}`);
    };
    const reload = () => {
        delete state.drafts[state.patient.id];
        render();
        setStatus(`Reloaded saved notes for ${who(state.patient)}`);
    };

    const render = () => {
        const { patient: p, scenario: s } = state;
        if (state.reactRoot) {
            state.reactRoot.unmount();
            state.reactRoot = null;
        }
        $$('#patient-list button').forEach((b) => (b.dataset.id === p.id ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current')));
        $$('#scenario-tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.id === s.id)));
        $('#patient-banner').innerHTML = `<strong></strong><span></span><span class="muted"></span>`;
        $('#patient-banner strong').textContent = p.name;
        $('#patient-banner span').textContent = `${p.species} · ${p.breed} · Owner: ${p.owner}`;
        $('#patient-banner .muted').textContent = `Chart #${p.chart}`;
        $('#scenario-desc').textContent = s.desc;
        const root = $('#scenario');
        root.innerHTML = s.html(p);
        if (s.id === 'react') mountReact(p.id);
        else hydrate(root, p.id);
        document.title = `Mock PIMS · ${p.name} · ${s.label}`;
        history.replaceState(null, '', `#${s.id}/${p.id}`);
        setStatus('');
    };

    const init = () => {
        const [sid, pid] = location.hash.slice(1).split('/');
        state.scenario = SCENARIOS.find((s) => s.id === sid) || SCENARIOS[0];
        state.patient = PATIENTS.find((p) => p.id === pid) || PATIENTS[0];

        $('#patient-list').innerHTML = PATIENTS.map((p) => `<li><button type="button" data-id="${p.id}"><strong>${p.name}</strong><small>${p.species} · ${p.owner}</small><small>Chart #${p.chart}</small></button></li>`).join('');
        $$('#patient-list button').forEach((b) =>
            b.addEventListener('click', () => {
                state.patient = PATIENTS.find((p) => p.id === b.dataset.id);
                render();
            })
        );
        $('#scenario-tabs').innerHTML = SCENARIOS.map((s) => `<button type="button" role="tab" data-id="${s.id}">${s.label}</button>`).join('');
        $$('#scenario-tabs button').forEach((b) =>
            b.addEventListener('click', () => {
                state.scenario = SCENARIOS.find((s) => s.id === b.dataset.id);
                render();
            })
        );
        $('#save').addEventListener('click', save);
        $('#reload').addEventListener('click', reload);
        $('#reset').addEventListener('click', () => {
            if (!window.confirm('Clear every note this mock PIMS saved in this browser?')) return;
            localStorage.removeItem(STORE_KEY);
            state.drafts = {};
            render();
            setStatus('Cleared');
        });
        $('#clear-log').addEventListener('click', () => {
            logEl.innerHTML = '';
        });
        render();
    };

    init();
})();
