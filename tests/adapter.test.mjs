import test from 'node:test'
import assert from 'node:assert/strict'
import { createOpenAiAdapter, createOrgAdapter } from '../src/adapter.js'
import { customProviderId } from '../src/contracts.js'

const baseRoute = {
  id: 'emp-1',
  apiKey: 'sk-test-secret',
  baseUrl: 'https://api.example.test/v1',
  model: 'employee-model',
}

function jsonResponse(payload, { status = 200, statusText = 'OK' } = {}) {
  const text = JSON.stringify(payload)
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    headers: { 'content-type': 'application/json' },
    async text() {
      return text
    },
    async json() {
      return JSON.parse(text)
    },
  }
}

function textPayload(text = 'ok') {
  return {
    choices: [
      {
        message: { role: 'assistant', content: text },
        finish_reason: 'stop',
      },
    ],
  }
}

function createFetch(responder) {
  const calls = []
  const fetchImpl = async (url, init) => {
    const call = {
      url,
      init,
      headers: init?.headers,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    }
    calls.push(call)
    return responder(call, calls.length - 1)
  }
  return { fetchImpl, calls }
}

function makeAdapter(responder, route = baseRoute) {
  const { fetchImpl, calls } = createFetch(responder)
  const adapter = createOpenAiAdapter({ resolveRoute: () => route, fetchImpl })
  return { adapter, calls }
}

async function collect(stream) {
  const chunks = []
  for await (const chunk of stream) chunks.push(chunk)
  return chunks
}

test('text response emits ordered text chunks and finish stop', async () => {
  const { adapter, calls } = makeAdapter(async () =>
    jsonResponse({
      choices: [
        {
          message: { role: 'assistant', content: 'Hello world' },
          finish_reason: 'stop',
        },
      ],
    }),
  )
  const signal = new AbortController().signal
  const chunks = await collect(
    adapter.stream({
      provider: 'org-emp-1',
      model: 'request-model',
      system: 'You are helpful.',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
      temperature: 0.2,
      maxTokens: 128,
      stop: ['END'],
      signal,
    }),
  )

  assert.deepEqual(chunks, [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text: 'Hello world' },
    { type: 'block-end', index: 0, block: { type: 'text', text: 'Hello world' } },
    { type: 'finish', reason: { kind: 'stop' } },
  ])

  assert.equal(calls.length, 1)
  const call = calls[0]
  assert.equal(call.url, 'https://api.example.test/v1/chat/completions')
  assert.equal(call.init.method, 'POST')
  assert.deepEqual(call.headers, {
    authorization: 'Bearer sk-test-secret',
    'content-type': 'application/json',
  })
  assert.equal(call.init.signal, signal)
  assert.equal(call.body.model, 'request-model')
  assert.equal(call.body.stream, false)
  assert.equal(call.body.temperature, 0.2)
  assert.equal(call.body.max_tokens, 128)
  assert.deepEqual(call.body.stop, ['END'])
  assert.deepEqual(call.body.messages, [
    { role: 'system', content: 'You are helpful.' },
    { role: 'user', content: 'Hi' },
  ])
  assert.equal('tools' in call.body, false)
  assert.equal(chunks.some((chunk) => chunk.type === 'usage'), false)
})

test('tool calls response emits reasoning and tool blocks with finish tool-calls', async () => {
  const { adapter, calls } = makeAdapter(async () =>
    jsonResponse({
      choices: [
        {
          message: {
            role: 'assistant',
            content: null,
            reasoning_content: 'I should search.',
            tool_calls: [
              {
                id: 'call_1',
                type: 'function',
                function: { name: 'search', arguments: '{"q":"cats"}' },
              },
              {
                id: 'call_2',
                type: 'function',
                function: { name: 'noop', arguments: '' },
              },
            ],
          },
          finish_reason: 'tool_calls',
        },
      ],
    }),
  )

  const chunks = await collect(adapter.stream({ provider: 'org-emp-1', messages: [] }))

  assert.deepEqual(chunks, [
    { type: 'block-start', index: 0, blockType: 'reasoning' },
    { type: 'reasoning-delta', index: 0, text: 'I should search.' },
    {
      type: 'block-end',
      index: 0,
      block: { type: 'reasoning', text: 'I should search.' },
    },
    { type: 'block-start', index: 1, blockType: 'tool-call' },
    {
      type: 'tool-call-delta',
      index: 1,
      id: 'call_1',
      name: 'search',
      argumentsDelta: '{"q":"cats"}',
    },
    {
      type: 'block-end',
      index: 1,
      block: {
        type: 'tool-call',
        id: 'call_1',
        name: 'search',
        arguments: '{"q":"cats"}',
      },
    },
    { type: 'block-start', index: 2, blockType: 'tool-call' },
    {
      type: 'tool-call-delta',
      index: 2,
      id: 'call_2',
      name: 'noop',
      argumentsDelta: '{}',
    },
    {
      type: 'block-end',
      index: 2,
      block: { type: 'tool-call', id: 'call_2', name: 'noop', arguments: '{}' },
    },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ])
  assert.equal(calls[0].body.model, 'employee-model')
})

test('request mapping covers system, tools, assistant tool calls, tool role, and base URL', async () => {
  const { adapter, calls } = makeAdapter(async () => jsonResponse(textPayload('mapped')), {
    ...baseRoute,
    baseUrl: 'https://api.example.test/v1/',
  })
  const signal = new AbortController().signal
  const messages = [
    {
      role: 'system',
      content: [
        { type: 'text', text: 'S1' },
        { type: 'tool-addition', toolName: 'ignored' },
        { type: 'text', text: 'S2' },
      ],
    },
    { role: 'developer', content: [{ type: 'text', text: 'Dev' }] },
    {
      role: 'user',
      content: [
        { type: 'text', text: 'Look: ' },
        { type: 'image', attachment: { id: 'a' } },
        { type: 'file', attachment: { id: 'b' } },
        { type: 'text', text: ' end' },
        { type: 'tool-removal', toolName: 'ignored' },
      ],
    },
    {
      role: 'assistant',
      content: [
        { type: 'reasoning', text: 'hidden' },
        { type: 'text', text: 'Let me check.' },
        { type: 'tool-call', id: 'call_a', name: 'lookup', arguments: '{"id":1}' },
        { type: 'tool-addition', toolName: 'ignored' },
      ],
    },
    {
      role: 'assistant',
      content: [{ type: 'tool-call', id: 'call_b', name: 'empty', arguments: '' }],
    },
    {
      role: 'tool',
      toolCallId: 'call_a',
      content: [
        { type: 'text', text: 'r1' },
        { type: 'text', text: 'r2' },
      ],
    },
    {
      role: 'tool',
      source: { kind: 'tool', callId: 'call_b' },
      content: [{ type: 'text', text: 'fallback' }],
    },
  ]
  const tools = [
    {
      name: 'lookup',
      description: 'Look up',
      parameters: {
        type: 'object',
        properties: { id: { type: 'number' } },
        required: ['id'],
      },
      deferLoading: true,
    },
    {
      name: 'other',
      description: '',
      parameters: { type: 'object', properties: {} },
    },
  ]

  await collect(
    adapter.stream({
      provider: 'org-emp-1',
      model: 'mapped-model',
      system: 'Top system',
      messages,
      tools,
      temperature: 0.3,
      maxTokens: 99,
      stop: ['STOP'],
      signal,
    }),
  )

  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://api.example.test/v1/chat/completions')
  assert.equal(calls[0].init.signal, signal)
  assert.deepEqual(calls[0].body, {
    model: 'mapped-model',
    stream: false,
    messages: [
      { role: 'system', content: 'Top system' },
      { role: 'system', content: 'S1S2' },
      { role: 'developer', content: 'Dev' },
      { role: 'user', content: 'Look: [image omitted][file omitted] end' },
      {
        role: 'assistant',
        content: 'Let me check.',
        tool_calls: [
          {
            id: 'call_a',
            type: 'function',
            function: { name: 'lookup', arguments: '{"id":1}' },
          },
        ],
      },
      {
        role: 'assistant',
        tool_calls: [
          {
            id: 'call_b',
            type: 'function',
            function: { name: 'empty', arguments: '{}' },
          },
        ],
      },
      { role: 'tool', tool_call_id: 'call_a', content: 'r1r2' },
      { role: 'tool', tool_call_id: 'call_b', content: 'fallback' },
    ],
    tools: [
      {
        type: 'function',
        function: {
          name: 'lookup',
          description: 'Look up',
          parameters: {
            type: 'object',
            properties: { id: { type: 'number' } },
            required: ['id'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'other',
          description: '',
          parameters: { type: 'object', properties: {} },
        },
      },
    ],
    temperature: 0.3,
    max_tokens: 99,
    stop: ['STOP'],
  })
  assert.equal('content' in calls[0].body.messages[5], false)
})

test('usage conversion subtracts cached prompt tokens and preserves disjoint counts', async () => {
  const { adapter } = makeAdapter(async () =>
    jsonResponse({
      choices: [
        {
          message: {
            role: 'assistant',
            content: [
              { type: 'text', text: 'Hi ' },
              { type: 'text', text: 'there' },
            ],
          },
          finish_reason: 'stop',
        },
      ],
      usage: {
        prompt_tokens: 100,
        completion_tokens: 30,
        total_tokens: 130,
        prompt_tokens_details: { cached_tokens: 40 },
        prompt_cache_hit_tokens: 10,
        completion_tokens_details: { reasoning_tokens: 7 },
      },
    }),
  )

  const chunks = await collect(adapter.stream({ provider: 'org-emp-1', messages: [] }))

  assert.deepEqual(chunks, [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text: 'Hi there' },
    { type: 'block-end', index: 0, block: { type: 'text', text: 'Hi there' } },
    {
      type: 'usage',
      usage: {
        inputTokens: 60,
        outputTokens: 30,
        totalTokens: 130,
        cacheReadTokens: 40,
        reasoningTokens: 7,
      },
    },
    { type: 'finish', reason: { kind: 'stop' } },
  ])
})

test('usage falls back to prompt_cache_hit_tokens when prompt_tokens_details are absent', async () => {
  const { adapter } = makeAdapter(async () =>
    jsonResponse({
      choices: [
        {
          message: { role: 'assistant', content: 'ok' },
          finish_reason: 'stop',
        },
      ],
      usage: {
        prompt_tokens: 100,
        completion_tokens: 12,
        prompt_cache_hit_tokens: 25,
      },
    }),
  )

  const chunks = await collect(adapter.stream({ provider: 'org-emp-1', messages: [] }))
  const usageChunk = chunks.find((chunk) => chunk.type === 'usage')

  assert.deepEqual(usageChunk, {
    type: 'usage',
    usage: {
      inputTokens: 75,
      outputTokens: 12,
      totalTokens: 112,
      cacheReadTokens: 25,
    },
  })
  assert.equal(chunks.at(-1).type, 'finish')
})

test('HTTP errors include status and provider message without leaking the API key', async () => {
  const detail = `Incorrect API key provided: ${baseRoute.apiKey}. ${'detail '.repeat(200)}`
  const { adapter, calls } = makeAdapter(async () =>
    jsonResponse(
      { error: { message: detail } },
      { status: 401, statusText: 'Unauthorized' },
    ),
  )

  let caught
  try {
    await collect(adapter.stream({ provider: 'org-emp-1', messages: [] }))
  } catch (error) {
    caught = error
  }

  assert.ok(caught instanceof Error)
  assert.equal(caught.status, 401)
  assert.equal(caught.code, 'HTTP_401')
  assert.match(caught.message, /^OpenAI-compatible request failed \(401 Unauthorized\): /)
  assert.match(caught.message, /Incorrect API key provided/)
  assert.match(caught.message, /\[redacted\]/)
  assert.equal(caught.message.includes(baseRoute.apiKey), false)
  assert.equal(String(caught.stack).includes(baseRoute.apiKey), false)
  assert.equal(caught.failure.message, caught.message)
  assert.equal(caught.failure.code, 'HTTP_401')
  assert.equal(caught.failure.status, 401)
  assert.ok(caught.message.length < 700, 'provider detail should be truncated')
  assert.equal(calls.length, 1)
})

test('base URL normalization handles /v1, bare hosts, and /chat/completions overrides', async () => {
  const cases = [
    ['https://api.example.test/v1/', 'https://api.example.test/v1/chat/completions'],
    ['https://api.example.test/v1', 'https://api.example.test/v1/chat/completions'],
    ['https://api.example.test', 'https://api.example.test/chat/completions'],
    [
      'https://api.example.test/v1/chat/completions',
      'https://api.example.test/v1/chat/completions',
    ],
    [
      'https://api.example.test/chat/completions/',
      'https://api.example.test/chat/completions',
    ],
    [undefined, 'https://api.deepseek.com/chat/completions'],
  ]

  for (const [baseUrl, expected] of cases) {
    const { adapter, calls } = makeAdapter(
      async () => jsonResponse(textPayload()),
      { ...baseRoute, baseUrl },
    )
    await collect(adapter.stream({ provider: 'org-emp-1', messages: [] }))
    assert.equal(calls[0].url, expected, `baseUrl ${String(baseUrl)}`)
  }
})

test('empty successful content emits a well-formed empty text block', async () => {
  const { adapter } = makeAdapter(async () =>
    jsonResponse({
      choices: [
        {
          message: { role: 'assistant', content: '' },
          finish_reason: 'stop',
        },
      ],
    }),
  )

  const chunks = await collect(adapter.stream({ provider: 'org-emp-1', messages: [] }))

  assert.deepEqual(chunks, [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'block-end', index: 0, block: { type: 'text', text: '' } },
    { type: 'finish', reason: { kind: 'stop' } },
  ])
})

test('finish_reason length and function_call map to the expected finish kinds', async () => {
  const cases = [
    ['length', 'max-tokens'],
    ['function_call', 'tool-calls'],
    ['content_filter', 'stop'],
  ]

  for (const [finishReason, kind] of cases) {
    const { adapter } = makeAdapter(async () =>
      jsonResponse({
        choices: [
          {
            message: { role: 'assistant', content: 'cut' },
            finish_reason: finishReason,
          },
        ],
      }),
    )
    const chunks = await collect(adapter.stream({ provider: 'org-emp-1', messages: [] }))
    assert.deepEqual(chunks.at(-1), { type: 'finish', reason: { kind } })
  }
})

test('missing route fails clearly without calling fetch', async () => {
  const { fetchImpl, calls } = createFetch(async () => {
    throw new Error('fetch should not be called')
  })
  const adapter = createOpenAiAdapter({ resolveRoute: () => undefined, fetchImpl })

  await assert.rejects(
    () => collect(adapter.stream({ provider: 'org-missing', messages: [] })),
    (error) => error.message === '未找到自定义模型配置',
  )
  assert.equal(calls.length, 0)
})

test('an already-aborted signal throws AbortError without calling fetch', async () => {
  const { adapter, calls } = makeAdapter(async () => jsonResponse(textPayload()))
  const controller = new AbortController()
  controller.abort()

  await assert.rejects(
    () =>
      collect(
        adapter.stream({
          provider: 'org-emp-1',
          messages: [],
          signal: controller.signal,
        }),
      ),
    (error) => {
      assert.equal(error.name, 'AbortError')
      assert.equal(error.code, 'ABORTED')
      assert.match(error.message, /abort/i)
      assert.deepEqual(error.failure, { message: error.message, code: 'ABORTED' })
      return true
    },
  )
  assert.equal(calls.length, 0)
})

test('network errors propagate unchanged', async () => {
  const networkError = new Error('ECONNREFUSED')
  const { adapter } = makeAdapter(async () => {
    throw networkError
  })

  await assert.rejects(
    () => collect(adapter.stream({ provider: 'org-emp-1', messages: [] })),
    (error) => error === networkError,
  )
})

test('adapter exposes the LlmAdapter base-surface methods used by the runtime', async () => {
  const { adapter } = makeAdapter(async () => jsonResponse(textPayload('prepared')))

  assert.equal(adapter.providerRetryPolicy('org-emp-1'), undefined)
  assert.equal(adapter.imageRequestPricing('org-emp-1', 'employee-model'), undefined)
  assert.deepEqual(
    adapter.imageRequestTarget('org-emp-1', 'employee-model', {
      width: 10,
      height: 20,
      bytes: 30,
    }),
    { width: 10, height: 20, maxImageBytes: 30, imageTargetBytes: 30 },
  )
  assert.deepEqual(await adapter.listModels('org-emp-1'), [
    { provider: 'org-emp-1', id: 'employee-model', name: 'employee-model' },
  ])

  const prepared = await adapter.prepareCall('org-emp-1', 'employee-model')
  assert.deepEqual(prepared.model, {
    provider: 'org-emp-1',
    id: 'employee-model',
    name: 'employee-model',
  })
  assert.equal(typeof prepared.stream, 'function')
  const chunks = await collect(prepared.stream({ provider: 'org-emp-1', messages: [] }))
  assert.equal(chunks.at(-1).type, 'finish')
})

test('createOrgAdapter resolves live employee routes and reports enabled provider ids', async () => {
  const employees = new Map([
    [
      'emp-1',
      {
        id: 'emp-1',
        apiKey: 'key-one',
        baseUrl: 'https://one.example/v1',
        model: 'model-one',
      },
    ],
    [
      'emp-2',
      {
        id: 'emp-2',
        apiKey: '   ',
        baseUrl: 'https://two.example/v1',
        model: 'model-two',
      },
    ],
    [
      'emp-3',
      {
        id: 'emp-3',
        apiKey: 'key-three',
        baseUrl: 'https://three.example/v1',
        model: 'model-three',
      },
    ],
  ])
  const { fetchImpl, calls } = createFetch(async () => jsonResponse(textPayload('ok')))
  const adapter = createOrgAdapter({
    getEmployee: (id) => employees.get(id),
    projectId: 'workspace-one',
    fetchImpl,
  })
  const providerOne = customProviderId('workspace-one', 'emp-1')
  const providerThree = customProviderId('workspace-one', 'emp-3')

  assert.throws(
    () => createOrgAdapter(),
    /createOrgAdapter requires getEmployee/,
  )
  assert.deepEqual(adapter.providerInfo(providerOne), {
    id: providerOne,
    name: 'OpenAI Compatible',
  })
  assert.deepEqual(
    adapter.syncProviders([
      { id: 'emp-1', apiKey: 'key-one' },
      { id: 'emp-2', apiKey: '' },
      { id: 'emp-3', apiKey: 'key-three' },
    ]),
    [providerOne, providerThree],
  )
  assert.deepEqual(adapter.syncProviders(undefined), [])

  await collect(adapter.stream({ provider: providerOne, messages: [] }))
  employees.set('emp-1', {
    ...employees.get('emp-1'),
    apiKey: 'key-rotated',
    model: 'model-rotated',
  })
  await collect(adapter.stream({ provider: providerOne, messages: [] }))
  await collect(adapter.stream({ provider: providerThree, messages: [] }))

  assert.deepEqual(
    calls.map((call) => call.url),
    [
      'https://one.example/v1/chat/completions',
      'https://one.example/v1/chat/completions',
      'https://three.example/v1/chat/completions',
    ],
  )
  assert.deepEqual(
    calls.map((call) => call.headers.authorization),
    ['Bearer key-one', 'Bearer key-rotated', 'Bearer key-three'],
  )
  assert.deepEqual(
    calls.map((call) => call.body.model),
    ['model-one', 'model-rotated', 'model-three'],
  )

  await assert.rejects(
    () => collect(adapter.stream({ provider: 'org-missing', messages: [] })),
    (error) => error.message === '未找到自定义模型配置',
  )
  await assert.rejects(
    () => collect(adapter.stream({ provider: 'other-provider', messages: [] })),
    (error) => error.message === '未找到自定义模型配置',
  )
  assert.equal(calls.length, 3)
})

test('maps user image blocks to OpenAI image_url content parts when a reader is available', async () => {
  const { fetchImpl, calls } = createFetch(async () => jsonResponse(textPayload('seen')))
  const adapter = createOpenAiAdapter({
    resolveRoute: () => baseRoute,
    fetchImpl,
    readImage: async () => ({ data: new Uint8Array([1, 2, 3]) }),
  })
  await collect(adapter.stream({
    provider: 'org-emp-1',
    model: baseRoute.model,
    messages: [{
      role: 'user',
      content: [
        {
          type: 'image',
          attachment: {
            attachmentId: 'att-1',
            mediaType: 'image/png',
            bytes: 3,
            width: 1,
            height: 1,
          },
        },
        { type: 'text', text: '看图' },
      ],
    }],
  }))
  const userMessage = calls[0].body.messages.find((message) => message.role === 'user')
  assert.deepEqual(userMessage.content, [
    { type: 'image_url', image_url: { url: 'data:image/png;base64,AQID' } },
    { type: 'text', text: '看图' },
  ])
})
