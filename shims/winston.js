// ============================================================
// 🟩 MERGE-3BOT: winston shim untuk Cloudflare Workers
// ------------------------------------------------------------
// Modul PPOB (dari BOT-DIGITAL BUYER) memakai winston utk logger
// file (bot-dor-error.log / bot-dor-combined.log). Di Workers tidak
// ada disk — shim ini mensimulasikan API winston yang dipakai ppob.js:
//   winston.createLogger({ level, format, transports })
//   winston.format.combine / timestamp / printf / simple
//   winston.transports.File / Console
//   logger.info/warn/error/debug/verbose/silly/add/close/child
// Semua log diarahkan ke console (terlihat via `wrangler tail`).
// File transport = no-op (tidak menulis ke VFS agar tidak membebani
// DO storage; log bot cukup dari console).
// ============================================================

function __fmtArgs(args) {
    try { return args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '); }
    catch (e) { return args.join(' '); }
}

class __ShimTransport {
    constructor(opts) { this.opts = opts || {}; this.level = this.opts.level || 'info'; this.silent = !!this.opts.silent; }
    log(info, cb) {
        try {
            if (this.silent) { if (cb) cb(); return; }
            const msg = typeof info === 'string' ? info : ((info && info.message) || '');
            const line = (info && info.__shimPrefix ? info.__shimPrefix : '') + String(msg);
            if (this.__console === 'error') console.error(line);
            else if (this.__console === 'warn') console.warn(line);
            else console.log(line);
        } catch (e) {}
        if (cb) cb();
    }
}

const format = {
    combine: (...fns) => ({ __combine: fns }),
    timestamp: (opts) => ({ __timestamp: true, __fmt: (opts && opts.format) || 'YYYY-MM-DD HH:mm:ss' }),
    printf: (fn) => ({ __printf: fn }),
    simple: () => ({ __simple: true }),
    json: () => ({ __json: true }),
    colorize: () => ({}),
    label: (opts) => ({ __label: opts && opts.label }),
    errors: () => ({}),
    splat: () => ({}),
};

// Wrapper format chaining ala winston: combine(timestamp(), printf(fn))
// -> hasil akhir dipakai logger saat mengubah {level,message,timestamp}
// menjadi satu baris string.
function __applyFormatChain(chain, info) {
    try {
        const parts = (chain && chain.__combine) || [];
        let meta = Object.assign({}, info);
        for (const p of parts) {
            if (p && p.__timestamp) {
                const d = new Date();
                meta.timestamp = (p.__fmt === 'iso' || !p.__fmt)
                    ? d.toISOString()
                    : d.toISOString().replace('T', ' ').replace('Z', '').split('.')[0];
            }
        }
        for (const p of parts) {
            if (p && p.__printf) return String(p.__printf(meta));
        }
        if (chain && chain.__simple) return `[${meta.level.toUpperCase()}] ${meta.message}`;
        return meta.message || JSON.stringify(meta);
    } catch (e) { return (info && info.message) || String(info); }
}

class Logger {
    constructor(opts) {
        this.opts = opts || {};
        this.level = this.opts.level || 'info';
        this.transports = Array.isArray(this.opts.transports) ? this.opts.transports.slice() : [];
        this.__fmtChain = this.opts.format || null;
        this.__silent = !!this.opts.silent;
        this.exceptions = { handle: () => {}, unhandle: () => {} };
        this.rejections = { handle: () => {}, unhandle: () => {} };
    }
    __write(level, args) {
        if (this.__silent) return;
        try {
            const info = { level, message: args.length === 1 ? String(args[0]) : __fmtArgs(args) };
            const line = this.__fmtChain ? __applyFormatChain(this.__fmtChain, info) : info.message;
            const fileT = this.transports.find((t) => t instanceof __ShimTransport && t.opts && t.opts.__isFile);
            const isErr = level === 'error' || level === 'crit' || level === 'alert' || level === 'emerg';
            const consoleLine = (fileT && isErr ? '[BOT-ERROR] ' : '') + line;
            if (isErr) console.error(consoleLine);
            else if (level === 'warn') console.warn(consoleLine);
            else console.log(consoleLine);
        } catch (e) {}
    }
    error(...a) { this.__write('error', a); }
    warn(...a) { this.__write('warn', a); }
    info(...a) { this.__write('info', a); }
    http(...a) { this.__write('http', a); }
    verbose(...a) { this.__write('verbose', a); }
    debug(...a) { this.__write('debug', a); }
    silly(...a) { this.__write('silly', a); }
    log(...a) { this.__write('info', a); }
    add(t) { if (t) this.transports.push(t); return this; }
    remove(t) { this.transports = this.transports.filter((x) => x !== t); return this; }
    clear() { this.transports = []; return this; }
    close() {}
    flush() { return Promise.resolve(); }
    query() { return Promise.resolve([]); }
    stream() { return require('node:stream').PassThrough(); }
    child(meta) {
        const self = this;
        const prefix = meta && Object.keys(meta).length ? `[${Object.values(meta).join('][')}] ` : '';
        const c = Object.create(this);
        c.__write = function (level, args) {
            if (self.__silent) return;
            try {
                const info = { level, message: args.length === 1 ? String(args[0]) : __fmtArgs(args), __shimPrefix: prefix };
                const line = self.__fmtChain ? __applyFormatChain(self.__fmtChain, info) : info.message;
                if (level === 'error') console.error(line); else if (level === 'warn') console.warn(line); else console.log(line);
            } catch (e) {}
        };
        return c;
    }
    on() { return this; }
    once() { return this; }
    off() { return this; }
    emit() {}
}

function createLogger(opts) { return new Logger(opts); }

const transports = {
    File: function FileTransport(opts) { const t = new __ShimTransport(opts); t.opts = Object.assign({ __isFile: true }, opts || {}); t.__console = (opts && opts.level === 'error') ? 'error' : 'log'; return t; },
    Console: function ConsoleTransport(opts) { const t = new __ShimTransport(opts); t.__console = 'log'; return t; },
    Stream: function StreamTransport(opts) { return new __ShimTransport(opts); },
    DailyRotateFile: transports_FileFactory(),
};
function transports_FileFactory() {
    return function DailyRotateFileTransport(opts) { const t = new __ShimTransport(opts); t.opts = Object.assign({ __isFile: true }, opts || {}); return t; };
}

module.exports = {
    createLogger,
    format,
    transports,
    Logger,
    addColors: () => {},
    add: () => {},
    // instance-level API (winston.loggers / default logger)
    loggers: { add: () => new Logger({}), get: () => new Logger({}), has: () => false },
    // default logger ala winston.log()
    log: (...a) => { try { console.log(__fmtArgs(a.slice(1))); } catch (e) {} },
    error: (...a) => console.error(__fmtArgs(a)),
    warn: (...a) => console.warn(__fmtArgs(a)),
    info: (...a) => console.log(__fmtArgs(a)),
    level: 'info',
    exitOnError: false,
    setLevels: () => {},
    cli: () => {},
};
module.exports.default = module.exports;
