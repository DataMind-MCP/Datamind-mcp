import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  API_PREFIX: z.string().default('/api/v1'),
  CORS_ORIGIN: z.string().url().or(z.literal('*')),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  REDIS_URL: z.string().min(1, 'REDIS_URL is required'),

  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),

  MCP_SERVER_URL: z.string().url('MCP_SERVER_URL must be a valid URL'),
  MCP_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
  DEMO_FALLBACK_MODE: z.coerce.boolean().default(false),

  LLM_PROVIDER: z.enum(['openai', 'gemini', 'groq']).default('openai'),
  LLM_API_KEY: z.string().min(1, 'LLM_API_KEY is required'),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(15000),
  MAX_AGENT_STEPS: z.coerce.number().int().min(1).max(6).default(4),
});

const parsedEnv = envSchema.safeParse(process.env);

if (!parsedEnv.success) {
  console.error('❌ Invalid environment variables:', JSON.stringify(parsedEnv.error.format(), null, 2));
  process.exit(1);
}

export const env = Object.freeze(parsedEnv.data);