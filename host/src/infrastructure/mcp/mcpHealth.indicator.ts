import type { HealthIndicator } from '../../application/ports/health.port.js';
import type { IMcpClient } from '../../domain/interfaces/IMcpClient.js';

/**
 * Readiness of the MCP backend actually in use: the live client pings the
 * server over MCP (connection + Host token accepted); the mock is always up.
 */
export function mcpHealthIndicator(client: Pick<IMcpClient, 'isHealthy'>, critical: boolean): HealthIndicator {
  return {
    name: 'mcp_server',
    critical,
    check: async (signal) => {
      if (!(await client.isHealthy(signal))) throw new Error('MCP server is unreachable or rejected the Host');
    },
  };
}
