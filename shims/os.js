// os shim (Workers) — hanya info statis; dipakai utk os.tmpdir() & info panel
module.exports = {
  tmpdir: () => '/tmp',
  homedir: () => '/home/worker',
  hostname: () => 'cloudflare-worker',
  platform: () => 'linux',
  arch: () => 'x64',
  type: () => 'Linux',
  release: () => '5.10.0-worker',
  EOL: '\n',
  cpus: () => new Array(4).fill(0).map(() => ({ model: 'Cloudflare Workers Isolate', speed: 1000, times: { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 } })),
  totalmem: () => 128 * 1024 * 1024,
  freemem: () => 64 * 1024 * 1024,
  uptime: () => Math.floor(Date.now() / 1000),
  loadavg: () => [0, 0, 0],
  networkInterfaces: () => ({}),
  userInfo: () => ({ username: 'worker', uid: -1, gid: -1, homedir: '/home/worker' }),
};
module.exports.default = module.exports;
