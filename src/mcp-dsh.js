/**
 * DSH-native MCP integration for organization employees.
 *
 * Each employee Agent gets its own Agent-scoped MCP client host. Servers are
 * mounted with DSH's own `@deepseek-ai/dsh-mcp-client` (tools, resources,
 * instructions, reconnect and validation), so MCP tools are scoped to that
 * employee and disappear when its scope is disposed. Only this module depends
 * on DSH runtime packages; tests inject a fake runtime instead of importing it.
 */

import * as McpClient from '@deepseek-ai/dsh-mcp-client'
import { createScope } from '@deepseek-ai/dsh-scope'

const DEFAULT_STARTUP_TIMEOUT_MS = 30_000

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error ?? '未知错误')
}

function withStartupBudget(config) {
  if (!config || typeof config !== 'object') return config
  if (config.startupTimeoutMs === undefined) {
    return { ...config, startupTimeoutMs: DEFAULT_STARTUP_TIMEOUT_MS }
  }
  return config
}

function validateConfig(config, index) {
  const input = withStartupBudget(config)
  try {
    // McpClientHost.validate only reads its arguments; calling it without
    // constructing a host avoids registering a service for a save-only check.
    McpClient.McpClientHost.prototype.validate.call(
      McpClient.McpClientHost.prototype,
      input,
      ['mcpServers', String(index)],
    )
  } catch (error) {
    throw new Error(`MCP 服务器「${input.serverName}」配置无效：${errorMessage(error)}`)
  }
}

function describeStatus(status) {
  if (!status || typeof status !== 'object') return '未知状态'
  if (status.state === 'connected') return ''
  if (status.lastError) return `${status.state}：${status.lastError}`
  if (status.reason) return `${status.state}：${status.reason}`
  return String(status.state || '未知状态')
}

/** Validate server configs through DSH's mcp-client schema and policies. */
export async function validate(configs) {
  for (let index = 0; index < configs.length; index += 1) {
    validateConfig(configs[index], index)
  }
}

/**
 * Mount one employee's MCP servers in an Agent-scoped Cordis scope.
 * Per-server activation failures are returned in `warnings`; agent creation
 * continues with whatever servers did connect.
 */
export async function mount({ ctx, agent, servers }) {
  if (!Array.isArray(servers) || servers.length === 0) {
    return { warnings: [], async dispose() {} }
  }
  const scope = createScope(ctx, agent)
  // Explicit cleanup is required: disposing the employee Agent handle does not
  // dispose this plugin-minted scope. The effect is a backstop for any path
  // that tears down the Agent without going through our dispose routine.
  if (agent?.ctx && typeof agent.ctx.effect === 'function') {
    agent.ctx.effect(() => async () => {
      await scope.dispose()
    }, 'organization:employee-mcp')
  }
  const warnings = []
  try {
    const host = new McpClient.McpClientHost(scope.ctx.isolate('mcpClientHost'))
    const started = []
    for (let index = 0; index < servers.length; index += 1) {
      const config = withStartupBudget(servers[index])
      let resolved
      try {
        resolved = host.validate(config, ['mcpServers', String(index)])
      } catch (error) {
        warnings.push({
          serverName: config.serverName,
          error: `配置无效：${errorMessage(error)}`,
        })
        continue
      }
      try {
        started.push({ serverName: config.serverName, instance: host.mount(resolved) })
      } catch (error) {
        warnings.push({ serverName: config.serverName, error: errorMessage(error) })
      }
    }
    await Promise.all(started.map(async ({ serverName, instance }) => {
      try {
        const status = await instance.ready
        const detail = describeStatus(status?.current?.())
        if (detail) warnings.push({ serverName, error: detail })
      } catch (error) {
        warnings.push({ serverName, error: errorMessage(error) })
      }
    }))
    return {
      warnings,
      async dispose() {
        await scope.dispose()
      },
    }
  } catch (error) {
    try {
      await scope.dispose()
    } catch {
      // The original mount error is the useful diagnostic.
    }
    throw error
  }
}

export default { validate, mount }
