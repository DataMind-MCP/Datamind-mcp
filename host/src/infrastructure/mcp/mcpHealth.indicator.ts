import type { HealthIndicator } from '../../application/ports/health.port.js';

/**
 * Probes the Python FastMCP server's HTTP health endpoint.
 * In DEMO_FALLBACK_MODE the host can answer without MCP, so it is non-critical.
 */
export function mcpHealthIndicator(healthUrl: string, critical: boolean): HealthIndicator {
  return {
    name: 'mcp_server',
    critical,
    check: async (signal) => {
      const response = await fetch(healthUrl, { signal, headers: { accept: 'application/json' } });
      // Drain the body so the keep-alive socket is released.
      await response.arrayBuffer();
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
    },
  };
}
