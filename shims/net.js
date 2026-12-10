// net shim (Workers) — modul net tidak dipakai langsung oleh logika bot
// (hanya di-inject ke CTX). Socket stub minimal agar require tidak error.
const { EventEmitter } = require('node:events');

class Socket extends EventEmitter {
  constructor(opts) { super(); this.options = opts || {}; this.writable = true; this.readable = true; }
  connect() { return this; }
  write() { return false; }
  end() {}
  destroy() {}
  setNoDelay() {}
  setTimeout() {}
}

module.exports = {
  Socket,
  Stream: Socket,
  isIP: (s) => (/^\d+\.\d+\.\d+\.\d+$/.test(s) ? 4 : (s.includes(':') ? 6 : 0)),
  isIPv4: (s) => /^\d+\.\d+\.\d+\.\d+$/.test(s),
  isIPv6: (s) => s.includes(':'),
  createConnection: () => new Socket(),
  connect: () => new Socket(),
  createServer: () => ({ listen() {}, close() {}, on() {} }),
};
module.exports.default = module.exports;
