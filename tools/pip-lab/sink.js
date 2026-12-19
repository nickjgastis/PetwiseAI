// Development only: collects /dev/pip-lab?sink=1 diagnostics into tools/pip-lab/log.jsonl.
// Run: node tools/pip-lab/sink.js
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 4199;
const FILE = path.join(__dirname, 'log.jsonl');

http
    .createServer((req, res) => {
        if (req.method === 'POST' && req.url === '/log') {
            let body = '';
            req.on('data', (c) => {
                body += c;
                if (body.length > 20000) req.destroy();
            });
            req.on('end', () => {
                fs.appendFileSync(FILE, `${body.replace(/\n/g, ' ')}\n`);
                res.writeHead(204).end();
            });
            return;
        }
        if (req.method === 'POST' && req.url === '/clear') {
            fs.writeFileSync(FILE, '');
            res.writeHead(204).end();
            return;
        }
        res.writeHead(404).end();
    })
    .listen(PORT, '127.0.0.1', () => console.log(`pip-lab sink on http://localhost:${PORT}, writing ${FILE}`));
