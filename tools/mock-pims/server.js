#!/usr/bin/env node
// Mock PIMS for SmartPaste testing. Zero dependencies, synthetic data only.
// Main app on 4175, a second origin on 4176 for the cross-origin iframe scenario.
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.MOCK_PIMS_PORT) || 4175;
const FRAME_PORT = Number(process.env.MOCK_PIMS_FRAME_PORT) || PORT + 1;
const ROOT = path.join(__dirname, 'public');
const NODE_MODULES = path.join(__dirname, '..', '..', 'node_modules');

const VENDOR = {
    '/vendor/react.js': path.join(NODE_MODULES, 'react/umd/react.production.min.js'),
    '/vendor/react-dom.js': path.join(NODE_MODULES, 'react-dom/umd/react-dom.production.min.js'),
};

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

const serve = (allowed) => (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let file = VENDOR[url.pathname];
    if (!file) {
        const rel = url.pathname === '/' ? '/index.html' : url.pathname;
        if (allowed && !allowed.includes(rel)) {
            res.writeHead(404).end('Not found');
            return;
        }
        file = path.join(ROOT, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
        if (!file.startsWith(ROOT)) {
            res.writeHead(403).end('Forbidden');
            return;
        }
    }
    fs.readFile(file, (err, data) => {
        if (err) {
            res.writeHead(404, { 'Content-Type': 'text/plain' }).end(VENDOR[url.pathname] ? 'React UMD build missing. Run npm install in the repo root.' : 'Not found');
            return;
        }
        res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
        res.end(data);
    });
};

http.createServer(serve(null)).listen(PORT, () => {
    console.log(`Mock PIMS        http://localhost:${PORT}`);
});
http.createServer(serve(['/frame.html', '/frame.js', '/styles.css'])).listen(FRAME_PORT, () => {
    console.log(`Cross-origin frame http://localhost:${FRAME_PORT}/frame.html`);
    console.log('Test data only. Ctrl+C to stop.');
});
