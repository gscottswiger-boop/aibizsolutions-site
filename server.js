// AI Business Solutions LLC — aibizsolutions.io
// Serves the static site from ./public and handles the contact form.
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const CANONICAL_HOST = process.env.CANONICAL_HOST || 'aibizsolutions.io';
const RESEND_API_KEY = process.env.RESEND_API_KEY;
const CONTACT_TO = process.env.CONTACT_TO || 'hello@aibizsolutions.io';
const CONTACT_FROM = process.env.CONTACT_FROM || 'AI Business Solutions Website <website@lotpulse.io>';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Strict-Transport-Security': 'max-age=31536000',
};

// Simple per-IP rate limit for the contact form: 5 submissions per 10 minutes.
const hits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  recent.push(now);
  hits.set(ip, recent);
  return recent.length > 5;
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  res.end(body);
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function readBody(req, limit = 20000) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > limit) {
        reject(new Error('too large'));
        req.destroy();
      }
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

async function handleContact(req, res) {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  if (rateLimited(ip)) return send(res, 429, JSON.stringify({ error: 'Too many requests' }), { 'Content-Type': 'application/json' });

  let fields;
  try {
    const raw = await readBody(req);
    const type = req.headers['content-type'] || '';
    fields = type.includes('application/json') ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw));
  } catch {
    return send(res, 400, JSON.stringify({ error: 'Bad request' }), { 'Content-Type': 'application/json' });
  }

  // Honeypot: bots fill the hidden field; pretend success.
  if (fields.company_website) return send(res, 200, JSON.stringify({ ok: true }), { 'Content-Type': 'application/json' });

  const name = String(fields.name || '').trim().slice(0, 200);
  const email = String(fields.email || '').trim().slice(0, 200);
  const organization = String(fields.organization || '').trim().slice(0, 200);
  const topic = String(fields.topic || '').trim().slice(0, 100);
  const message = String(fields.message || '').trim().slice(0, 5000);

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return send(res, 400, JSON.stringify({ error: 'A valid email is required' }), { 'Content-Type': 'application/json' });
  }
  if (!RESEND_API_KEY) {
    console.error('RESEND_API_KEY is not set');
    return send(res, 500, JSON.stringify({ error: 'Not configured' }), { 'Content-Type': 'application/json' });
  }

  const subject = `Website inquiry: ${topic || 'General'}${organization ? ` — ${organization}` : ''}`;
  const text = `Name: ${name}\nEmail: ${email}\nOrganization: ${organization}\nInquiry type: ${topic}\n\n${message}`;
  const html = `<p><b>Name:</b> ${escapeHtml(name)}<br><b>Email:</b> ${escapeHtml(email)}<br><b>Organization:</b> ${escapeHtml(organization)}<br><b>Inquiry type:</b> ${escapeHtml(topic)}</p><p style="white-space:pre-wrap">${escapeHtml(message)}</p>`;

  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: CONTACT_FROM, to: [CONTACT_TO], reply_to: email, subject, text, html }),
    });
    if (!r.ok) {
      console.error('Resend error', r.status, await r.text());
      return send(res, 502, JSON.stringify({ error: 'Send failed' }), { 'Content-Type': 'application/json' });
    }
  } catch (e) {
    console.error('Resend request failed', e);
    return send(res, 502, JSON.stringify({ error: 'Send failed' }), { 'Content-Type': 'application/json' });
  }

  // Plain form posts (no JavaScript) get redirected back to the page.
  if (!(req.headers['content-type'] || '').includes('application/json')) {
    return send(res, 303, '', { Location: '/?sent=1#contact' });
  }
  return send(res, 200, JSON.stringify({ ok: true }), { 'Content-Type': 'application/json' });
}

function serveStatic(req, res) {
  // Paths like "//" or bad %-escapes (e.g. "/%E0") make URL parsing or decoding
  // throw; answer 400 instead of letting the error crash the process.
  let urlPath;
  try {
    urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  } catch {
    return send(res, 400, 'Bad request');
  }
  if (urlPath.endsWith('/')) urlPath += 'index.html';
  let filePath = path.normalize(path.join(PUBLIC_DIR, urlPath));
  if (!filePath.startsWith(PUBLIC_DIR)) return send(res, 403, 'Forbidden');
  if (!path.extname(filePath)) filePath += '.html'; // /privacy -> privacy.html

  fs.readFile(filePath, (err, data) => {
    if (err) {
      return fs.readFile(path.join(PUBLIC_DIR, '404.html'), (e2, d2) =>
        send(res, 404, e2 ? 'Not found' : d2, { 'Content-Type': TYPES['.html'] })
      );
    }
    const ext = path.extname(filePath);
    const cache = ext === '.html' ? 'public, max-age=300' : 'public, max-age=86400';
    send(res, 200, data, { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': cache });
  });
}

http
  .createServer(async (req, res) => {
    const host = (req.headers.host || '').split(':')[0];
    if (host === `www.${CANONICAL_HOST}`) {
      return send(res, 301, '', { Location: `https://${CANONICAL_HOST}${req.url}` });
    }
    if (req.url === '/healthz') return send(res, 200, 'ok');
    if (req.url.startsWith('/api/contact')) {
      if (req.method !== 'POST') return send(res, 405, 'Method not allowed', { Allow: 'POST' });
      return handleContact(req, res);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
    try {
      return serveStatic(req, res);
    } catch (e) {
      // Safety net: one bad request should never take the whole site down.
      console.error('serveStatic error', req.url, e);
      if (!res.headersSent) send(res, 500, 'Server error');
    }
  })
  .listen(PORT, () => console.log(`aibizsolutions.io listening on ${PORT}`));
