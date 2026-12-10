// ============================================================
// node-fetch v2 shim untuk Cloudflare Workers
// ------------------------------------------------------------
// Telegraf 4.16 & kode bot memakai node-fetch v2 (API lama).
// Shim ini mengarahkan semuanya ke global fetch Workers:
//   - agent/timeout/compress diabaikan (aman)
//   - body Node-stream (multipart telegraf) dibuffer dulu
//   - Response diberi method .buffer() ala node-fetch v2
// ============================================================
const stream = require('node:stream');

async function collectStream(body) {
  const chunks = [];
  // Node Readable (punya Symbol.asyncIterator) atau Web ReadableStream
  if (typeof body[Symbol.asyncIterator] === 'function') {
    for await (const c of body) chunks.push(Buffer.from(c));
  } else if (body.getReader) {
    const r = body.getReader();
    for (;;) {
      const { done, value } = await r.read();
      if (done) break;
      chunks.push(Buffer.from(value));
    }
  } else if (body.pipe && body.read) {
    await new Promise((resolve, reject) => {
      body.on('data', (c) => chunks.push(Buffer.from(c)));
      body.on('end', resolve);
      body.on('error', reject);
    });
  } else {
    chunks.push(Buffer.from(body));
  }
  return Buffer.concat(chunks);
}

async function fetchCompat(url, init = {}) {
  const method = (init.method || 'GET').toUpperCase();
  let headers = init.headers;
  let body = init.body;

  // form-data package (punya getBuffer/getHeaders)
  if (body && typeof body === 'object' && typeof body.getBuffer === 'function' && typeof body.getHeaders === 'function') {
    headers = { ...(typeof headers === 'object' && headers && !Array.isArray(headers) && !(headers.forEach) ? headers : {}), ...body.getHeaders() };
    body = await new Promise((resolve, reject) => body.getBuffer((e, d) => (e ? reject(e) : resolve(d))));
  }

  // Node stream / MultipartStream telegraf → buffer
  if (body && typeof body === 'object' && !(body instanceof ArrayBuffer) && !ArrayBuffer.isView(body) && !(body instanceof URLSearchParams) && !(typeof FormData === 'function' && body instanceof FormData) && typeof body !== 'string' && !(typeof ReadableStream === 'function' && body instanceof ReadableStream)) {
    const looksStream = typeof body.pipe === 'function' || typeof body.getReader === 'function' || typeof body[Symbol.asyncIterator] === 'function';
    if (looksStream) {
      const buf = await collectStream(body);
      body = new Uint8Array(buf);
      if (headers && typeof headers === 'object' && !Array.isArray(headers) && headers.forEach === undefined) {
        // jangan set content-length manual; biarkan runtime
      }
    }
  }

  if (ArrayBuffer.isView(body)) body = new Uint8Array(body.buffer, body.byteOffset, body.byteLength);

  const res = await fetch(url, { method, headers, body, signal: init.signal, redirect: init.redirect });
  // kompatibilitas node-fetch v2
  if (!res.buffer) {
    try {
      res.buffer = async () => Buffer.from(await res.arrayBuffer());
    } catch (e) {}
  }
  try {
    res.textConverted = res.text;
  } catch (e) {}
  return res;
}

module.exports = fetchCompat;
module.exports.default = fetchCompat;
module.exports.fetch = fetchCompat;
module.exports.Headers = (typeof Headers === 'function') ? Headers : class Headers {};
module.exports.Request = (typeof Request === 'function') ? Request : class Request {};
module.exports.Response = (typeof Response === 'function') ? Response : class Response {};
module.exports.AbortError = class AbortError extends Error { constructor(m) { super(m || 'AbortError'); this.name = 'AbortError'; this.type = 'aborted'; } };
module.exports.FetchError = class FetchError extends Error { constructor(m) { super(m); this.name = 'FetchError'; this.type = 'system'; } };
module.exports.isRedirect = (code) => code === 301 || code === 302;
