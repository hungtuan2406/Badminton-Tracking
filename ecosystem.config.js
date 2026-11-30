module.exports = {
  apps: [
    {
      name: 'badminton-vision',
      script: './server.js',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '512M',
      env: {
        NODE_ENV: 'development',
        HOST: '0.0.0.0',
        PORT: 3099
      },
      env_production: {
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: 3099,
        DISABLE_LOCAL_HTTPS: '1',
        DATA_DIR: '/var/lib/badminton-vision'
      }
    }
  ]
};
