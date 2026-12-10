// http shim (telegraf require('http') hanya utk opsi/agent — stub)
const https = require('./https.js');
module.exports = { ...https, globalAgent: https.globalAgent };
module.exports.default = module.exports;
