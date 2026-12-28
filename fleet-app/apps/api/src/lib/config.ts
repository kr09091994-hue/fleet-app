// Central configuration — every value comes from environment variables (see .env.example).
const env = process.env;

function bool(v: string | undefined, d = false) {
  if (v === undefined || v === '') return d;
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

export const config = {
  env: env.NODE_ENV || 'development',
  isProd: env.NODE_ENV === 'production',
  port: Number(env.PORT || 4000),
  appUrl: env.APP_URL || 'http://localhost:5173',
  // DATABASE_URL first; on hosts like Railway the PG* variables (PGHOST, PGUSER, PGPASSWORD, PGDATABASE, PGPORT) also work.
  // '' tells the pg driver to use those PG* variables.
  databaseUrl: env.DATABASE_URL || env.DATABASE_PRIVATE_URL || (env.PGHOST ? '' : 'postgres://fleet:fleet@127.0.0.1:5432/fleet'),
  databaseSsl: bool(env.DATABASE_SSL, false),
  timezone: env.COMPANY_TIMEZONE || 'America/Chicago',
  companyName: env.COMPANY_NAME || 'Atlantic Union',
  sessionDays: Number(env.SESSION_DAYS || 14),
  driverSessionDays: Number(env.DRIVER_SESSION_DAYS || 30),

  storage: {
    driver: (env.STORAGE_DRIVER || 'local') as 'local' | 's3',
    // On Railway, a volume mounted on the app (e.g. at /data) is used automatically for uploads.
    localDir: env.STORAGE_LOCAL_DIR || (env.RAILWAY_VOLUME_MOUNT_PATH ? `${env.RAILWAY_VOLUME_MOUNT_PATH}/uploads` : './data/uploads'),
    persistentVolume: !!(env.RAILWAY_VOLUME_MOUNT_PATH || env.STORAGE_LOCAL_DIR),
    s3Endpoint: env.S3_ENDPOINT || '', // e.g. https://<account>.r2.cloudflarestorage.com or https://s3.us-east-1.amazonaws.com
    s3Region: env.S3_REGION || 'auto',
    s3Bucket: env.S3_BUCKET || '',
    s3AccessKey: env.S3_ACCESS_KEY_ID || '',
    s3SecretKey: env.S3_SECRET_ACCESS_KEY || '',
    maxBytes: Number(env.UPLOAD_MAX_BYTES || 15 * 1024 * 1024),
  },

  samsara: {
    apiToken: env.SAMSARA_API_TOKEN || '',
    apiTokenEx: env.SAMSARA_API_TOKEN_EX || '', // optional second Samsara account
    apiTokenDl: env.SAMSARA_API_TOKEN_DL || env.SAMSARA_API_DRG || '', // optional third Samsara account (Dreamline Group Inc)
    baseUrl: env.SAMSARA_BASE_URL || 'https://api.samsara.com',
    webhookSecret: env.SAMSARA_WEBHOOK_SECRET || '', // base64 secret from Samsara webhook settings
    pollSeconds: Number(env.SAMSARA_POLL_SECONDS || 120),
    demoMode: bool(env.SAMSARA_DEMO_MODE, false), // generate fake alerts/stats when no token (for demos)
  },

  motive: {
    apiKey: env.MOTIVE_API_KEY || '',
    baseUrl: env.MOTIVE_BASE_URL || 'https://api.gomotive.com',
    pollSeconds: Number(env.MOTIVE_POLL_SECONDS || 300),
  },

  // Meshy (meshy.ai): makes the 3D models for the yard map (trailers etc.). Key only in Railway: MESHY_API_KEY.
  meshy: {
    apiKey: env.MESHY_API_KEY || '',
    baseUrl: env.MESHY_BASE_URL || 'https://api.meshy.ai',
  },

  telegram: {
    botToken: env.TELEGRAM_BOT_TOKEN || '',
    // Separate bot for check-in / check-out photos (Railway variable TELEGRAM_CHECKIN_BOT_TOKEN, or Check_in_check_out).
    checkinToken: env.TELEGRAM_CHECKIN_BOT_TOKEN || env.Check_in_check_out || env.CHECK_IN_CHECK_OUT || '',
    // Separate bot for Samsara / Motive alerts (violations with video, device disconnects): Railway variable TELEGRAM_ALERTS_BOT_TOKEN.
    alertsToken: env.TELEGRAM_ALERTS_BOT_TOKEN || env.SAMSARA_ALERT_BOT_TOKEN || '',
    // Shop bot: sends finished work orders to the repair shop's own Telegram group.
    shopToken: env.TELEGRAM_SHOP_BOT_TOKEN || '',
    docsToken: env.TELEGRAM_DOCS_BOT_TOKEN || '',
  },

  email: {
    resendApiKey: env.RESEND_API_KEY || '',
    from: env.EMAIL_FROM || 'Fleet App <fleet@example.com>',
  },

  jobsEnabled: bool(env.JOBS_ENABLED, true),
};

if (config.isProd && config.storage.driver === 'local' && !config.storage.persistentVolume) {
  // Local disk on most cloud hosts is wiped on every deploy — refuse to lose invoices/photos.
  console.warn('[config] WARNING: STORAGE_DRIVER=local in production. Uploaded files may be lost on redeploy. Attach a volume (Railway) or use s3.');
}

// Startup diagnostics (never prints passwords): makes database connection problems obvious in the host's logs.
{
  const src = env.DATABASE_URL ? 'DATABASE_URL' : env.DATABASE_PRIVATE_URL ? 'DATABASE_PRIVATE_URL' : env.PGHOST ? 'PG* variables' : 'built-in default (localhost)';
  let host = env.PGHOST || '';
  try { if (config.databaseUrl) host = new URL(config.databaseUrl).host; } catch { host = '(unparseable URL)'; }
  console.log(`[config] database: from ${src}, host ${host || '(none)'}; storage: ${config.storage.driver} ${config.storage.driver === 'local' ? config.storage.localDir : ''}`);
  if (config.isProd && src.startsWith('built-in')) {
    const names = Object.keys(env).filter((k) => /DATABASE|^PG|POSTGRES/i.test(k)).sort();
    console.error(`[config] ERROR: no database configured. Set DATABASE_URL (Railway: Variables → Add Reference → your Postgres → DATABASE_URL). ` +
      `Database-related variables this app can see: ${names.length ? names.map((n) => `${n}${env[n] ? '' : ' (EMPTY)'}`).join(', ') : 'none'}`);
  }
}
