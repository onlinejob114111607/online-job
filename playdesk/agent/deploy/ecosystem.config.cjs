/* global module, __dirname */
// pm2 (ويندوز/لابتوب الكاشير):
//   npm i -g pm2 pm2-windows-startup && pm2-startup install
//   pm2 start agent/deploy/ecosystem.config.cjs && pm2 save
module.exports = {
  apps: [
    {
      name: 'playdesk-agent',
      script: 'dist/index.js',
      args: 'run',
      cwd: __dirname + '/..',
      autorestart: true,
      restart_delay: 5000,
      max_memory_restart: '200M',
    },
  ],
};
