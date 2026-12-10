// ============================================================
// express shim untuk Cloudflare Workers
// ------------------------------------------------------------
// Bot asli memakai express hanya untuk: health-check GET "/" di port
// panel + middleware json/urlencoded. Di Workers, HTTP server tidak
// ada (mode webhook) → stub: route dicatat saja, listen() no-op.
// ============================================================
function createApp() {
  const routes = [];
  const app = function (req, res) { /* tidak pernah dipanggil di Workers */ };
  app.routes = routes;
  app.use = function (...args) { routes.push({ type: 'use', args }); return app; };
  app.get = function (...args) { routes.push({ type: 'get', args }); return app; };
  app.post = function (...args) { routes.push({ type: 'post', args }); return app; };
  app.all = function (...args) { routes.push({ type: 'all', args }); return app; };
  app.listen = function (port, cb) {
    try { if (typeof cb === 'function') cb(); } catch (e) {}
    return {
      on: function () { return this; },
      close: function (cb) { if (cb) cb(); return this; },
      address: () => ({ port: port || 50123 }),
    };
  };
  app.set = () => app;
  app.engine = () => app;
  app.enable = () => app;
  app.disable = () => app;
  app.enabled = () => true;
  return app;
}

const express = createApp;
express.createApp = createApp;
express.json = function () { return (req, res, next) => next && next(); };
express.urlencoded = function () { return (req, res, next) => next && next(); };
express.static = function () { return (req, res, next) => next && next(); };
express.Router = function () { return createApp(); };
module.exports = express;
module.exports.default = express;
