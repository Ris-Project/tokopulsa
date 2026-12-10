// ============================================================
// https / http shim untuk Cloudflare Workers
// ------------------------------------------------------------
// Dipakai: okeconnect.js (https.request GET), bot-buyer.js (https.request),
// modules/gmail.js (https.get), app.js & lainnya (new https.Agent untuk
// axios/telegraf). Implementasi over global fetch:
//   - Agent: no-op class (opsi keepAlive/rejectUnauthorized diabaikan)
//   - request/get: ClientRequest (EventEmitter) + IncomingMessage streaming
// ============================================================
const { EventEmitter } = require('node:events');
// 🟩 FIX-IP-GONTA-GANTI: request ke host H2H (okeconnect.com) bisa diarahkan
//   lewat RELAY IP STATIS (lihat shims/egress-relay.js) supaya whitelist IP
//   di dashboard OkeConnect tidak lagi ketolak. Host lain tetap langsung.
const __EGRESS_RELAY = require('./egress-relay.js');

class Agent {
  constructor(opts) { this.options = opts || {}; this.keepAlive = !!(opts && opts.keepAlive); }
  destroy() {}
}

function buildUrl(input, options) {
  if (typeof input === 'string' && /^https?:\/\//i.test(input)) return new URL(input);
  const o = { ...(typeof input === 'object' && input ? input : {}), ...(options || {}) };
  const proto = o.protocol || 'https:';
  const host = o.hostname || o.host || 'localhost';
  const port = o.port ? ':' + o.port : '';
  let p = o.path || '/';
  if (o.search) p += (p.includes('?') ? '' : o.search);
  return new URL(proto + '//' + host + port + p);
}

class IncomingMessage extends EventEmitter {
  constructor(res) {
    super();
    this.statusCode = res.status;
    this.statusMessage = res.statusText;
    this.headers = {};
    res.headers.forEach((v, k) => { this.headers[k] = v; });
    this.rawHeaders = [];
    this.res = res;
    this._started = false;
  }
  setEncoding() {}
  get headersReceived() { return true; }
  on(evt, fn) {
    if ((evt === 'data' || evt === 'end' || evt === 'error') && !this._started) {
      this._started = true;
      this._pump();
    }
    return super.on(evt, fn);
  }
  once(evt, fn) { return this.on(evt, fn); }
  async _pump() {
    try {
      const reader = this.res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        this.emit('data', Buffer.from(value));
        // beri kesempatan consumer memproses (mirip backpressure)
        await new Promise((r) => setTimeout(r, 0));
      }
      this.emit('end');
    } catch (e) {
      this.emit('error', e);
    }
  }
  destroy() {}
  pause() {}
  resume() {}
}

class ClientRequest extends EventEmitter {
  constructor(input, options, callback) {
    super();
    this.url = buildUrl(input, options);
    const o = { ...(typeof input === 'object' && input ? input : {}), ...(options || {}) };
    this.method = (o.method || 'GET').toUpperCase();
    this.headers = {};
    const h = o.headers || {};
    for (const k of Object.keys(h)) this.headers[k.toLowerCase()] = String(h[k]);
    this._callback = callback;
    this._chunks = [];
    this._destroyed = false;
    this._timeoutMs = o.timeout || 0;
    this._timeoutTimer = null;
    if (this._timeoutMs) {
      this._timeoutTimer = setTimeout(() => {
        this.emit('timeout');
      }, this._timeoutMs);
    }
    // setTimeout(ms, cb) ala request node
    this.setTimeout = (ms, cb) => {
      if (cb) this.on('timeout', cb);
      this._timeoutTimer = setTimeout(() => this.emit('timeout'), ms);
      return this;
    };
    this.destroy = () => { this._destroyed = true; if (this._timeoutTimer) clearTimeout(this._timeoutTimer); return this; };
    this.abort = () => this.destroy();
    this.setEncoding = () => this;
    this.setNoDelay = () => this;
    this.getHeaders = () => this.headers;
    this.removeHeader = (k) => { delete this.headers[k.toLowerCase()]; };
    this.setHeader = (k, v) => { this.headers[k.toLowerCase()] = String(v); return this; };
    this.getHeader = (k) => this.headers[k.toLowerCase()];
    this.write = (chunk) => { this._chunks.push(Buffer.from(chunk)); return true; };
    this.end = (data) => {
      if (data) this._chunks.push(Buffer.from(data));
      this._go();
      return this;
    };
  }
  async _go() {
    try {
      const body = this._chunks.length ? Buffer.concat(this._chunks) : undefined;
      // 🟩 FIX-IP-GONTA-GANTI: host allowlist (default okeconnect.com) + relay
      //   terkonfigurasi -> kirim via relay IP statis. Gagal relay -> fallback
      //   langsung (perilaku lama) agar bot tidak pernah mati hanya karena
      //   VPS relay sedang down.
      if (__EGRESS_RELAY && __EGRESS_RELAY.relayEnabled()
          && __EGRESS_RELAY.__hostMatches(this.url.hostname, __EGRESS_RELAY.__readRelayCfg().hosts)) {
        let relayed = null;
        try {
          relayed = await __EGRESS_RELAY.relayFetch(this.url.toString(), this._timeoutMs || 30000);
        } catch (e) {
          try { console.warn('[https-shim] relay egress gagal (' + ((e && e.message) || e) + ') -> fallback langsung'); } catch (e2) {}
        }
        if (relayed) {
          if (this._timeoutTimer) clearTimeout(this._timeoutTimer);
          const fake = new Response(relayed.body, { status: relayed.status || 200 });
          const msg = new IncomingMessage(fake);
          if (this._callback) { try { this._callback(msg); } catch (e) { this.emit('error', e); return; } }
          this.emit('response', msg);
          return;
        }
      }
      const res = await fetch(this.url, {
        method: this.method,
        headers: this.headers,
        body: this.method === 'GET' || this.method === 'HEAD' ? undefined : body,
      });
      if (this._timeoutTimer) clearTimeout(this._timeoutTimer);
      const msg = new IncomingMessage(res);
      if (this._callback) { try { this._callback(msg); } catch (e) { this.emit('error', e); return; } }
      this.emit('response', msg);
    } catch (e) {
      if (this._timeoutTimer) clearTimeout(this._timeoutTimer);
      this.emit('error', e);
    }
  }
}

function request(input, options, callback) {
  // bentuk https.request(url, options, cb) / (options, cb)
  if (typeof options === 'function') { callback = options; options = undefined; }
  if (typeof input === 'string' && options === undefined) options = undefined;
  return new ClientRequest(input, options, callback);
}

function get(input, options, callback) {
  if (typeof options === 'function') { callback = options; options = undefined; }
  const o = { ...(typeof input === 'object' && input && !/^https?:/.test(String(input)) ? input : {}), ...(options || {}) };
  o.method = 'GET';
  const req = new ClientRequest(input, o, callback);
  req.end();
  return req;
}

module.exports = { Agent, request, get, ClientRequest, IncomingMessage, globalAgent: new Agent({}) };
// 🟩 FIX-IP: helper relay diekspos agar kode src/ (okeconnect.js) bisa
//   menampilkan IP egress yang SEBENARNYA dilihat OkeConnect (panel admin).
module.exports.__EGRESS_RELAY = __EGRESS_RELAY;
module.exports.default = module.exports;
module.exports.Agent = Agent;
