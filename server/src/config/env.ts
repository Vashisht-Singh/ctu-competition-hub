import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Explicitly load server/.env regardless of process.cwd()
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config();

const smtpHost = (process.env.SMTP_HOST || 'smtp.gmail.com').trim();
const smtpUser = (process.env.SMTP_USER || '').trim();
const rawSmtpPass = (process.env.SMTP_PASSWORD || '').trim();
// Google App Passwords are often copied as 4-char groups separated by spaces; normalize for Gmail SMTP
const smtpPassword = smtpHost.includes('gmail.com') ? rawSmtpPass.replace(/\s+/g, '') : rawSmtpPass;

export const ENV = {
  PORT: process.env.PORT || 5000,
  MONGODB_URI: process.env.MONGODB_URI || 'mongodb+srv://vashishtsandhu_db_user:TJ8jxQgCdpg9fWZ6@cluster0.ixwtbna.mongodb.net/ctu_competition_hub?retryWrites=true&w=majority',
  USE_IN_MEMORY_DB: process.env.USE_IN_MEMORY_DB === 'true' || false,
  JWT_SECRET: process.env.JWT_SECRET || 'ctu_super_secure_jwt_secret_key_2026_dsw_competition_hub',
  JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET || 'ctu_super_secure_refresh_secret_key_2026_dsw_competition_hub',
  NODE_ENV: process.env.NODE_ENV || 'development',
  CLIENT_URL: process.env.CLIENT_URL || 'http://localhost:5173',
  GEMINI_API_KEY: process.env.GEMINI_API_KEY || '',
  SMTP_HOST: smtpHost,
  SMTP_PORT: Number(process.env.SMTP_PORT || 587),
  SMTP_USER: smtpUser,
  SMTP_PASSWORD: smtpPassword,
  EMAIL_FROM: (process.env.EMAIL_FROM || smtpUser || 'noreply@ctuniversity.in').trim(),
  SMTP_SECURE: process.env.SMTP_SECURE === 'true',
  SMTP_TEST_MODE: process.env.SMTP_TEST_MODE === 'true' || !smtpUser || !smtpPassword,
};
