/**
 * Check any MCP server against the DataMind tool contract.
 *
 *   npm run contract:verify -- --url <mcp-url>
 *   npm run contract:verify -- --url <mcp-url> --secret-env MY_SECRET_VAR --json
 *
 * The internal service secret is read from the environment (or host/.env),
 * by default INTERNAL_SERVICE_SECRET. It is never printed.
 * Exit code: 0 = conforms, 1 = at least one FAIL, 2 = usage error.
 */
import dotenv from 'dotenv';
import { formatReport, verifyMcpContract } from '../tools/contract/verifyContract.js';

dotenv.config({ quiet: true });

function option(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function main(): Promise<number> {
  const url = option('url') ?? process.env['FAST_MCP_SERVER_URL'];
  const secretEnv = option('secret-env') ?? 'INTERNAL_SERVICE_SECRET';
  const secret = process.env[secretEnv];
  if (!url) {
    process.stderr.write('Usage: npm run contract:verify -- --url <mcp-url> [--secret-env NAME] [--timeout ms] [--json]\n');
    return 2;
  }
  if (!secret || secret.length < 32) {
    process.stderr.write(`${secretEnv} is not set (or shorter than 32 characters). Use the same value the MCP server verifies tokens with.\n`);
    return 2;
  }
  const timeoutMs = Number(option('timeout') ?? 10_000);
  const report = await verifyMcpContract({ url, secret, timeoutMs });
  process.stdout.write(`${process.argv.includes('--json') ? JSON.stringify(report, null, 2) : formatReport(report)}\n`);
  return report.passed ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    process.stderr.write(`contract:verify crashed: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(2);
  },
);