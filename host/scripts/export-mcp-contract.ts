/**
 * Write the canonical MCP tool contract (JSON Schema) for the Python FastMCP server.
 *
 *   npm run contract:export
 *
 * Source of truth: src/domain/analytics/analytics.schemas.ts. The test suite
 * fails when the committed file is out of date, so re-run this after any
 * schema change and commit the result.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { renderMcpContract } from '../src/domain/analytics/analytics.schemas.js';

const MCP_CONTRACT_PATH = path.resolve(__dirname, '..', '..', 'docs', 'contracts', 'mcp-tool-contract.json');

mkdirSync(path.dirname(MCP_CONTRACT_PATH), { recursive: true });
writeFileSync(MCP_CONTRACT_PATH, renderMcpContract(), 'utf8');
process.stdout.write(`wrote ${path.relative(process.cwd(), MCP_CONTRACT_PATH)}\n`);
