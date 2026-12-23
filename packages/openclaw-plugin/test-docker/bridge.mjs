import { createServer } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { buildHeaders } from '@byoky/core';

// Stand-in for the byoky extension and its bridge. Accepts requests on
// /<provider>/... like the real bridge, puts the API key from the environment
// in as the extension does, and forwards upstream.

const PORT = Number(process.env.BRIDGE_PORT ?? 19283);

const UPSTREAMS = {
  anthropic: { host: 'api.anthropic.com', envKey: 'ANTHROPIC_API_KEY' },
  openai: { host: 'api.openai.com', envKey: 'OPENAI_API_KEY' },
};

const availableProviders = () =>
  Object.keys(UPSTREAMS).filter((id) => process.env[UPSTREAMS[id].envKey]);

const requests = [];

function flattenHeaders(h) {
  const out = {};
  for (const [k, v] of Object.entries(h)) {
    if (v == null) continue;
    out[k] = Array.isArray(v) ? v.join(', ') : String(v);
  }
  return out;
}

const server = createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);

  if (req.method === 'GET' && url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', providers: availableProviders() }));
    return;
  }

  if (req.method === 'GET' && url.pathname === '/__test/requests') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(requests));
    return;
  }

  const segments = url.pathname.split('/').filter(Boolean);
  const provider = segments[0];
  const upstream = UPSTREAMS[provider];

  if (!upstream) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: `unknown provider: ${provider}` } }));
    return;
  }

  const apiKey = process.env[upstream.envKey];
  if (!apiKey) {
    res.writeHead(503, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      error: { message: `${upstream.envKey} not set in bridge environment` },
    }));
    return;
  }

  const upstreamPath = '/' + segments.slice(1).join('/') + (url.search || '');

  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    const headers = buildHeaders(provider, flattenHeaders(req.headers), apiKey);
    // Strip forwarded Host (it still points at 127.0.0.1:19283) — https.request
    // will set the correct one from the hostname option.
    delete headers['host'];
    delete headers['connection'];
    headers['accept-encoding'] = 'identity';
    headers['content-length'] = String(body.length);

    const upstreamReq = httpsRequest(
      {
        hostname: upstream.host,
        servername: upstream.host,
        port: 443,
        path: upstreamPath,
        method: req.method,
        headers,
      },
      (upstreamRes) => {
        const status = upstreamRes.statusCode ?? 502;
        requests.push({
          provider,
          path: url.pathname,
          method: req.method,
          upstreamStatus: status,
        });
        console.log(`[bridge] ${provider} ${req.method} ${upstreamPath} -> ${status}`);

        const upstreamHeaders = { ...upstreamRes.headers };
        delete upstreamHeaders['content-encoding'];
        res.writeHead(status, upstreamHeaders);
        upstreamRes.pipe(res);
      },
    );

    upstreamReq.on('error', (err) => {
      console.error(`[bridge] upstream error: ${err.message}`);
      requests.push({
        provider,
        path: url.pathname,
        method: req.method,
        upstreamStatus: 0,
        error: err.message,
      });
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            error: { message: `bridge upstream error: ${err.message}` },
          }),
        );
      } else {
        res.end();
      }
    });

    if (body.length > 0) upstreamReq.write(body);
    upstreamReq.end();
  });
});

server.listen(PORT, '127.0.0.1', () => {
  const ready = availableProviders();
  console.log(
    `[bridge] listening on 127.0.0.1:${PORT} — upstreams with credentials: ${
      ready.length ? ready.join(', ') : '(none!)'
    }`,
  );
});
