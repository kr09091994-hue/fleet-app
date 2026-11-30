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
  databaseUrl: env.DATABASE_URL || 'postgres://fleet:fleet@127.0.0.1:5432/fleet',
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
    baseUrl: env.SAMSARA_BASE_URL || 'https://api.samsara.com',
    webhookSecret: env.SAMSARA_WEBHOOK_SECRET || '', // base64 secret from Samsara webhook settings
    pollSeconds: Number(env.SAMSARA_POLL_SECONDS || 120),
    demoMode: bool(env.SAMSARA_DEMO_MODE, false), // generate fake alerts/stats when no token (for demos)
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
