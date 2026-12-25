/**
 * OpenAI-compatible Chat Completions adapter for the organization plugin.
 *
 * The adapter is intentionally self-contained (no third-party dependencies and
 * no imports from DSH runtime packages). It maps DSH GenerateOptions and
 * message blocks onto a buffered, non-streaming Chat Completions request and
 * translates the JSON response back into DSH StreamChunk objects.
 */

import { customProviderId } from './contracts.js'

const DEFAULT_BASE_URL = 'https://api.deepseek.com'
const PROVIDER_NAME = 'OpenAI Compatible'
const MAX_ERROR_DETAIL = 500

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== ''
}

/** Join only the text blocks of a DSH content array (or a plain string). */
function joinTextBlocks(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  let text = ''
  for (const block of content) {
    if (isRecord(block) && block.type === 'text' && typeof block.text === 'string') {
      text += block.text
    }
  }
  return text
}

/**
 * Map user content. Images and files have no textual representation in Chat
 * Completions, so they become a short placeholder rather than being dropped or
 * causing a crash. All other DSH-only blocks are ignored.
 */
function userText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  let text = ''
  for (const block of content) {
    if (!isRecord(block)) continue
    if (block.type === 'text' && typeof block.text === 'string') text += block.text
    else if (block.type === 'image') text += '[image omitted]'
    else if (block.type === 'file') text += '[file omitted]'
  }
  return text
}

/** Keep tool call arguments as a raw JSON string; empty arguments default to '{}'. */
function rawToolArguments(value) {
  if (typeof value === 'string') return value.trim() === '' ? '{}' : value
  if (value === undefined || value === null) return '{}'
  try {
    const serialized = JSON.stringify(value)
    return typeof serialized === 'string' && serialized !== '' ? serialized : '{}'
  } catch {
    return '{}'
  }
}

function mapAssistant(message) {
  const blocks = Array.isArray(message.content)
    ? message.content
    : typeof message.content === 'string'
      ? [message.content]
      : []
  let content = ''
  const toolCalls = []
  for (const block of blocks) {
    if (typeof block === 'string') {
      content += block
      continue
    }
    if (!isRecord(block)) continue
    if (block.type === 'text' && typeof block.text === 'string') {
      content += block.text
      continue
    }
    if (block.type !== 'tool-call') continue
    const id = isNonEmptyString(block.id) ? block.id : `call_${toolCalls.length}`
    const name = typeof block.name === 'string' ? block.name : ''
    toolCalls.push({
      id,
      type: 'function',
      function: { name, arguments: rawToolArguments(block.arguments) },
    })
  }
  const mapped = { role: 'assistant' }
  // Tool-call-only assistant messages omit content; everything else keeps it,
  // including an explicit empty string.
  if (content !== '' || toolCalls.length === 0) mapped.content = content
  if (toolCalls.length > 0) mapped.tool_calls = toolCalls
  return mapped
}

function mapTool(message) {
  const toolCallId = isNonEmptyString(message.toolCallId)
    ? message.toolCallId
    : isRecord(message.source) && isNonEmptyString(message.source.callId)
      ? message.source.callId
      : ''
  return {
    role: 'tool',
    tool_call_id: toolCallId,
    content: joinTextBlocks(message.content),
  }
}

async function userContent(content, readImage) {
  if (typeof readImage !== 'function') return userText(content)
  const blocks = Array.isArray(content) ? content : []
  const hasImage = blocks.some((block) => isRecord(block) && block.type === 'image' && isRecord(block.attachment))
  if (!hasImage) return userText(content)
  const parts = []
  let text = ''
  const flushText = () => {
    if (text !== '') {
      parts.push({ type: 'text', text })
      text = ''
    }
  }
  for (const block of blocks) {
    if (typeof block === 'string') {
      text += block
      continue
    }
    if (!isRecord(block)) continue
    if (block.type === 'text' && typeof block.text === 'string') {
      text += block.text
      continue
    }
    if (block.type === 'image' && isRecord(block.attachment)) {
      flushText()
      try {
        const stored = await readImage(block.attachment)
        const data = stored && stored.data !== undefined ? stored.data : stored
        if (!(data instanceof Uint8Array)) throw new Error('image bytes unavailable')
        const mediaType = isNonEmptyString(block.attachment.mediaType)
          ? block.attachment.mediaType
          : 'image/png'
        parts.push({
          type: 'image_url',
          image_url: { url: `data:${mediaType};base64,${Buffer.from(data).toString('base64')}` },
        })
      } catch {
        text += '[image omitted]'
      }
      continue
    }
    if (block.type === 'file') {
      text += '[file omitted]'
    }
  }
  flushText()
  if (parts.every((part) => part.type === 'text')) return parts.map((part) => part.text).join('')
  return parts
}

async function mapMessages(options, readImage) {
  const messages = []
  if (isNonEmptyString(options.system)) {
    messages.push({ role: 'system', content: options.system })
  }
  for (const message of Array.isArray(options.messages) ? options.messages : []) {
    if (!isRecord(message)) continue
    switch (message.role) {
      case 'system':
        messages.push({ role: 'system', content: joinTextBlocks(message.content) })
        break
      case 'developer':
        messages.push({ role: 'developer', content: joinTextBlocks(message.content) })
        break
      case 'user':
        messages.push({ role: 'user', content: await userContent(message.content, readImage) })
        break
      case 'assistant':
        messages.push(mapAssistant(message))
        break
      case 'tool':
        messages.push(mapTool(message))
        break
      default:
        // Unknown roles are ignored rather than crashing the request.
        break
    }
  }
  return messages
}

function mapTools(tools) {
  if (!Array.isArray(tools)) return []
  const mapped = []
  for (const tool of tools) {
    if (!isRecord(tool) || !isNonEmptyString(tool.name)) continue
    mapped.push({
      type: 'function',
      function: {
        name: tool.name,
        description: typeof tool.description === 'string' ? tool.description : '',
        parameters: isRecord(tool.parameters)
          ? tool.parameters
          : { type: 'object', properties: {} },
      },
    })
  }
  return mapped
}

function chatCompletionsUrl(baseUrl) {
  const source = isNonEmptyString(baseUrl) ? baseUrl.trim() : DEFAULT_BASE_URL
  const trimmed = source.replace(/\/+$/, '')
  if (/\/chat\/completions$/i.test(trimmed)) return trimmed
  return `${trimmed}/chat/completions`
}

async function readBody(response) {
  if (response && typeof response.text === 'function') return await response.text()
  if (response && typeof response.json === 'function') {
    const parsed = await response.json()
    return JSON.stringify(parsed ?? null)
  }
  return ''
}

function responseStatus(response) {
  if (Number.isInteger(response?.status)) return response.status
  return response?.ok === false ? 500 : 200
}

function redactSecret(text, secret) {
  if (typeof secret !== 'string' || secret === '') return text
  return text.split(secret).join('[redacted]')
}

function sanitizeDetail(text, secret) {
  const safe = redactSecret(String(text ?? ''), secret).trim()
  if (safe.length <= MAX_ERROR_DETAIL) return safe
  return `${safe.slice(0, MAX_ERROR_DETAIL)}…`
}

function extractErrorMessage(parsed) {
  if (!isRecord(parsed)) return ''
  const error = parsed.error
  if (typeof error === 'string') return error.trim()
  if (isRecord(error) && typeof error.message === 'string') return error.message.trim()
  if (typeof parsed.message === 'string') return parsed.message.trim()
  if (isRecord(error) && typeof error.code === 'string') return error.code.trim()
  return ''
}

function failureStatus(status) {
  return Number.isInteger(status) && status >= 100 && status <= 599 ? status : undefined
}

function failureError(message, code, status, secret) {
  const safeMessage = redactSecret(message, secret)
  const error = new Error(safeMessage)
  error.code = code
  if (Number.isInteger(status)) error.status = status
  const safeStatus = failureStatus(status)
  error.failure = {
    message: safeMessage,
    code,
    ...(safeStatus === undefined ? {} : { status: safeStatus }),
  }
  return error
}

function providerHttpError(status, statusText, rawBody, secret) {
  let detail = ''
  const raw = typeof rawBody === 'string' ? rawBody : ''
  if (raw.trim() !== '') {
    try {
      detail = extractErrorMessage(JSON.parse(raw))
    } catch {
      // Non-JSON error bodies are used verbatim (redacted and truncated below).
    }
    if (detail === '') detail = raw
  }
  if (detail === '') detail = typeof statusText === 'string' ? statusText : ''
  const label = isNonEmptyString(statusText) ? `${status} ${statusText.trim()}` : String(status)
  const suffix = sanitizeDetail(detail, secret)
  const message = `OpenAI-compatible request failed (${label})${suffix === '' ? '' : `: ${suffix}`}`
  return failureError(message, `HTTP_${status}`, status, secret)
}

function providerReportedError(status, rawBody, secret) {
  let detail = ''
  try {
    detail = extractErrorMessage(JSON.parse(rawBody))
  } catch {
    detail = rawBody
  }
  if (detail === '') detail = 'provider returned an error'
  const message = `OpenAI-compatible provider error: ${sanitizeDetail(detail, secret)}`
  return failureError(message, 'PROVIDER_ERROR', status, secret)
}

function invalidResponseError(message, status, secret) {
  return failureError(message, 'INVALID_RESPONSE', status, secret)
}

function abortedError() {
  const error = new Error('OpenAI-compatible request aborted')
  error.name = 'AbortError'
  error.code = 'ABORTED'
  error.failure = { message: error.message, code: 'ABORTED' }
  return error
}

function responseText(content) {
  if (typeof content === 'string') return content
  if (isRecord(content) && typeof content.text === 'string') return content.text
  if (!Array.isArray(content)) return ''
  let text = ''
  for (const part of content) {
    if (typeof part === 'string') {
      text += part
      continue
    }
    if (!isRecord(part) || typeof part.text !== 'string') continue
    if (part.type === undefined || part.type === 'text' || part.type === 'output_text') {
      text += part.text
    }
  }
  return text
}

function responseToolCalls(message) {
  const rawCalls = Array.isArray(message.tool_calls) ? message.tool_calls : []
  const calls = []
  for (let index = 0; index < rawCalls.length; index += 1) {
    const call = rawCalls[index]
    if (!isRecord(call)) continue
    const fn = isRecord(call.function) ? call.function : {}
    const id = isNonEmptyString(call.id) ? call.id : `call_${index}`
    const name = typeof fn.name === 'string' ? fn.name : ''
    const argumentsValue = fn.arguments === undefined ? call.arguments : fn.arguments
    calls.push({ id, name, arguments: rawToolArguments(argumentsValue) })
  }
  return calls
}

function finishKind(finishReason) {
  if (finishReason === 'tool_calls' || finishReason === 'function_call') return 'tool-calls'
  if (finishReason === 'length') return 'max-tokens'
  return 'stop'
}

function tokenCount(value) {
  const number = typeof value === 'number'
    ? value
    : typeof value === 'string' && value.trim() !== ''
      ? Number(value)
      : NaN
  if (!Number.isFinite(number) || number <= 0) return 0
  return Math.trunc(number)
}

function convertUsage(rawUsage) {
  if (!isRecord(rawUsage)) return undefined
  if (rawUsage.prompt_tokens === undefined && rawUsage.completion_tokens === undefined) {
    return undefined
  }
  const prompt = tokenCount(rawUsage.prompt_tokens)
  const completion = tokenCount(rawUsage.completion_tokens)
  const details = isRecord(rawUsage.prompt_tokens_details)
    ? rawUsage.prompt_tokens_details
    : undefined
  const cacheValue = details && details.cached_tokens !== undefined && details.cached_tokens !== null
    ? details.cached_tokens
    : rawUsage.prompt_cache_hit_tokens
  const hasCache = cacheValue !== undefined && cacheValue !== null
  const cached = hasCache ? Math.min(tokenCount(cacheValue), prompt) : 0
  const usage = {
    inputTokens: Math.max(0, prompt - cached),
    outputTokens: completion,
    totalTokens: prompt + completion,
  }
  if (hasCache) usage.cacheReadTokens = cached
  const completionDetails = isRecord(rawUsage.completion_tokens_details)
    ? rawUsage.completion_tokens_details
    : undefined
  const reasoningValue = completionDetails?.reasoning_tokens
  if (typeof reasoningValue === 'number' && Number.isFinite(reasoningValue)) {
    usage.reasoningTokens = Math.max(0, Math.trunc(reasoningValue))
  }
  return usage
}

/**
 * Convert an OpenAI-compatible response message into DSH chunks. Reasoning
 * comes first, then text, then each tool call. Indices are sequential and
 * unique across all blocks.
 */
function responseChunks(message, finishReason, rawUsage) {
  const reasoning = typeof message.reasoning_content === 'string' ? message.reasoning_content : ''
  const text = responseText(message.content)
  const toolCalls = responseToolCalls(message)
  return {
    reasoning,
    text,
    toolCalls,
    kind: finishKind(finishReason),
    usage: convertUsage(rawUsage),
  }
}

/**
 * Create an OpenAI-compatible adapter that resolves its route through
 * `resolveRoute(provider)` on every request. The resolver is expected to
 * return the raw employee-shaped route object
 * `{ id, apiKey, baseUrl, model, ... }`, or undefined when no route exists.
 *
 * @param {{
 *   resolveRoute?: (provider: string) => any,
 *   fetchImpl?: typeof fetch,
 * }} [options]
 */
export function createOpenAiAdapter({ resolveRoute, fetchImpl = globalThis.fetch, readImage } = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('OpenAI-compatible adapter requires a fetch implementation')
  }

  const adapter = {
    /** DSH resolver info; the id must equal the provider id being registered. */
    providerInfo(provider) {
      return { id: provider, name: PROVIDER_NAME }
    },

    /**
     * LlmRuntime calls these base LlmAdapter methods even when the adapter is a
     * plain object rather than a subclass, so mirror the base defaults here.
     */
    providerRetryPolicy(_provider) {
      return undefined
    },

    imageRequestPricing(_provider, _model) {
      return undefined
    },

    imageRequestTarget(_provider, _model, image) {
      return {
        width: image.width,
        height: image.height,
        maxImageBytes: image.bytes,
        imageTargetBytes: image.bytes,
      }
    },

    listModels(provider) {
      const route = typeof resolveRoute === 'function' ? resolveRoute(provider) : undefined
      if (isRecord(route) && isNonEmptyString(route.model)) {
        return Promise.resolve([{ provider, id: route.model, name: route.model }])
      }
      return Promise.resolve([])
    },

    resolveModel(provider, model) {
      return Promise.resolve({ provider, id: model, name: model })
    },

    async prepareCall(provider, model, signal) {
      return {
        model: await adapter.resolveModel(provider, model, signal),
        stream: (options) => adapter.stream(options),
      }
    },

    /**
     * @param {any} options DSH GenerateOptions
     * @returns {AsyncGenerator<any>} DSH StreamChunk objects
     */
    async *stream(options) {
      const opts = isRecord(options) ? options : {}
      const route = typeof resolveRoute === 'function' ? resolveRoute(opts.provider) : undefined
      if (!isRecord(route)) throw new Error('未找到自定义模型配置')

      const apiKey = isNonEmptyString(route.apiKey) ? route.apiKey.trim() : ''
      if (apiKey === '') throw new Error('未配置自定义模型 API Key')

      const signal = opts.signal
      if (signal?.aborted) throw abortedError()

      const model = opts.model || route.model
      const messages = await mapMessages(opts, readImage)
      const tools = mapTools(opts.tools)
      const body = {
        model,
        stream: false,
        messages,
      }
      if (tools.length > 0) body.tools = tools
      if (typeof opts.temperature === 'number' && Number.isFinite(opts.temperature)) {
        body.temperature = opts.temperature
      }
      if (typeof opts.maxTokens === 'number' && Number.isFinite(opts.maxTokens)) {
        body.max_tokens = opts.maxTokens
      }
      if (Array.isArray(opts.stop) && opts.stop.length > 0) body.stop = opts.stop

      const url = chatCompletionsUrl(route.baseUrl)
      let response
      try {
        response = await fetchImpl(url, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${apiKey}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify(body),
          signal,
        })
      } catch (error) {
        if (signal?.aborted) throw abortedError()
        throw error
      }
      if (signal?.aborted) throw abortedError()

      let rawBody
      try {
        rawBody = await readBody(response)
      } catch (error) {
        if (signal?.aborted) throw abortedError()
        throw error
      }
      if (signal?.aborted) throw abortedError()

      const status = responseStatus(response)
      const ok = typeof response?.ok === 'boolean'
        ? response.ok
        : status >= 200 && status < 300
      if (!ok) throw providerHttpError(status, response?.statusText, rawBody, apiKey)

      let parsed
      try {
        parsed = rawBody.trim() === '' ? undefined : JSON.parse(rawBody)
      } catch {
        throw invalidResponseError('OpenAI-compatible response was not valid JSON', status, apiKey)
      }
      if (isRecord(parsed) && parsed.error !== undefined && parsed.error !== null) {
        throw providerReportedError(status, rawBody, apiKey)
      }

      const choice = Array.isArray(parsed?.choices) ? parsed.choices[0] : undefined
      const message = isRecord(choice) && isRecord(choice.message) ? choice.message : undefined
      if (!message) {
        throw invalidResponseError(
          'OpenAI-compatible response is missing choices[0].message',
          status,
          apiKey,
        )
      }

      const chunks = responseChunks(message, choice.finish_reason, parsed.usage)
      let index = 0
      if (chunks.reasoning !== '') {
        const current = index
        index += 1
        yield { type: 'block-start', index: current, blockType: 'reasoning' }
        yield { type: 'reasoning-delta', index: current, text: chunks.reasoning }
        yield {
          type: 'block-end',
          index: current,
          block: { type: 'reasoning', text: chunks.reasoning },
        }
      }
      if (chunks.text !== '') {
        const current = index
        index += 1
        yield { type: 'block-start', index: current, blockType: 'text' }
        yield { type: 'text-delta', index: current, text: chunks.text }
        yield {
          type: 'block-end',
          index: current,
          block: { type: 'text', text: chunks.text },
        }
      } else if (chunks.reasoning === '' && chunks.toolCalls.length === 0) {
        // A successful response with no content still produces a valid empty
        // text block so the DSH message has a well-formed content array.
        const current = index
        index += 1
        yield { type: 'block-start', index: current, blockType: 'text' }
        yield {
          type: 'block-end',
          index: current,
          block: { type: 'text', text: '' },
        }
      }
      for (const call of chunks.toolCalls) {
        const current = index
        index += 1
        yield { type: 'block-start', index: current, blockType: 'tool-call' }
        yield {
          type: 'tool-call-delta',
          index: current,
          id: call.id,
          name: call.name,
          argumentsDelta: call.arguments,
        }
        yield {
          type: 'block-end',
          index: current,
          block: {
            type: 'tool-call',
            id: call.id,
            name: call.name,
            arguments: call.arguments,
          },
        }
      }
      if (chunks.usage !== undefined) {
        yield { type: 'usage', usage: chunks.usage }
      }
      yield { type: 'finish', reason: { kind: chunks.kind } }
    },
  }
  return adapter
}

function enabledProviderIds(employees, projectId) {
  if (!Array.isArray(employees)) return []
  const ids = []
  const seen = new Set()
  for (const employee of employees) {
    if (!isRecord(employee)) continue
    if (!isNonEmptyString(employee.id) || !isNonEmptyString(employee.apiKey)) continue
    const provider = customProviderId(projectId, employee.id)
    if (!seen.has(provider)) {
      seen.add(provider)
      ids.push(provider)
    }
  }
  return ids
}

/**
 * Create the adapter that the organization plugin registers with
 * `ctx.llm.registerAdapter(providers, adapter)`.
 *
 * Provider ids are scoped to a project; the employee (and therefore apiKey,
 * baseUrl and model) is read via `getEmployee(employeeId)` on every request,
 * never cached.
 *
 * The returned object also exposes `syncProviders(employees)`, which is a
 * pure helper returning the provider ids for employees with a non-empty
 * apiKey. It does not register anything itself: call
 * `ctx.llm.registerAdapter(ids, adapter)` for the initial non-empty list,
 * then `handle.replace(adapter.syncProviders(employees))` when keys change.
 * An empty list cannot be registered; keep or dispose the existing handle
 * instead.
 *
 * @param {{
 *   getEmployee: (id: string) => any,
 *   projectId: string,
 *   fetchImpl?: typeof fetch,
 * }} options
 */
export function createOrgAdapter({ getEmployee, projectId, fetchImpl = globalThis.fetch, readImage } = {}) {
  if (typeof getEmployee !== 'function') {
    throw new Error('createOrgAdapter requires getEmployee(id)')
  }
  if (!isNonEmptyString(projectId)) {
    throw new Error('createOrgAdapter requires projectId')
  }
  const prefix = customProviderId(projectId, '')
  const adapter = createOpenAiAdapter({
    resolveRoute(provider) {
      if (typeof provider !== 'string' || !provider.startsWith(prefix)) return undefined
      const employeeId = provider.slice(prefix.length)
      return employeeId === '' ? undefined : getEmployee(employeeId)
    },
    fetchImpl,
    readImage,
  })
  adapter.syncProviders = (employees) => enabledProviderIds(employees, projectId)
  return adapter
}
