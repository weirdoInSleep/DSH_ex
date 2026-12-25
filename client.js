/* DSH organization plugin browser UI. Plain script served by the host client module loader. */
window.__ModuleLoader__.load({
  id: '@local/dsh-organization',
  factory(require) {
    const React = require('react');
    const { useEffect, useMemo, useRef, useState } = React;
    const h = React.createElement;

    const NS = 'organization';
    const TAB_ID = '@local/dsh-organization';
    const TAB_KIND = 'organization';
    const POLL_MS = 2000;
    const ROUTES = Object.freeze({
      state: '/api/organization.state',
      projectCreate: '/api/organization.project.create',
      groupSave: '/api/organization.group.save',
      groupDelete: '/api/organization.group.delete',
      chatDispatch: '/api/organization.chat.dispatch',
      attachment: '/api/organization.attachment',
      teamSave: '/api/organization.team.save',
      employeeSave: '/api/organization.employee.save',
      employeeDelete: '/api/organization.employee.delete',
      employeeOpen: '/api/organization.employee.open',
    });
    const LIMITS = Object.freeze({
      name: 60,
      role: 40,
      avatar: 16,
      text: 4000,
      message: 4000,
      groupName: 60,
      groupDescription: 300,
      teamDescription: 500,
      provider: 120,
      model: 200,
      baseUrl: 2000,
      apiKey: 4096,
    });
    const REASONING_EFFORTS = Object.freeze(['low', 'medium', 'high']);
    const DEFAULT_AVATAR = '🙂';
    const DEFAULT_PROVIDER = 'deepseek-official';
    const DEFAULT_MODEL = 'deepseek-flash';
    const DEFAULT_REASONING = 'high';
    const DEFAULT_BASE_URL = 'https://api.deepseek.com';
    const DEFAULT_TEAM_NAME = 'AI 产品团队';
    const ALL_MENTION_TOKEN = '@所有人';
    const IMAGE_MEDIA_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
    const IMAGE_LIMITS = Object.freeze({
      count: 8,
      fileBytes: 10 * 1024 * 1024,
      totalBytes: 20 * 1024 * 1024,
    });
    const IMAGE_FALLBACK_TEXT = '[图片]';
    const DEFAULT_AGENT_PRESET = 'standard';
    const LEGACY_AGENT_PRESET = 'organization-employee';
    const AGENT_PRESET_DISPLAY_NAMES = Object.freeze({
      standard: '标准',
      minimal: '精简',
      chat: '聊天',
      ptc: 'PTC',
      cordis: 'Creator',
      'organization-employee': '组织员工',
    });
    const AGENT_PRESET_FALLBACKS = Object.freeze([
      Object.freeze({
        id: DEFAULT_AGENT_PRESET,
        name: '标准',
        description: 'DSH 原生默认预设：完整工具集，包含原生子代理、文件与终端、技能、Web、上下文压缩等。',
      }),
      Object.freeze({
        id: LEGACY_AGENT_PRESET,
        name: '组织员工',
        description: '旧会话兼容预设：保留给已有会话的员工，工具集已升级为完整 DSH 原生工具集。',
      }),
    ]);
    const MCP_LIMITS = Object.freeze({
      servers: 8,
      serverName: 32,
      command: 2000,
      args: 128,
      argLength: 4000,
      envEntries: 128,
      envKey: 200,
      envValue: 8000,
      cwd: 2000,
      url: 2000,
      headers: 128,
      headerKey: 200,
      headerValue: 8000,
      extraBytes: 32768,
    });
    const MCP_SERVER_NAME_PATTERN = new RegExp('^[A-Za-z0-9_-]{1,' + MCP_LIMITS.serverName + '}$');
    const MCP_TRANSPORTS = Object.freeze([
      Object.freeze({ value: 'stdio', label: 'stdio（本地进程）' }),
      Object.freeze({ value: 'streamable-http', label: 'streamable-http（远程 HTTP）' }),
    ]);
    const MCP_RESERVED_KEYS = Object.freeze([
      'serverName', 'transport', 'command', 'args', 'env', 'cwd', 'url', 'headers',
    ]);
    const MCP_BLOCKED_EXTRA_KEYS = Object.freeze(['__proto__', 'prototype', 'constructor']);
    const MCP_ENV_LINE_OPTIONS = Object.freeze({
      separator: '=',
      trimValue: false,
      label: '环境变量',
      example: 'KEY=VALUE',
      entryLimit: MCP_LIMITS.envEntries,
      keyLimit: MCP_LIMITS.envKey,
      valueLimit: MCP_LIMITS.envValue,
    });
    const MCP_HEADER_LINE_OPTIONS = Object.freeze({
      separator: ':',
      trimValue: true,
      label: '请求头',
      example: 'Name: Value',
      entryLimit: MCP_LIMITS.headers,
      keyLimit: MCP_LIMITS.headerKey,
      valueLimit: MCP_LIMITS.headerValue,
    });
    const CHAT_VISIBILITY_CHOICES = Object.freeze([
      Object.freeze({ value: 'all', label: '项目内所有群聊可见（含未加入的群）' }),
      Object.freeze({ value: 'groups', label: '仅可参与自己加入的群聊' }),
      Object.freeze({ value: 'own', label: '不能参与群聊，只能处理自己的私聊' }),
    ]);
    const EMPLOYEE_COLORS = Object.freeze([
      '#7c6cf2', '#f2a15f', '#e873a4', '#5b8cff', '#4ec38a',
      '#e8b25c', '#c084fc', '#f26d6d', '#38bdf8', '#a3e635',
    ]);
    let dialogSequence = 0;
    let formSequence = 0;

    /* ------------------------------------------------------------------ */
    /* small pure helpers                                                  */
    /* ------------------------------------------------------------------ */

    function errorMessage(error) {
      if (error === null || error === undefined) return '请求失败';
      if (typeof error === 'string') return error;
      if (error && typeof error.message === 'string' && error.message.length > 0) return error.message;
      try {
        return String(error);
      } catch (_) {
        return '请求失败';
      }
    }

    function safeColor(value, fallback) {
      const base = typeof fallback === 'string' && /^#[0-9a-fA-F]{6}$/.test(fallback) ? fallback : '#7c6cf2';
      if (typeof value !== 'string') return base;
      const trimmed = value.trim();
      return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed : base;
    }

    function hexToRgba(hex, alpha) {
      const value = safeColor(hex);
      const r = parseInt(value.slice(1, 3), 16);
      const g = parseInt(value.slice(3, 5), 16);
      const b = parseInt(value.slice(5, 7), 16);
      return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + alpha + ')';
    }

    function twoDigits(value) {
      return value < 10 ? '0' + value : String(value);
    }

    function startOfDay(date) {
      return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    }

    function formatClock(timestamp) {
      const date = new Date(timestamp);
      if (Number.isNaN(date.getTime())) return '';
      return twoDigits(date.getHours()) + ':' + twoDigits(date.getMinutes());
    }

    function formatListTime(timestamp) {
      const date = new Date(timestamp);
      if (Number.isNaN(date.getTime())) return '';
      const now = new Date();
      const dayDiff = Math.round((startOfDay(now) - startOfDay(date)) / 86400000);
      if (dayDiff === 0) return formatClock(timestamp);
      if (dayDiff === 1) return '昨天';
      if (date.getFullYear() === now.getFullYear()) {
        return (date.getMonth() + 1) + '月' + date.getDate() + '日';
      }
      return date.getFullYear() + '年' + (date.getMonth() + 1) + '月' + date.getDate() + '日';
    }

    function formatMessageTime(timestamp) {
      const date = new Date(timestamp);
      if (Number.isNaN(date.getTime())) return '';
      const now = new Date();
      const dayDiff = Math.round((startOfDay(now) - startOfDay(date)) / 86400000);
      if (dayDiff === 0) return formatClock(timestamp);
      if (dayDiff === 1) return '昨天 ' + formatClock(timestamp);
      if (date.getFullYear() === now.getFullYear()) {
        return (date.getMonth() + 1) + '月' + date.getDate() + '日 ' + formatClock(timestamp);
      }
      return date.getFullYear() + '/' + (date.getMonth() + 1) + '/' + date.getDate() + ' ' + formatClock(timestamp);
    }

    function formatFullTime(timestamp) {
      const date = new Date(timestamp);
      if (Number.isNaN(date.getTime())) return '';
      return date.getFullYear() + '/' + (date.getMonth() + 1) + '/' + date.getDate() + ' ' + formatClock(timestamp);
    }

    async function apiRequest(path, body, options) {
      const init = {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      };
      if (options && options.signal) init.signal = options.signal;
      if (body !== undefined) {
        init.method = 'POST';
        init.headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(body);
      }
      let response;
      try {
        response = await fetch(path, init);
      } catch (error) {
        if (error && (error.name === 'AbortError' || error.code === 20)) {
          const aborted = new Error('请求已取消');
          aborted.aborted = true;
          throw aborted;
        }
        throw new Error('网络错误：' + errorMessage(error));
      }
      let text = '';
      try {
        text = await response.text();
      } catch (_) {
        text = '';
      }
      if (options && options.signal && options.signal.aborted) {
        const aborted = new Error('请求已取消');
        aborted.aborted = true;
        throw aborted;
      }
      let data = null;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch (_) {
          data = null;
        }
      }
      if (!response.ok || data === null || data === undefined || data.ok !== true) {
        const httpFallback = response.status ? '请求失败（HTTP ' + response.status + '）' : '请求失败';
        const message = data && typeof data.error === 'string' && data.error.length > 0
          ? data.error
          : (text ? text.slice(0, 240) : httpFallback);
        const error = new Error(message);
        error.status = response.status;
        throw error;
      }
      return data;
    }

    function normalizeTeam(team) {
      const source = team && typeof team === 'object' ? team : {};
      return {
        name: typeof source.name === 'string' ? source.name : '',
        description: typeof source.description === 'string' ? source.description : '',
        routerEmployeeId: typeof source.routerEmployeeId === 'string' && source.routerEmployeeId
          ? source.routerEmployeeId
          : null,
      };
    }

    function normalizeProject(project) {
      if (!project || typeof project !== 'object') return null;
      return {
        id: typeof project.id === 'string' ? project.id : '',
        workspaceId: typeof project.workspaceId === 'string' ? project.workspaceId : '',
        workspacePath: typeof project.workspacePath === 'string' ? project.workspacePath : '',
        workspaceTitle: typeof project.workspaceTitle === 'string' ? project.workspaceTitle : '',
        name: typeof project.name === 'string' ? project.name : '',
        description: typeof project.description === 'string' ? project.description : '',
        defaultPermissionPreset: typeof project.defaultPermissionPreset === 'string'
          ? project.defaultPermissionPreset.trim()
          : '',
        createdAt: project.createdAt === undefined ? null : project.createdAt,
        updatedAt: project.updatedAt === undefined ? null : project.updatedAt,
      };
    }

    function normalizePermissionCatalog(catalog) {
      if (!catalog || typeof catalog !== 'object') return null;
      const raw = Array.isArray(catalog.options) ? catalog.options : [];
      const seen = new Set();
      const options = [];
      raw.forEach((item) => {
        if (!item || typeof item !== 'object') return;
        const value = typeof item.value === 'string' ? item.value.trim() : '';
        if (!value || seen.has(value)) return;
        seen.add(value);
        options.push({
          value,
          name: typeof item.name === 'string' && item.name ? item.name : value,
          description: typeof item.description === 'string' ? item.description : '',
        });
      });
      const normalizeOptionList = (list) => {
        if (!Array.isArray(list)) return [];
        const result = [];
        list.forEach((item) => {
          if (!item || typeof item !== 'object') return;
          const value = typeof item.value === 'string' ? item.value.trim() : '';
          if (!value) return;
          result.push({
            value,
            name: typeof item.name === 'string' && item.name ? item.name : value,
            description: typeof item.description === 'string' ? item.description : '',
          });
        });
        return result;
      };
      return {
        name: typeof catalog.name === 'string' ? catalog.name : '',
        options,
        defaultOptions: normalizeOptionList(catalog.defaultOptions),
        defaultPreset: typeof catalog.defaultPreset === 'string' ? catalog.defaultPreset.trim() : '',
      };
    }

    function normalizeAgentPresets(raw) {
      if (!Array.isArray(raw)) return [];
      const seen = new Set();
      const presets = [];
      raw.forEach((item) => {
        if (!item || typeof item !== 'object') return;
        const id = typeof item.id === 'string' ? item.id.trim() : '';
        if (!id || seen.has(id)) return;
        seen.add(id);
        const broken = typeof item.broken === 'string'
          ? item.broken.trim()
          : Boolean(item.broken);
        presets.push({
          id,
          name: typeof item.name === 'string' && item.name.trim()
            ? item.name.trim()
            : (AGENT_PRESET_DISPLAY_NAMES[id] || id),
          description: typeof item.description === 'string' ? item.description.trim() : '',
          broken,
        });
      });
      return presets;
    }

    function defaultAgentPresetFor(employee) {
      const source = employee && typeof employee === 'object' ? employee : {};
      const preset = typeof source.agentPreset === 'string' ? source.agentPreset.trim() : '';
      if (preset) return preset;
      return typeof source.sessionId === 'string' && source.sessionId.trim()
        ? LEGACY_AGENT_PRESET
        : DEFAULT_AGENT_PRESET;
    }

    function agentPresetMeta(roster, value) {
      const id = typeof value === 'string' ? value.trim() : '';
      const list = Array.isArray(roster) ? roster : [];
      const found = id ? list.find((item) => item && item.id === id) : null;
      if (found) {
        return {
          id: found.id,
          name: found.name || found.id,
          description: found.description || '',
          broken: found.broken || false,
          missing: false,
        };
      }
      const fallback = id ? AGENT_PRESET_FALLBACKS.find((item) => item.id === id) : null;
      return {
        id,
        name: (fallback && fallback.name) || AGENT_PRESET_DISPLAY_NAMES[id] || id,
        description: (fallback && fallback.description) || '',
        broken: false,
        missing: Boolean(id) && list.length > 0,
      };
    }

    function agentPresetText(meta) {
      if (!meta || !meta.id) return '未设置';
      const name = meta.name && meta.name !== meta.id
        ? meta.name + '（' + meta.id + '）'
        : meta.id;
      if (meta.missing) return name + ' · 当前值不在名册中';
      if (meta.broken) {
        return name + ' · 不可用' + (typeof meta.broken === 'string' ? '（' + meta.broken + '）' : '');
      }
      return name;
    }

    function agentPresetOptionText(choice) {
      const base = agentPresetText(choice);
      if (!choice || !choice.description) return base;
      const description = choice.description.length > 72
        ? choice.description.slice(0, 72) + '…'
        : choice.description;
      return base + ' — ' + description;
    }

    function buildAgentPresetChoices(roster, currentValue) {
      const list = Array.isArray(roster) ? roster : [];
      const source = list.length > 0 ? list : AGENT_PRESET_FALLBACKS;
      const choices = source.map((item) => ({
        id: item.id,
        name: item.name || item.id,
        description: item.description || '',
        broken: item.broken || false,
        missing: false,
      }));
      const current = typeof currentValue === 'string' ? currentValue.trim() : '';
      if (current && !choices.some((choice) => choice.id === current)) {
        choices.push(agentPresetMeta(list, current));
      }
      return choices;
    }

    function mcpToolPrefix(serverName) {
      const name = typeof serverName === 'string' ? serverName.trim() : '';
      return 'mcp__' + (name || '<名称>') + '__<工具>';
    }

    function splitMcpLines(text) {
      return (typeof text === 'string' ? text : '').split(/\r\n|\n|\r/);
    }

    function stableJson(value) {
      if (Array.isArray(value)) return '[' + value.map(stableJson).join(',') + ']';
      if (value && typeof value === 'object') {
        return '{' + Object.keys(value).sort()
          .map((key) => JSON.stringify(key) + ':' + stableJson(value[key]))
          .join(',') + '}';
      }
      const encoded = JSON.stringify(value);
      return encoded === undefined ? 'null' : encoded;
    }

    function isHttpUrl(value) {
      try {
        const parsed = new URL(String(value));
        return (parsed.protocol === 'http:' || parsed.protocol === 'https:')
          && Boolean(parsed.hostname)
          && !/\s/.test(String(value));
      } catch (_) {
        return false;
      }
    }

    function parseMcpArgsText(text) {
      return splitMcpLines(text)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
    }

    function parseMcpKeyValueText(text, options) {
      const value = {};
      const errors = [];
      splitMcpLines(text).forEach((rawLine, lineIndex) => {
        if (rawLine.trim() === '') return;
        const separatorAt = rawLine.indexOf(options.separator);
        if (separatorAt < 0) {
          errors.push(options.label + '第 ' + (lineIndex + 1) + ' 行格式错误：应为 ' + options.example);
          return;
        }
        const key = rawLine.slice(0, separatorAt).trim();
        const rawValue = rawLine.slice(separatorAt + options.separator.length);
        const itemValue = options.trimValue ? rawValue.trim() : rawValue;
        if (!key) {
          errors.push(options.label + '第 ' + (lineIndex + 1) + ' 行的名称不能为空');
          return;
        }
        if (key.length > options.keyLimit) {
          errors.push(options.label + '第 ' + (lineIndex + 1) + ' 行的名称不能超过 ' + options.keyLimit + ' 个字符');
        }
        if (itemValue.length > options.valueLimit) {
          errors.push(options.label + '第 ' + (lineIndex + 1) + ' 行的值不能超过 ' + options.valueLimit + ' 个字符');
        }
        value[key] = itemValue;
      });
      if (Object.keys(value).length > options.entryLimit) {
        errors.push(options.label + '最多 ' + options.entryLimit + ' 项');
      }
      return { value, errors };
    }

    function parseMcpAdvancedText(text) {
      const raw = typeof text === 'string' ? text.trim() : '';
      if (!raw) return { extras: {}, errors: [] };
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (_) {
        return { extras: {}, errors: ['高级配置不是合法的 JSON'] };
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { extras: {}, errors: ['高级配置必须是 JSON 对象'] };
      }
      const extras = {};
      const errors = [];
      Object.keys(parsed).forEach((key) => {
        if (MCP_RESERVED_KEYS.indexOf(key) >= 0) {
          errors.push('高级配置不能包含保留字段「' + key + '」，请改在表单字段中填写');
        } else if (MCP_BLOCKED_EXTRA_KEYS.indexOf(key) >= 0) {
          errors.push('高级配置不支持字段「' + key + '」');
        } else if (key === 'oauth' && parsed[key] !== undefined) {
          errors.push('暂不支持 OAuth；请改用请求头/环境变量，或 ${credential:REF} 模板配合 expandTemplates');
        } else {
          extras[key] = parsed[key];
        }
      });
      let encoded;
      try {
        encoded = JSON.stringify(extras);
      } catch (_) {
        errors.push('高级配置无法序列化为 JSON');
      }
      if (typeof encoded === 'string' && new TextEncoder().encode(encoded).length > MCP_LIMITS.extraBytes) {
        errors.push('高级配置不能超过 ' + MCP_LIMITS.extraBytes + ' 字节');
      }
      return { extras, errors };
    }

    function formatMcpKeyValueLines(value, separator) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return '';
      return Object.keys(value).map((key) => {
        const raw = value[key];
        const text = typeof raw === 'string'
          ? raw
          : (raw === null || raw === undefined ? '' : String(raw));
        return key + separator + text;
      }).join('\n');
    }

    function createMcpFormEntry(server) {
      const source = server && typeof server === 'object' && !Array.isArray(server) ? server : {};
      const extras = {};
      Object.keys(source).forEach((key) => {
        if (MCP_RESERVED_KEYS.indexOf(key) < 0) extras[key] = source[key];
      });
      let advancedText = '';
      if (Object.keys(extras).length > 0) {
        try {
          advancedText = JSON.stringify(extras, null, 2);
        } catch (_) {
          advancedText = '';
        }
      }
      return {
        serverName: typeof source.serverName === 'string' ? source.serverName : '',
        transport: source.transport === 'streamable-http' ? 'streamable-http' : 'stdio',
        command: typeof source.command === 'string' ? source.command : '',
        argsText: Array.isArray(source.args)
          ? source.args.filter((arg) => typeof arg === 'string').join('\n')
          : '',
        envText: formatMcpKeyValueLines(source.env, '='),
        cwd: typeof source.cwd === 'string' ? source.cwd : '',
        url: typeof source.url === 'string' ? source.url : '',
        headersText: formatMcpKeyValueLines(source.headers, ': '),
        advancedText,
      };
    }

    function employeeMcpServersToForm(employee) {
      const raw = employee && employee.mcpServers;
      const list = Array.isArray(raw) ? raw : [];
      return list.map((server) => createMcpFormEntry(server));
    }

    function newMcpFormEntry() {
      return createMcpFormEntry({ transport: 'stdio' });
    }

    function mcpSummary(servers) {
      const list = Array.isArray(servers)
        ? servers.filter((server) => server && typeof server === 'object' && !Array.isArray(server))
        : [];
      if (list.length === 0) return { label: 'MCP：未配置', title: '未配置 MCP 服务器' };
      const names = list.map((server) => {
        const name = typeof server.serverName === 'string' ? server.serverName.trim() : '';
        return name || '未命名';
      });
      return {
        label: 'MCP：' + list.length + ' 个',
        title: 'MCP 服务器：' + names.join('、') + ' · 仅该员工本人可用（原生子代理不继承）',
      };
    }

    function buildMcpServers(entries) {
      const list = Array.isArray(entries) ? entries : [];
      const servers = [];
      const errors = [];
      if (list.length > MCP_LIMITS.servers) {
        errors.push('每个员工最多配置 ' + MCP_LIMITS.servers + ' 个 MCP 服务器');
      }
      const seenNames = new Set();
      list.forEach((entry, index) => {
        const source = entry && typeof entry === 'object' ? entry : {};
        const where = '第 ' + (index + 1) + ' 个 MCP 服务器';
        const serverName = typeof source.serverName === 'string' ? source.serverName.trim() : '';
        const namePrefix = serverName ? where + '（' + serverName + '）' : where;
        const entryErrors = [];
        const nameValid = Boolean(serverName) && MCP_SERVER_NAME_PATTERN.test(serverName);
        if (!serverName) {
          entryErrors.push('请填写名称 serverName');
        } else if (!nameValid) {
          entryErrors.push('名称无效：只能使用字母、数字、下划线和连字符，长度 1–' + MCP_LIMITS.serverName);
        } else if (seenNames.has(serverName)) {
          entryErrors.push('名称重复，同一员工内必须唯一');
        }
        if (nameValid) seenNames.add(serverName);
        let config = null;
        if (source.transport === 'stdio') {
          const command = typeof source.command === 'string' ? source.command.trim() : '';
          if (!command) entryErrors.push('请填写启动命令 command');
          else if (command.length > MCP_LIMITS.command) {
            entryErrors.push('启动命令不能超过 ' + MCP_LIMITS.command + ' 个字符');
          }
          const args = parseMcpArgsText(source.argsText);
          if (args.length > MCP_LIMITS.args) {
            entryErrors.push('参数最多 ' + MCP_LIMITS.args + ' 个');
          }
          args.forEach((arg, argIndex) => {
            if (arg.length > MCP_LIMITS.argLength) {
              entryErrors.push('第 ' + (argIndex + 1) + ' 个参数不能超过 ' + MCP_LIMITS.argLength + ' 个字符');
            }
          });
          const env = parseMcpKeyValueText(source.envText, MCP_ENV_LINE_OPTIONS);
          entryErrors.push(...env.errors);
          const cwd = typeof source.cwd === 'string' ? source.cwd.trim() : '';
          if (cwd.length > MCP_LIMITS.cwd) {
            entryErrors.push('工作目录 cwd 不能超过 ' + MCP_LIMITS.cwd + ' 个字符');
          }
          config = { serverName, transport: 'stdio', command, args, env: env.value };
          if (cwd) config.cwd = cwd;
        } else if (source.transport === 'streamable-http') {
          const url = typeof source.url === 'string' ? source.url.trim() : '';
          if (!url) entryErrors.push('请填写 URL');
          else if (!isHttpUrl(url)) entryErrors.push('URL 必须是合法的 http(s) 地址');
          else if (url.length > MCP_LIMITS.url) entryErrors.push('URL 不能超过 ' + MCP_LIMITS.url + ' 个字符');
          const headers = parseMcpKeyValueText(source.headersText, MCP_HEADER_LINE_OPTIONS);
          entryErrors.push(...headers.errors);
          config = { serverName, transport: 'streamable-http', url, headers: headers.value };
        } else {
          entryErrors.push('请选择传输方式（stdio 或 streamable-http）');
        }
        const advanced = parseMcpAdvancedText(source.advancedText);
        entryErrors.push(...advanced.errors);
        if (config && advanced.errors.length === 0) Object.assign(config, advanced.extras);
        entryErrors.forEach((message) => errors.push(namePrefix + '：' + message));
        if (config && entryErrors.length === 0) servers.push(config);
      });
      return { servers, errors };
    }

    function normalizeContext(context, fallbackSessionId) {
      const source = context && typeof context === 'object' ? context : {};
      return {
        sessionId: typeof source.sessionId === 'string' && source.sessionId
          ? source.sessionId
          : (fallbackSessionId || ''),
        workspaceId: typeof source.workspaceId === 'string' ? source.workspaceId : '',
        workspaceTitle: typeof source.workspaceTitle === 'string' ? source.workspaceTitle : '',
        workspacePath: typeof source.workspacePath === 'string' ? source.workspacePath : '',
        currentPermissionPreset: typeof source.currentPermissionPreset === 'string' && source.currentPermissionPreset
          ? source.currentPermissionPreset
          : null,
      };
    }

    function permissionPresetName(catalog, value, fallback) {
      if (!value) return fallback || '未设置';
      const options = catalog && Array.isArray(catalog.options) ? catalog.options : [];
      for (let index = 0; index < options.length; index += 1) {
        const option = options[index];
        if (option && option.value === value) return option.name || String(value);
      }
      return String(value);
    }

    function buildStateRequestPath(sessionId) {
      return ROUTES.state + '?sessionId=' + encodeURIComponent(sessionId);
    }

    function imageAttachmentUrl(sessionId, attachmentId) {
      return ROUTES.attachment
        + '?sessionId=' + encodeURIComponent(sessionId)
        + '&attachmentId=' + encodeURIComponent(attachmentId);
    }

    function readImageFile(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => reject(new Error('读取图片失败'));
        reader.readAsDataURL(file);
      });
    }

    function choiceLabel(choices, value, fallback) {
      const list = Array.isArray(choices) ? choices : [];
      for (let index = 0; index < list.length; index += 1) {
        if (list[index] && list[index].value === value) return list[index].label;
      }
      return fallback || value || '';
    }

    function normalizeOrgPermissions(raw) {
      const source = raw && typeof raw === 'object' ? raw : {};
      const visibilityKnown = CHAT_VISIBILITY_CHOICES.some((option) => option.value === source.chatVisibility);
      return {
        chatVisibility: visibilityKnown ? source.chatVisibility : 'all',
      };
    }

    function chatDisplayName(chat, employeesById) {
      if (!chat) return '会话';
      if (chat.kind === 'dm') {
        const employee = chat.employeeId && employeesById ? employeesById.get(chat.employeeId) : null;
        return (employee && employee.name) || chat.name || '私信';
      }
      return chat.name || '未命名群聊';
    }

    function visibleChatMessages(chat) {
      const messages = Array.isArray(chat && chat.messages) ? chat.messages : [];
      return messages.filter((message) => {
        if (message && message.kind === 'ack') return false;
        if (chat && chat.kind === 'dm') {
          return !message || message.role !== 'employee' || message.senderId === chat.employeeId;
        }
        return true;
      });
    }

    function buildOrgTree(employees) {
      const list = (Array.isArray(employees) ? employees : []).filter((employee) => employee && employee.id);
      const byId = new Map();
      list.forEach((employee) => {
        if (!byId.has(employee.id)) byId.set(employee.id, employee);
      });
      const unique = Array.from(byId.values());
      const childMap = new Map();
      unique.forEach((employee) => childMap.set(employee.id, []));
      const rootCandidates = [];
      const orphanCandidates = [];
      unique.forEach((employee) => {
        const parentId = employee.reportsTo;
        if (!parentId) {
          rootCandidates.push(employee);
          return;
        }
        if (parentId === employee.id || !byId.has(parentId)) {
          orphanCandidates.push(employee);
          return;
        }
        childMap.get(parentId).push(employee);
      });
      const visited = new Set();
      const build = (employee) => {
        if (visited.has(employee.id)) return null;
        visited.add(employee.id);
        const children = [];
        (childMap.get(employee.id) || []).forEach((child) => {
          const node = build(child);
          if (node) children.push(node);
        });
        return { employee, children };
      };
      const roots = [];
      rootCandidates.forEach((employee) => {
        const node = build(employee);
        if (node) roots.push(node);
      });
      const orphaned = [];
      orphanCandidates.forEach((employee) => {
        const node = build(employee);
        if (node) orphaned.push(node);
      });
      unique.forEach((employee) => {
        if (!visited.has(employee.id)) {
          const node = build(employee);
          if (node) orphaned.push(node);
        }
      });
      return { roots, orphaned };
    }

    function countTreeNodes(nodes) {
      let count = 0;
      (Array.isArray(nodes) ? nodes : []).forEach((node) => {
        count += 1 + countTreeNodes(node && node.children);
      });
      return count;
    }

    function collectDescendantIds(employees, employeeId) {
      const byParent = new Map();
      (Array.isArray(employees) ? employees : []).forEach((employee) => {
        if (!employee || !employee.id) return;
        const parentId = employee.reportsTo || null;
        if (!byParent.has(parentId)) byParent.set(parentId, []);
        byParent.get(parentId).push(employee.id);
      });
      const result = new Set();
      const queue = [employeeId];
      while (queue.length > 0) {
        const current = queue.shift();
        (byParent.get(current) || []).forEach((childId) => {
          if (result.has(childId)) return;
          result.add(childId);
          queue.push(childId);
        });
      }
      return result;
    }

    function employeeToForm(employee, employees, team) {
      const source = employee && typeof employee === 'object' ? employee : {};
      const knownIds = new Set((Array.isArray(employees) ? employees : []).map((item) => item && item.id));
      const defaultParent = team && typeof team.routerEmployeeId === 'string' && knownIds.has(team.routerEmployeeId)
        ? team.routerEmployeeId
        : '';
      let reportsTo = '';
      if (typeof source.reportsTo === 'string' && knownIds.has(source.reportsTo)) {
        reportsTo = source.reportsTo;
      } else if (!source.id) {
        reportsTo = defaultParent;
      }
      return {
        name: typeof source.name === 'string' ? source.name : '',
        role: typeof source.role === 'string' ? source.role : '',
        avatar: typeof source.avatar === 'string' && source.avatar ? source.avatar : DEFAULT_AVATAR,
        color: safeColor(source.color),
        duties: typeof source.duties === 'string' ? source.duties : '',
        scope: typeof source.scope === 'string' ? source.scope : '',
        reportsTo,
        provider: typeof source.provider === 'string' && source.provider ? source.provider : DEFAULT_PROVIDER,
        model: typeof source.model === 'string' && source.model ? source.model : DEFAULT_MODEL,
        reasoningEffort: REASONING_EFFORTS.indexOf(source.reasoningEffort) >= 0 ? source.reasoningEffort : DEFAULT_REASONING,
        baseUrl: typeof source.baseUrl === 'string' && source.baseUrl ? source.baseUrl : DEFAULT_BASE_URL,
        agentPreset: defaultAgentPresetFor(source),
        permissionPreset: typeof source.permissionPreset === 'string' ? source.permissionPreset : '',
        orgPermissions: normalizeOrgPermissions(source.orgPermissions),
        mcpServers: employeeMcpServersToForm(source),
      };
    }

    /* ------------------------------------------------------------------ */
    /* icons (inline SVG, no icon package)                                 */
    /* ------------------------------------------------------------------ */

    function svgIcon(size, children) {
      return h('svg', {
        className: 'dsh-org-icon',
        viewBox: '0 0 16 16',
        width: size || 14,
        height: size || 14,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.4,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
      }, ...children);
    }

    function iconOrg(size) {
      return svgIcon(size, [
        h('rect', { x: 5.4, y: 1.7, width: 5.2, height: 3.1, rx: 1 }),
        h('rect', { x: 1.5, y: 11.2, width: 4.4, height: 3.1, rx: 1 }),
        h('rect', { x: 10.1, y: 11.2, width: 4.4, height: 3.1, rx: 1 }),
        h('path', { d: 'M8 4.8v3.8M3.7 11.2V8.6h8.6v2.6' }),
      ]);
    }

    function iconRefresh(size) {
      return svgIcon(size, [
        h('path', { d: 'M13 8a5 5 0 1 1-1.46-3.54' }),
        h('path', { d: 'M13 2.6v2.8h-2.8' }),
      ]);
    }

    function iconPlus(size) {
      return svgIcon(size, [
        h('path', { d: 'M8 3.4v9.2M3.4 8h9.2' }),
      ]);
    }

    function iconClose(size) {
      return svgIcon(size, [
        h('path', { d: 'M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6' }),
      ]);
    }

    function iconSend(size) {
      return svgIcon(size, [
        h('path', { d: 'M8 13V3.2M4.2 7 8 3.2 11.8 7' }),
      ]);
    }

    function iconEdit(size) {
      return svgIcon(size, [
        h('path', { d: 'M3.2 12.8l.65-2.9L10.9 2.8a1.05 1.05 0 0 1 1.5 0l.8.8a1.05 1.05 0 0 1 0 1.5L6.1 12.15 3.2 12.8z' }),
        h('path', { d: 'M9.7 4l2.3 2.3' }),
      ]);
    }

    function iconImage(size) {
      return svgIcon(size, [
        h('rect', { x: '2.2', y: '3.2', width: '11.6', height: '9.6', rx: '1.6' }),
        h('circle', { cx: '5.8', cy: '6.4', r: '1.1' }),
        h('path', { d: 'M3.2 11.6l3-3 2 1.8 2.2-2.2 3.4 3.4' }),
      ]);
    }

    /* ------------------------------------------------------------------ */
    /* CSS                                                                 */
    /* ------------------------------------------------------------------ */

    const CSS_TEXT = `
.dsh-org-panel, .dsh-org-overlay, .dsh-org-headerbtn {
  --dsh-org-text: var(--dsw-alias-label-primary, #e8e8ee);
  --dsh-org-text-2: var(--dsw-alias-label-secondary, #a7a7b4);
  --dsh-org-text-3: var(--dsw-alias-label-tertiary, #7f7f8c);
  --dsh-org-bg: var(--dsw-alias-bg-layer-1, #1b1c22);
  --dsh-org-bg-2: var(--dsw-alias-bg-layer-2, #24252c);
  --dsh-org-bg-3: var(--dsw-alias-bg-layer-3, #2d2e37);
  --dsh-org-border: var(--dsw-alias-border-l2, rgba(255, 255, 255, 0.12));
  --dsh-org-border-strong: var(--dsw-alias-border-l1, rgba(255, 255, 255, 0.18));
  --dsh-org-hover: var(--dsw-alias-interactive-bg-hover, rgba(255, 255, 255, 0.06));
  --dsh-org-accent: var(--dsw-alias-brand-primary, #6f7df5);
  --dsh-org-on-accent: var(--dsw-alias-label-primary-foreground, #ffffff);
  --dsh-org-danger: var(--dsw-alias-state-error-primary, #f26d6d);
  --dsh-org-success: var(--dsw-alias-state-success-primary, #4ec38a);
  --dsh-org-warn: var(--dsw-alias-state-warn-primary, #e8b25c);
  --dsh-org-radius: var(--dsw-radius-sm, 8px);
  --dsh-org-radius-lg: var(--dsw-radius-md, 12px);
  --dsh-org-shadow: var(--dsw-elevation-prominent, 0 18px 50px rgba(0, 0, 0, 0.45));
  --dsh-org-surface: color-mix(in srgb, var(--dsh-org-bg-2) 58%, transparent);
  --dsh-org-input-bg: color-mix(in srgb, var(--dsh-org-bg-3) 55%, transparent);
  --dsh-org-brand-tint: color-mix(in srgb, var(--dsh-org-accent) 13%, transparent);
  --dsh-org-brand-border: color-mix(in srgb, var(--dsh-org-accent) 40%, transparent);
  --dsh-org-danger-tint: color-mix(in srgb, var(--dsh-org-danger) 12%, transparent);
}

/* header button, sits inline with existing conversation header utilities */
.dsh-org-headerbtn {
  -webkit-appearance: none;
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 9px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #a7a7b4);
  font-family: var(--dsw-font-family, inherit);
  font-size: 12px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.14s, color 0.14s;
}
.dsh-org-headerbtn:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(255, 255, 255, 0.06));
  color: var(--dsw-alias-label-primary, #e8e8ee);
}
.dsh-org-headerbtn:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #5b8cff));
  outline-offset: 1px;
}
.dsh-org-headerbtn-label {
  line-height: 1;
}

.dsh-org-panel {
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  container-type: inline-size;
  container-name: dsh-org;
  color: var(--dsh-org-text);
  background: var(--dsh-org-bg);
  font-family: var(--dsw-font-family, inherit);
  font-size: 12px;
  line-height: 1.5;
  text-align: left;
}
.dsh-org-panel *,
.dsh-org-panel *::before,
.dsh-org-panel *::after,
.dsh-org-overlay *,
.dsh-org-overlay *::before,
.dsh-org-overlay *::after {
  box-sizing: border-box;
}
.dsh-org-panel button,
.dsh-org-overlay button,
.dsh-org-panel input,
.dsh-org-panel textarea,
.dsh-org-panel select,
.dsh-org-overlay input,
.dsh-org-overlay textarea,
.dsh-org-overlay select {
  font-family: inherit;
}
.dsh-org-panel input,
.dsh-org-panel textarea,
.dsh-org-panel select,
.dsh-org-overlay input,
.dsh-org-overlay textarea,
.dsh-org-overlay select {
  color: inherit;
}
.dsh-org-panel button:focus-visible,
.dsh-org-overlay button:focus-visible,
.dsh-org-panel select:focus-visible,
.dsh-org-overlay select:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--dsh-org-accent));
  outline-offset: 1px;
}
.dsh-org-icon { display: block; flex: none; }

/* top bar */
.dsh-org-top {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px 8px;
}
.dsh-org-toprow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}
.dsh-org-brand {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex: 1;
}
.dsh-org-logo {
  width: 24px;
  height: 24px;
  border-radius: 7px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  background: var(--dsh-org-brand-tint);
  color: var(--dsh-org-accent);
  border: 1px solid var(--dsh-org-brand-border);
}
.dsh-org-title {
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  flex: none;
}
.dsh-org-teamname {
  font-size: 11px;
  color: var(--dsh-org-text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}
.dsh-org-status {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
  padding: 1px 6px;
  border: 1px solid var(--dsh-org-border);
  border-radius: 999px;
  background: var(--dsh-org-input-bg);
  color: var(--dsh-org-text-3);
  font-size: 10px;
  line-height: 1.5;
  white-space: nowrap;
}
.dsh-org-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsh-org-success);
  flex: none;
}
.dsh-org-status.is-busy .dsh-org-status-dot {
  background: var(--dsh-org-warn);
  animation: dsh-org-pulse 1.2s ease-in-out infinite;
}
.dsh-org-status.is-offline .dsh-org-status-dot {
  background: var(--dsh-org-text-3);
}
.dsh-org-topactions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: none;
}
.dsh-org-tabrow {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.dsh-org-tabs {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--dsh-org-border);
  border-radius: 9px;
  background: var(--dsh-org-input-bg);
}
.dsh-org-tab {
  -webkit-appearance: none;
  appearance: none;
  border: 1px solid transparent;
  background: transparent;
  color: var(--dsh-org-text-2);
  border-radius: 7px;
  padding: 3px 12px;
  font-size: 11.5px;
  line-height: 1.5;
  cursor: pointer;
  transition: background 0.12s, color 0.12s;
}
.dsh-org-tab:hover {
  color: var(--dsh-org-text);
  background: var(--dsh-org-hover);
}
.dsh-org-tab.is-active {
  background: var(--dsh-org-brand-tint);
  border-color: var(--dsh-org-brand-border);
  color: var(--dsh-org-accent);
  font-weight: 500;
}

/* generic small controls */
.dsh-org-iconbtn {
  -webkit-appearance: none;
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--dsh-org-text-2);
  cursor: pointer;
  flex: none;
  transition: background 0.14s, color 0.14s;
}
.dsh-org-iconbtn:hover:not(:disabled) {
  background: var(--dsh-org-hover);
  color: var(--dsh-org-text);
}
.dsh-org-iconbtn:disabled { opacity: 0.4; cursor: default; }
.dsh-org-iconbtn-sm { width: 24px; height: 24px; border-radius: 7px; }
.dsh-org-iconbtn.is-loading .dsh-org-icon { animation: dsh-org-spin 0.9s linear infinite; }

.dsh-org-btn {
  -webkit-appearance: none;
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 32px;
  padding: 0 12px;
  border: 1px solid var(--dsh-org-border);
  border-radius: var(--dsh-org-radius);
  background: var(--dsh-org-input-bg);
  color: var(--dsh-org-text);
  font-size: 12px;
  line-height: 1.2;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.14s, border-color 0.14s, color 0.14s, opacity 0.14s;
}
.dsh-org-btn:hover:not(:disabled) {
  background: var(--dsh-org-hover);
  border-color: var(--dsh-org-border-strong);
}
.dsh-org-btn:disabled { opacity: 0.45; cursor: default; }
.dsh-org-btn-sm {
  height: 27px;
  padding: 0 9px;
  gap: 4px;
  border-radius: 7px;
  font-size: 11px;
}
.dsh-org-btn-primary {
  background: var(--dsh-org-accent);
  border-color: var(--dsh-org-accent);
  color: var(--dsh-org-on-accent);
  font-weight: 500;
}
.dsh-org-btn-primary:hover:not(:disabled) {
  background: var(--dsh-org-accent);
  border-color: var(--dsh-org-accent);
  opacity: 0.88;
}
.dsh-org-btn-ghost {
  background: transparent;
  border-color: transparent;
  color: var(--dsh-org-text-2);
}
.dsh-org-btn-ghost:hover:not(:disabled) {
  background: var(--dsh-org-hover);
  border-color: transparent;
  color: var(--dsh-org-text);
}
.dsh-org-btn-danger {
  background: var(--dsh-org-danger);
  border-color: var(--dsh-org-danger);
  color: #ffffff;
  font-weight: 500;
}
.dsh-org-btn-danger:hover:not(:disabled) { opacity: 0.88; }
.dsh-org-btn-danger-ghost {
  background: transparent;
  border-color: transparent;
  color: var(--dsh-org-danger);
}
.dsh-org-btn-danger-ghost:hover:not(:disabled) {
  background: var(--dsh-org-danger-tint);
  border-color: transparent;
  color: var(--dsh-org-danger);
}
.dsh-org-linkbtn {
  -webkit-appearance: none;
  appearance: none;
  border: none;
  background: transparent;
  padding: 0;
  font-family: inherit;
  font-size: 10px;
  color: var(--dsh-org-text-2);
  cursor: pointer;
}
.dsh-org-linkbtn:hover:not(:disabled) { color: var(--dsh-org-accent); }
.dsh-org-linkbtn:disabled { opacity: 0.4; cursor: default; }

.dsh-org-spinner {
  display: inline-block;
  width: 11px;
  height: 11px;
  border: 1.5px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: dsh-org-spin 0.8s linear infinite;
  flex: none;
}
@keyframes dsh-org-spin { to { transform: rotate(360deg); } }
@keyframes dsh-org-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }

/* banners and body */
.dsh-org-banner {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 10px 8px;
  padding: 6px 8px;
  border: 1px solid var(--dsh-org-border);
  border-radius: 8px;
  background: var(--dsh-org-input-bg);
  color: var(--dsh-org-text-2);
  font-size: 11px;
  line-height: 1.45;
}
.dsh-org-banner-error {
  border-color: color-mix(in srgb, var(--dsh-org-danger) 45%, transparent);
  background: var(--dsh-org-danger-tint);
  color: var(--dsh-org-text);
}
.dsh-org-banner-warn {
  border-color: color-mix(in srgb, var(--dsh-org-warn) 40%, transparent);
  background: color-mix(in srgb, var(--dsh-org-warn) 10%, transparent);
}
.dsh-org-banner-text {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.dsh-org-banner-close {
  -webkit-appearance: none;
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  flex: none;
  opacity: 0.75;
}
.dsh-org-banner-close:hover { background: var(--dsh-org-hover); opacity: 1; }
.dsh-org-banner-action {
  -webkit-appearance: none;
  appearance: none;
  border: 1px solid var(--dsh-org-border);
  border-radius: 6px;
  background: transparent;
  color: var(--dsh-org-text);
  padding: 2px 7px;
  font-size: 10px;
  cursor: pointer;
  flex: none;
  white-space: nowrap;
}
.dsh-org-banner-action:hover { background: var(--dsh-org-hover); }

.dsh-org-body {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

/* chat selector shown only when the chat list is collapsed */
.dsh-org-chatselectbar {
  display: none;
  flex: none;
  align-items: center;
  gap: 6px;
  padding: 7px 10px;
  border-bottom: 1px solid var(--dsh-org-border);
  background: var(--dsh-org-surface);
}
.dsh-org-chatselect-label {
  flex: none;
  font-size: 9.5px;
  letter-spacing: 0.08em;
  color: var(--dsh-org-text-3);
  text-transform: uppercase;
}
.dsh-org-chatselect {
  flex: 1;
  min-width: 0;
  height: 28px;
  border: 1px solid var(--dsh-org-border);
  border-radius: 7px;
  background: var(--dsh-org-input-bg);
  color: var(--dsh-org-text);
  font-family: inherit;
  font-size: 11.5px;
  padding: 0 7px;
}

/* chat view */
.dsh-org-chat {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
}
.dsh-org-chatlist {
  width: 152px;
  flex: 0 0 152px;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--dsh-org-border);
  background: color-mix(in srgb, var(--dsh-org-bg-2) 30%, transparent);
}
.dsh-org-chatlist-head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 9px 9px 7px 11px;
}
.dsh-org-chatlist-titlewrap {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}
.dsh-org-chatlist-title {
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--dsh-org-text-2);
  text-transform: uppercase;
  white-space: nowrap;
}
.dsh-org-chatlist-sub {
  font-size: 9.5px;
  color: var(--dsh-org-text-3);
  white-space: nowrap;
}
.dsh-org-chatlist-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 6px 10px;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.dsh-org-chatlist-section { margin-top: 7px; }
.dsh-org-chatlist-section:first-child { margin-top: 0; }
.dsh-org-chatlist-label {
  display: flex;
  justify-content: space-between;
  padding: 4px 6px 3px;
  font-size: 9px;
  letter-spacing: 0.1em;
  color: var(--dsh-org-text-3);
  text-transform: uppercase;
}
.dsh-org-chatlist-rows {
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.dsh-org-chatlist-empty {
  padding: 6px;
  font-size: 10.5px;
  color: var(--dsh-org-text-3);
}
.dsh-org-chatrow {
  -webkit-appearance: none;
  appearance: none;
  width: 100%;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px;
  border: 1px solid transparent;
  border-radius: 9px;
  background: transparent;
  color: var(--dsh-org-text);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  min-width: 0;
  transition: background 0.12s, border-color 0.12s;
}
.dsh-org-chatrow:hover { background: var(--dsh-org-hover); }
.dsh-org-chatrow.is-active {
  background: var(--dsh-org-brand-tint);
  border-color: var(--dsh-org-brand-border);
}
.dsh-org-chatrow-avatar { flex: none; display: inline-flex; }
.dsh-org-chatrow-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.dsh-org-chatrow-top {
  display: flex;
  align-items: baseline;
  gap: 5px;
  min-width: 0;
}
.dsh-org-chatrow-name {
  flex: 1;
  min-width: 0;
  font-size: 11.5px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-org-chatrow-time {
  flex: none;
  font-size: 9px;
  color: var(--dsh-org-text-3);
  white-space: nowrap;
}
.dsh-org-chatrow-preview {
  font-size: 10px;
  color: var(--dsh-org-text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-org-chatrow-empty { color: var(--dsh-org-text-3); }
.dsh-org-workingdot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsh-org-warn);
  animation: dsh-org-pulse 1.2s ease-in-out infinite;
}

.dsh-org-chatmain {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--dsh-org-bg);
}
.dsh-org-chathead {
  flex: none;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 11px;
  border-bottom: 1px solid var(--dsh-org-border);
  background: var(--dsh-org-surface);
  min-width: 0;
}
.dsh-org-chathead-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.dsh-org-chathead-title {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.dsh-org-chathead-name {
  font-size: 12.5px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-org-chathead-meta {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  min-width: 0;
  font-size: 10px;
  color: var(--dsh-org-text-3);
}
.dsh-org-chathead-actions {
  flex: none;
  display: flex;
  align-items: center;
  gap: 5px;
}
.dsh-org-stack {
  display: inline-flex;
  align-items: center;
  margin-right: 1px;
}
.dsh-org-stackitem {
  display: inline-flex;
  margin-left: -5px;
}
.dsh-org-stackitem:first-child { margin-left: 0; }
.dsh-org-stackitem .dsh-org-avatar { border-color: var(--dsh-org-bg-2); }
.dsh-org-working {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 10px;
  color: var(--dsh-org-accent);
  white-space: nowrap;
}

/* avatars */
.dsh-org-avatar {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: 1px solid transparent;
  font-size: 13px;
  line-height: 1;
  overflow: hidden;
  user-select: none;
}
.dsh-org-avatar-xs { width: 18px; height: 18px; font-size: 10px; }
.dsh-org-avatar-sm { width: 22px; height: 22px; font-size: 11px; }
.dsh-org-avatar-lg { width: 36px; height: 36px; font-size: 18px; }
.dsh-org-avatar-group {
  background: var(--dsh-org-brand-tint);
  border-color: var(--dsh-org-brand-border);
}
.dsh-org-badge {
  display: inline-flex;
  align-items: center;
  flex: none;
  padding: 1px 6px;
  border: 1px solid var(--dsh-org-border);
  border-radius: 999px;
  background: var(--dsh-org-input-bg);
  color: var(--dsh-org-text-2);
  font-size: 9px;
  line-height: 1.5;
  white-space: nowrap;
}
.dsh-org-badge-brand {
  border-color: var(--dsh-org-brand-border);
  background: var(--dsh-org-brand-tint);
  color: var(--dsh-org-accent);
}

/* jobs strip */
.dsh-org-jobs {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 3px;
  max-height: 78px;
  overflow-y: auto;
  padding: 6px 11px;
  border-bottom: 1px solid var(--dsh-org-border);
  background: var(--dsh-org-brand-tint);
}
.dsh-org-job {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  font-size: 10.5px;
  color: var(--dsh-org-text-2);
}
.dsh-org-job-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsh-org-warn);
}
.dsh-org-job-dot.is-running {
  background: var(--dsh-org-accent);
  animation: dsh-org-pulse 1.2s ease-in-out infinite;
}
.dsh-org-job-dot.is-queued { background: var(--dsh-org-text-3); }
.dsh-org-job-status {
  flex: none;
  font-size: 9.5px;
  color: var(--dsh-org-text-3);
  white-space: nowrap;
}
.dsh-org-job-titles {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--dsh-org-text);
}
.dsh-org-job-assigned {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--dsh-org-text-3);
}

/* messages */
.dsh-org-msgs {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
}
.dsh-org-msgs-empty {
  flex: 1;
  min-height: 160px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
  text-align: center;
  padding: 18px;
  color: var(--dsh-org-text-2);
}
.dsh-org-msgs-empty-icon { font-size: 22px; line-height: 1; opacity: 0.85; }
.dsh-org-msgs-empty-title { font-size: 12px; font-weight: 600; color: var(--dsh-org-text); }
.dsh-org-msgs-empty-text { font-size: 11px; color: var(--dsh-org-text-2); max-width: 240px; }
.dsh-org-msg {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
  max-width: 100%;
}
.dsh-org-msg-user { justify-content: flex-end; }
.dsh-org-msg-body {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-width: calc(100% - 36px);
}
.dsh-org-msg-user .dsh-org-msg-body {
  align-items: flex-end;
  max-width: 86%;
}
.dsh-org-msg-meta {
  display: flex;
  align-items: baseline;
  gap: 6px;
  flex-wrap: wrap;
  padding: 0 2px;
  min-width: 0;
}
.dsh-org-msg-name {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--dsh-org-text);
}
.dsh-org-msg-role {
  font-size: 10px;
  color: var(--dsh-org-text-3);
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-org-bubble {
  padding: 7px 10px;
  border-radius: 12px;
  border: 1px solid var(--dsh-org-border);
  background: var(--dsh-org-bg-2);
  color: var(--dsh-org-text);
  font-size: 12px;
  line-height: 1.55;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-word;
  max-width: 100%;
}
.dsh-org-msg-user .dsh-org-bubble {
  background: var(--dsh-org-brand-tint);
  border-color: var(--dsh-org-brand-border);
  border-bottom-right-radius: 4px;
}
.dsh-org-msg-emp .dsh-org-bubble {
  border-top-left-radius: 4px;
}
.dsh-org-bubble.is-error {
  border-color: color-mix(in srgb, var(--dsh-org-danger) 45%, transparent);
  background: var(--dsh-org-danger-tint);
}
.dsh-org-msg-system {
  display: block;
  align-self: center;
  max-width: 92%;
  padding: 1px 10px;
  text-align: center;
  font-size: 10px;
  line-height: 1.6;
  color: var(--dsh-org-text-3);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.dsh-org-msg-foot {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
  padding: 0 2px;
  min-width: 0;
}
.dsh-org-msg-user .dsh-org-msg-foot { justify-content: flex-end; }
.dsh-org-msg-time {
  font-size: 9.5px;
  color: var(--dsh-org-text-3);
}
.dsh-org-msg-action {
  -webkit-appearance: none;
  appearance: none;
  border: none;
  background: transparent;
  padding: 0;
  font-family: inherit;
  font-size: 10px;
  color: var(--dsh-org-text-3);
  cursor: pointer;
  border-radius: 4px;
}
.dsh-org-msg-action:hover:not(:disabled) {
  color: var(--dsh-org-accent);
  text-decoration: underline;
}
.dsh-org-msg-action:disabled { opacity: 0.5; cursor: default; }
.dsh-org-mention {
  color: var(--dsh-org-accent);
  font-weight: 500;
}

/* composer */
.dsh-org-composerwrap {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px 10px;
  border-top: 1px solid var(--dsh-org-border);
  background: var(--dsh-org-surface);
}
.dsh-org-mentions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  max-height: 54px;
  overflow-y: auto;
  padding: 0 1px;
}
.dsh-org-mentions-label {
  margin-right: 2px;
  font-size: 9px;
  letter-spacing: 0.08em;
  color: var(--dsh-org-text-3);
  text-transform: uppercase;
}
.dsh-org-mentionchip {
  -webkit-appearance: none;
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px 2px 3px;
  border: 1px solid var(--dsh-org-border);
  border-radius: 999px;
  background: var(--dsh-org-input-bg);
  color: var(--dsh-org-text-2);
  font-family: inherit;
  font-size: 10px;
  line-height: 1.5;
  white-space: nowrap;
  cursor: pointer;
}
.dsh-org-mentionchip:hover {
  background: var(--dsh-org-brand-tint);
  border-color: var(--dsh-org-brand-border);
  color: var(--dsh-org-text);
}
.dsh-org-mentionchip-icon {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  font-size: 10px;
  line-height: 1;
  overflow: hidden;
}
.dsh-org-composer-error {
  padding: 5px 8px;
  border: 1px solid color-mix(in srgb, var(--dsh-org-danger) 45%, transparent);
  border-radius: 7px;
  background: var(--dsh-org-danger-tint);
  color: var(--dsh-org-text);
  font-size: 10.5px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.dsh-org-composer {
  display: flex;
  align-items: flex-end;
  gap: 6px;
  padding: 5px 5px 5px 9px;
  border: 1px solid var(--dsh-org-border);
  border-radius: 12px;
  background: var(--dsh-org-input-bg);
  transition: border-color 0.14s, box-shadow 0.14s;
}
.dsh-org-composer:focus-within {
  border-color: var(--dsh-org-brand-border);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsh-org-accent) 13%, transparent);
}
.dsh-org-composerinput {
  flex: 1;
  min-width: 0;
  max-height: 140px;
  overflow-y: auto;
  resize: none;
  border: none;
  outline: none;
  background: transparent;
  color: var(--dsh-org-text);
  font-family: inherit;
  font-size: 12px;
  line-height: 1.5;
  padding: 3px 0;
}
.dsh-org-composerinput::placeholder { color: var(--dsh-org-text-3); }
.dsh-org-send {
  -webkit-appearance: none;
  appearance: none;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: 1px solid transparent;
  border-radius: 9px;
  background: var(--dsh-org-accent);
  color: var(--dsh-org-on-accent);
  cursor: pointer;
  transition: opacity 0.14s, transform 0.14s;
}
.dsh-org-send:hover:not(:disabled) { transform: translateY(-1px); }
.dsh-org-send:disabled { opacity: 0.38; cursor: default; }
.dsh-org-composer-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 2px;
  font-size: 9.5px;
  color: var(--dsh-org-text-3);
  min-width: 0;
}
.dsh-org-composer-hint {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}
.dsh-org-composer-count { flex: none; white-space: nowrap; }
.dsh-org-fileinput { display: none; }
.dsh-org-attachbtn { flex: none; margin-bottom: 1px; }
.dsh-org-attachbtn:disabled { opacity: 0.4; cursor: default; }
.dsh-org-attachments {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 0 1px;
}
.dsh-org-attachment {
  position: relative;
  width: 52px;
  height: 52px;
  border: 1px solid var(--dsh-org-border);
  border-radius: 8px;
  overflow: hidden;
  background: var(--dsh-org-input-bg);
}
.dsh-org-attachment img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.dsh-org-attachment-remove {
  -webkit-appearance: none;
  appearance: none;
  position: absolute;
  top: 2px;
  right: 2px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  padding: 0;
  border: 1px solid rgba(255, 255, 255, 0.35);
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.62);
  color: #fff;
  cursor: pointer;
}
.dsh-org-msg-images {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 5px;
}
.dsh-org-msg-image-link {
  display: block;
  max-width: 190px;
  border: 1px solid var(--dsh-org-border);
  border-radius: 8px;
  overflow: hidden;
  text-decoration: none;
}
.dsh-org-msg-image {
  display: block;
  max-width: 100%;
  max-height: 190px;
  width: auto;
  height: auto;
  object-fit: contain;
}

/* generic state and skeleton */
.dsh-org-state {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 22px 18px;
  text-align: center;
  color: var(--dsh-org-text-2);
}
.dsh-org-state-inline {
  flex: none;
  margin-top: 10px;
  padding: 20px 14px;
  border: 1px dashed var(--dsh-org-border);
  border-radius: var(--dsh-org-radius-lg);
  background: var(--dsh-org-surface);
}
.dsh-org-state-icon { font-size: 24px; line-height: 1; opacity: 0.85; }
.dsh-org-state-title { font-size: 12.5px; font-weight: 600; color: var(--dsh-org-text); }
.dsh-org-state-text {
  max-width: 280px;
  font-size: 11px;
  line-height: 1.6;
  color: var(--dsh-org-text-2);
  overflow-wrap: anywhere;
}
.dsh-org-skeleton {
  flex: 1;
  min-height: 0;
  display: flex;
  gap: 10px;
  padding: 10px 12px;
}
.dsh-org-skel-side {
  flex: 0 0 140px;
  width: 140px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.dsh-org-skel-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.dsh-org-skel-row {
  display: flex;
  align-items: center;
  gap: 7px;
}
.dsh-org-skel-block {
  display: block;
  height: 10px;
  border-radius: 6px;
  background: linear-gradient(
    90deg,
    var(--dsh-org-hover) 25%,
    color-mix(in srgb, var(--dsh-org-hover) 45%, transparent) 37%,
    var(--dsh-org-hover) 63%
  );
  background-size: 400% 100%;
  animation: dsh-org-shimmer 1.4s ease infinite;
}
.dsh-org-skel-avatar {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  flex: none;
}
.dsh-org-skel-lines {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.dsh-org-skel-short { width: 55%; }
.dsh-org-skel-wide { width: 75%; }
.dsh-org-skel-bubble {
  width: 70%;
  height: 42px;
  border-radius: 12px;
}
.dsh-org-skel-bubble.is-right {
  align-self: flex-end;
  width: 55%;
  background: var(--dsh-org-brand-tint);
}
@keyframes dsh-org-shimmer {
  0% { background-position: 100% 0; }
  100% { background-position: -100% 0; }
}

/* team view */
.dsh-org-team {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px 12px 24px;
}
.dsh-org-card {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 11px;
  border: 1px solid var(--dsh-org-border);
  border-radius: var(--dsh-org-radius-lg);
  background: var(--dsh-org-surface);
}
.dsh-org-teamcard { gap: 9px; }
.dsh-org-card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}
.dsh-org-card-main { min-width: 0; flex: 1; }
.dsh-org-card-actions { flex: none; display: flex; align-items: center; gap: 5px; }
.dsh-org-card-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  font-size: 12px;
  font-weight: 600;
  color: var(--dsh-org-text);
}
.dsh-org-card-desc {
  margin-top: 2px;
  font-size: 10.5px;
  line-height: 1.55;
  color: var(--dsh-org-text-2);
  overflow-wrap: anywhere;
}
.dsh-org-dirty {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border: 1px solid color-mix(in srgb, var(--dsh-org-warn) 40%, transparent);
  border-radius: 999px;
  background: color-mix(in srgb, var(--dsh-org-warn) 10%, transparent);
  color: var(--dsh-org-warn);
  font-size: 9px;
  font-weight: 400;
  line-height: 1.5;
  white-space: nowrap;
}
.dsh-org-error,
.dsh-org-modal-err {
  padding: 6px 8px;
  border: 1px solid color-mix(in srgb, var(--dsh-org-danger) 45%, transparent);
  border-radius: 8px;
  background: var(--dsh-org-danger-tint);
  color: var(--dsh-org-text);
  font-size: 11px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.dsh-org-form {
  display: flex;
  flex-direction: column;
  gap: 9px;
  min-width: 0;
}
.dsh-org-form-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 9px 10px;
  align-items: start;
}
.dsh-org-form-section {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 3px;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.1em;
  color: var(--dsh-org-text-3);
  text-transform: uppercase;
  white-space: nowrap;
}
.dsh-org-form-section:first-child { margin-top: 0; }
.dsh-org-form-section::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--dsh-org-border);
}
.dsh-org-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.dsh-org-field-wide { grid-column: 1 / -1; }
.dsh-org-field-label {
  display: flex;
  align-items: center;
  gap: 3px;
  font-size: 10.5px;
  line-height: 1.4;
  color: var(--dsh-org-text-2);
  letter-spacing: 0.02em;
}
.dsh-org-req { color: var(--dsh-org-danger); }
.dsh-org-input,
.dsh-org-select,
.dsh-org-textarea {
  width: 100%;
  min-width: 0;
  border: 1px solid var(--dsh-org-border);
  border-radius: 8px;
  background: var(--dsh-org-input-bg);
  color: var(--dsh-org-text);
  font-family: inherit;
  font-size: 11.5px;
  line-height: 1.5;
  padding: 6px 8px;
  outline: none;
  transition: border-color 0.14s, box-shadow 0.14s;
}
.dsh-org-input { height: 30px; }
.dsh-org-select { height: 30px; padding: 0 7px; }
.dsh-org-textarea {
  resize: vertical;
  min-height: 54px;
  line-height: 1.55;
}
.dsh-org-input::placeholder,
.dsh-org-textarea::placeholder { color: var(--dsh-org-text-3); }
.dsh-org-input:focus,
.dsh-org-select:focus,
.dsh-org-textarea:focus {
  border-color: var(--dsh-org-brand-border);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsh-org-accent) 12%, transparent);
}
.dsh-org-input:focus-visible,
.dsh-org-select:focus-visible,
.dsh-org-textarea:focus-visible { outline: none; }
.dsh-org-field.has-error .dsh-org-input,
.dsh-org-field.has-error .dsh-org-select,
.dsh-org-field.has-error .dsh-org-textarea {
  border-color: color-mix(in srgb, var(--dsh-org-danger) 70%, transparent);
}
.dsh-org-field-hint {
  font-size: 10px;
  line-height: 1.5;
  color: var(--dsh-org-text-3);
  overflow-wrap: anywhere;
}
.dsh-org-fielderr {
  font-size: 10px;
  line-height: 1.5;
  color: var(--dsh-org-danger);
  overflow-wrap: anywhere;
}
.dsh-org-colorrow {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
}
input.dsh-org-color {
  flex: none;
  width: 32px;
  height: 30px;
  padding: 2px;
  border: 1px solid var(--dsh-org-border);
  border-radius: 8px;
  background: var(--dsh-org-input-bg);
  cursor: pointer;
}
.dsh-org-swatches {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}
.dsh-org-swatchbtn {
  flex: none;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 2px solid transparent;
  border-radius: 50%;
  background-clip: padding-box;
  box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.18);
  cursor: pointer;
}
.dsh-org-swatchbtn.is-active {
  border-color: var(--dsh-org-text);
  box-shadow: inset 0 0 0 1px var(--dsh-org-bg);
}
.dsh-org-keyrow {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}
.dsh-org-keyrow .dsh-org-input { flex: 1; }

/* team heading and org tree */
.dsh-org-team-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 8px;
  padding: 2px 1px 0;
  min-width: 0;
}
.dsh-org-section-title {
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.09em;
  color: var(--dsh-org-text-3);
  text-transform: uppercase;
}
.dsh-org-section-sub {
  margin-top: 2px;
  font-size: 10px;
  color: var(--dsh-org-text-3);
}
.dsh-org-tree {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.dsh-org-tree-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 12px;
  min-width: 0;
}
.dsh-org-tree-group-label {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 1px;
  font-size: 9.5px;
  letter-spacing: 0.08em;
  color: var(--dsh-org-text-3);
  text-transform: uppercase;
}
.dsh-org-tree-branch {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.dsh-org-tree-children {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-left: 14px;
  margin-top: 6px;
  padding-left: 10px;
  border-left: 1px solid var(--dsh-org-border);
  min-width: 0;
}
.dsh-org-tree-children > .dsh-org-tree-branch > .dsh-org-emp::before {
  content: '';
  position: absolute;
  left: -10px;
  top: 18px;
  width: 10px;
  height: 1px;
  background: var(--dsh-org-border);
}
.dsh-org-emp {
  position: relative;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 9px;
  border: 1px solid var(--dsh-org-border);
  border-radius: var(--dsh-org-radius);
  background: color-mix(in srgb, var(--dsh-org-bg-2) 55%, transparent);
}
.dsh-org-emp-main {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
}
.dsh-org-emp-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.dsh-org-emp-top {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  min-width: 0;
}
.dsh-org-emp-name {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--dsh-org-text);
  overflow-wrap: anywhere;
}
.dsh-org-emp-role {
  font-size: 10px;
  color: var(--dsh-org-text-2);
  overflow-wrap: anywhere;
}
.dsh-org-keybadge {
  display: inline-flex;
  align-items: center;
  flex: none;
  padding: 1px 5px;
  border: 1px solid var(--dsh-org-border);
  border-radius: 5px;
  font-size: 9px;
  line-height: 1.5;
  color: var(--dsh-org-text-3);
  white-space: nowrap;
}
.dsh-org-keybadge.is-ok {
  border-color: color-mix(in srgb, var(--dsh-org-success) 42%, transparent);
  background: color-mix(in srgb, var(--dsh-org-success) 10%, transparent);
  color: var(--dsh-org-success);
}
.dsh-org-keybadge.is-missing {
  border-color: color-mix(in srgb, var(--dsh-org-warn) 35%, transparent);
  background: color-mix(in srgb, var(--dsh-org-warn) 8%, transparent);
  color: var(--dsh-org-warn);
}
.dsh-org-emp-line {
  font-size: 10px;
  color: var(--dsh-org-text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-org-emp-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 3px 8px;
  font-size: 9.5px;
  line-height: 1.5;
  color: var(--dsh-org-text-3);
}
.dsh-org-emp-preset {
  min-width: 0;
  overflow-wrap: anywhere;
}
.dsh-org-emp-duties {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  font-size: 10px;
  line-height: 1.5;
  color: var(--dsh-org-text-2);
  overflow-wrap: anywhere;
}
.dsh-org-emp-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 3px;
  padding-left: 34px;
  min-width: 0;
}
.dsh-org-confirm-text {
  font-size: 10px;
  color: var(--dsh-org-text-3);
  overflow-wrap: anywhere;
}

/* member picker */
.dsh-org-members-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
  border: 1px solid transparent;
  border-radius: 8px;
}
.dsh-org-members-field.has-error {
  padding: 6px;
  border-color: color-mix(in srgb, var(--dsh-org-danger) 45%, transparent);
}
.dsh-org-members-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}
.dsh-org-members-tools {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
}
.dsh-org-count {
  font-size: 10px;
  font-weight: 400;
  color: var(--dsh-org-text-3);
}
.dsh-org-checkgrid {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 190px;
  overflow-y: auto;
  padding: 5px;
  border: 1px solid var(--dsh-org-border);
  border-radius: 8px;
  background: var(--dsh-org-input-bg);
}
.dsh-org-check {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 4px 5px;
  border: 1px solid transparent;
  border-radius: 6px;
  color: var(--dsh-org-text-2);
  font-size: 11px;
  cursor: pointer;
}
.dsh-org-check:hover { background: var(--dsh-org-hover); }
.dsh-org-check.is-checked {
  border-color: var(--dsh-org-brand-border);
  background: var(--dsh-org-brand-tint);
  color: var(--dsh-org-text);
}
.dsh-org-check input[type="checkbox"] {
  flex: none;
  width: 13px;
  height: 13px;
  margin: 0;
  accent-color: var(--dsh-org-accent);
  cursor: pointer;
}
.dsh-org-check-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* modal */
.dsh-org-overlay {
  position: fixed;
  inset: 0;
  z-index: 1200;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: var(--dsw-alias-bg-mask-1, rgba(0, 0, 0, 0.45));
  -webkit-backdrop-filter: var(--dsw-mask-blur, blur(2px));
  backdrop-filter: var(--dsw-mask-blur, blur(2px));
  font-family: var(--dsw-font-family, inherit);
  color: var(--dsh-org-text);
}
.dsh-org-modal {
  width: min(480px, 100%);
  max-height: calc(100vh - 40px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--dsh-org-border-strong);
  border-radius: var(--dsh-org-radius-lg);
  background: var(--dsh-org-bg-2);
  box-shadow: var(--dsh-org-shadow);
  outline: none;
}
.dsh-org-modal-wide { width: min(560px, 100%); }
.dsh-org-modal-head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 14px 8px;
}
.dsh-org-modal-title {
  margin: 0;
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--dsh-org-text);
  overflow-wrap: anywhere;
}
.dsh-org-modal-form {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.dsh-org-modal-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 2px 14px 12px;
}
.dsh-org-modal-foot {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 10px 14px 12px;
  border-top: 1px solid var(--dsh-org-border);
  background: color-mix(in srgb, var(--dsh-org-bg-3) 35%, transparent);
  min-width: 0;
}
.dsh-org-modal-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
  flex: none;
}
.dsh-org-foothint {
  min-width: 0;
  font-size: 10px;
  color: var(--dsh-org-text-3);
  overflow-wrap: anywhere;
}
.dsh-org-groupdel {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  min-width: 0;
  flex: 1;
}

/* project onboarding + read-only binding info */
.dsh-org-onboard {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  justify-content: center;
  padding: 18px 14px 28px;
}
.dsh-org-onboard-card {
  width: 100%;
  max-width: 430px;
  height: fit-content;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px 16px 18px;
  border: 1px solid var(--dsh-org-border);
  border-radius: var(--dsh-org-radius-lg);
  background: var(--dsh-org-surface);
  min-width: 0;
}
.dsh-org-onboard-icon {
  font-size: 26px;
  line-height: 1;
  text-align: left;
}
.dsh-org-onboard-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--dsh-org-text);
  overflow-wrap: anywhere;
}
.dsh-org-onboard-text {
  margin: 0;
  font-size: 11px;
  line-height: 1.65;
  color: var(--dsh-org-text-2);
  overflow-wrap: anywhere;
}
.dsh-org-binding {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  padding: 8px 9px;
  border: 1px solid var(--dsh-org-border);
  border-radius: 8px;
  background: var(--dsh-org-input-bg);
}
.dsh-org-binding-row {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.dsh-org-binding-label {
  font-size: 9.5px;
  letter-spacing: 0.06em;
  color: var(--dsh-org-text-3);
  text-transform: uppercase;
}
.dsh-org-binding-value {
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--dsh-org-text);
  overflow-wrap: anywhere;
}
.dsh-org-binding-path {
  font-family: var(--dsw-font-family-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
  font-size: 10.5px;
  line-height: 1.5;
  color: var(--dsh-org-text-2);
  overflow-wrap: anywhere;
  word-break: break-all;
}
.dsh-org-onboard-perm {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  padding: 8px 9px;
  border: 1px solid var(--dsh-org-brand-border);
  border-radius: 8px;
  background: var(--dsh-org-brand-tint);
}
.dsh-org-onboard-perm-label {
  font-size: 10px;
  line-height: 1.5;
  color: var(--dsh-org-text-2);
}
.dsh-org-onboard-perm-value {
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.5;
  color: var(--dsh-org-text);
  overflow-wrap: anywhere;
}
.dsh-org-onboard-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 2px;
  min-width: 0;
}
.dsh-org-onboard-submit {
  align-self: flex-start;
  height: 34px;
  padding: 0 16px;
}
.dsh-org-teamhead-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  padding: 7px 9px;
  border: 1px dashed var(--dsh-org-border);
  border-radius: 8px;
  background: var(--dsh-org-surface);
}
.dsh-org-teamhead-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 2px 6px;
  min-width: 0;
  font-size: 10px;
  line-height: 1.5;
  color: var(--dsh-org-text-3);
}
.dsh-org-teamhead-value {
  color: var(--dsh-org-text-2);
  overflow-wrap: anywhere;
}

/* employee permission summary */
.dsh-org-emp-perms {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.dsh-org-permchip {
  display: inline-flex;
  align-items: center;
  max-width: 100%;
  padding: 1px 6px;
  border: 1px solid var(--dsh-org-border);
  border-radius: 999px;
  background: var(--dsh-org-input-bg);
  color: var(--dsh-org-text-3);
  font-size: 9.5px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}
.dsh-org-permchip.is-accent {
  border-color: var(--dsh-org-brand-border);
  background: var(--dsh-org-brand-tint);
  color: var(--dsh-org-text-2);
}
.dsh-org-check-role {
  flex: none;
  margin-left: auto;
  max-width: 42%;
  font-size: 9.5px;
  color: var(--dsh-org-text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-org-perm-note {
  margin: 0;
  padding: 6px 8px;
  border: 1px solid var(--dsh-org-border);
  border-radius: 8px;
  background: var(--dsh-org-surface);
  font-size: 10px;
  line-height: 1.55;
  color: var(--dsh-org-text-2);
  overflow-wrap: anywhere;
}

/* agent preset detail */
.dsh-org-preset-detail {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 6px 8px;
  border: 1px solid var(--dsh-org-border);
  border-radius: 8px;
  background: var(--dsh-org-surface);
  font-size: 10px;
  line-height: 1.55;
  color: var(--dsh-org-text-2);
  overflow-wrap: anywhere;
}
.dsh-org-preset-detail.is-warn {
  border-color: color-mix(in srgb, var(--dsh-org-warn) 42%, transparent);
  background: color-mix(in srgb, var(--dsh-org-warn) 8%, transparent);
}
.dsh-org-preset-detail-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  color: var(--dsh-org-text);
  font-weight: 600;
}
.dsh-org-preset-detail-id {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 9px;
  font-weight: 400;
  color: var(--dsh-org-text-3);
}
.dsh-org-preset-detail-warn {
  color: var(--dsh-org-warn);
  font-size: 10px;
  line-height: 1.5;
}

/* MCP tool connections */
.dsh-org-mcp-section {
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
}
.dsh-org-mcp-errors {
  padding: 6px 8px;
  border: 1px solid color-mix(in srgb, var(--dsh-org-danger) 45%, transparent);
  border-radius: 8px;
  background: var(--dsh-org-danger-tint);
  color: var(--dsh-org-text);
  font-size: 10px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}
.dsh-org-mcp-errors-title {
  margin-bottom: 2px;
  font-weight: 600;
}
.dsh-org-mcp-errors-list {
  margin: 0;
  padding-left: 16px;
}
.dsh-org-mcp-errors-list li + li { margin-top: 2px; }
.dsh-org-mcp-empty {
  padding: 9px 10px;
  border: 1px dashed var(--dsh-org-border);
  border-radius: 8px;
  background: var(--dsh-org-surface);
  color: var(--dsh-org-text-3);
  font-size: 10px;
  line-height: 1.55;
  text-align: center;
}
.dsh-org-mcp-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
}
.dsh-org-mcp-card {
  gap: 7px;
  padding: 8px 9px;
}
.dsh-org-mcp-card-head { align-items: center; }
.dsh-org-mcp-card-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 7px;
  min-width: 0;
  font-size: 10.5px;
  font-weight: 600;
  color: var(--dsh-org-text-2);
}
.dsh-org-mcp-tool-preview {
  min-width: 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 9px;
  font-weight: 400;
  color: var(--dsh-org-text-3);
  overflow-wrap: anywhere;
}
.dsh-org-mcp-fields {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 8px 9px;
  align-items: start;
}
.dsh-org-mcp-code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 10px;
}
.dsh-org-mcp-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.dsh-org-mcp-reload {
  margin: 0;
  padding: 6px 8px;
  border: 1px solid color-mix(in srgb, var(--dsh-org-warn) 42%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--dsh-org-warn) 8%, transparent);
  color: var(--dsh-org-text);
  font-size: 10px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}

/* @所有人群聊提醒 chip */
.dsh-org-mentionchip-all {
  border-style: dashed;
  border-color: var(--dsh-org-brand-border);
  color: var(--dsh-org-text);
}
.dsh-org-mentionchip-all .dsh-org-mentionchip-icon {
  background: var(--dsh-org-brand-tint);
}

/* container-query adaptations for the right sidebar */
@container dsh-org (max-width: 560px) {
  .dsh-org-chatlist {
    width: 138px;
    flex-basis: 138px;
  }
}
@container dsh-org (max-width: 420px) {
  .dsh-org-chatlist { display: none; }
  .dsh-org-chatselectbar { display: flex; }
  .dsh-org-skel-side { display: none; }
  .dsh-org-top { padding: 9px 10px 8px; }
  .dsh-org-banner { margin-left: 8px; margin-right: 8px; }
  .dsh-org-team { padding: 8px 10px 22px; }
  .dsh-org-onboard { padding: 12px 10px 22px; }
}

@media (max-width: 520px) {
  .dsh-org-overlay { padding: 10px; }
  .dsh-org-modal { max-height: calc(100vh - 20px); }
  .dsh-org-form-grid { grid-template-columns: minmax(0, 1fr); }
  .dsh-org-mcp-fields { grid-template-columns: minmax(0, 1fr); }
  .dsh-org-modal-head { padding: 10px 12px 6px; }
  .dsh-org-modal-body { padding: 2px 12px 10px; }
  .dsh-org-modal-foot { padding: 9px 12px 10px; }
}
@media (prefers-reduced-motion: reduce) {
  .dsh-org-spinner,
  .dsh-org-iconbtn.is-loading .dsh-org-icon,
  .dsh-org-workingdot,
  .dsh-org-job-dot.is-running,
  .dsh-org-status.is-busy .dsh-org-status-dot,
  .dsh-org-skel-block {
    animation: none !important;
  }
}
`;

    /* ------------------------------------------------------------------ */
    /* shared components                                                   */
    /* ------------------------------------------------------------------ */

    function Avatar(props) {
      const color = safeColor(props.color);
      const sizeClass = props.size ? ' dsh-org-avatar-' + props.size : '';
      return h('span', {
        className: 'dsh-org-avatar' + sizeClass,
        style: {
          backgroundColor: hexToRgba(color, 0.24),
          borderColor: hexToRgba(color, 0.42),
        },
        'aria-hidden': 'true',
      }, String(props.avatar || DEFAULT_AVATAR));
    }

    function MentionText(props) {
      const text = typeof props.text === 'string' ? props.text : String(props.text === null || props.text === undefined ? '' : props.text);
      if (!text) return null;
      const parts = text.split(/(@[^\s@]+)/g);
      return parts.map((part, index) => (
        part.charAt(0) === '@'
          ? h('span', { key: index, className: 'dsh-org-mention' }, part)
          : h(React.Fragment, { key: index }, part)
      ));
    }

    function Spinner() {
      return h('span', { className: 'dsh-org-spinner', 'aria-hidden': 'true' });
    }

    function Modal(props) {
      const [titleId] = useState(() => 'dsh-org-dialog-title-' + (++dialogSequence));
      const dialogRef = useRef(null);
      const onCloseRef = useRef(props.onClose);
      onCloseRef.current = props.onClose;
      const closeDisabledRef = useRef(props.closeDisabled);
      closeDisabledRef.current = props.closeDisabled;

      useEffect(() => {
        const handleKeyDown = (event) => {
          if (event.key !== 'Escape') return;
          if (closeDisabledRef.current) return;
          event.stopPropagation();
          onCloseRef.current();
        };
        document.addEventListener('keydown', handleKeyDown, true);
        const previous = document.activeElement;
        const dialog = dialogRef.current;
        if (dialog) {
          const scope = dialog.querySelector('.dsh-org-modal-body') || dialog;
          const focusable = scope.querySelector(
            'input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled])',
          );
          if (focusable && typeof focusable.focus === 'function') {
            focusable.focus();
          } else if (typeof dialog.focus === 'function') {
            dialog.focus();
          }
        }
        return () => {
          document.removeEventListener('keydown', handleKeyDown, true);
          if (previous && typeof previous.focus === 'function') {
            try {
              previous.focus();
            } catch (_) {
              /* the trigger may no longer exist */
            }
          }
        };
      }, []);

      const requestClose = () => {
        if (props.closeDisabled) return;
        if (typeof props.onClose === 'function') props.onClose();
      };

      const content = h(React.Fragment, null,
        h('div', { className: 'dsh-org-modal-body' }, props.children),
        props.footer || null,
      );

      return h('div', {
        className: 'dsh-org-overlay',
        onMouseDown: (event) => {
          if (event.target === event.currentTarget) requestClose();
        },
      }, h('div', {
        className: 'dsh-org-modal' + (props.wide ? ' dsh-org-modal-wide' : ''),
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': titleId,
        ref: dialogRef,
        tabIndex: -1,
      },
        h('div', { className: 'dsh-org-modal-head' },
          h('h2', { id: titleId, className: 'dsh-org-modal-title' }, props.title),
          h('button', {
            type: 'button',
            className: 'dsh-org-iconbtn',
            title: '关闭',
            'aria-label': '关闭',
            onClick: requestClose,
            disabled: Boolean(props.closeDisabled),
          }, iconClose(14)),
        ),
        props.onSubmit
          ? h('form', { className: 'dsh-org-modal-form', onSubmit: props.onSubmit, noValidate: true }, content)
          : h('div', { className: 'dsh-org-modal-form' }, content),
      ));
    }

    function LoadingSkeleton() {
      return h('div', { className: 'dsh-org-skeleton', 'aria-hidden': 'true' },
        h('div', { className: 'dsh-org-skel-side' },
          [0, 1, 2, 3].map((index) => h('div', { key: index, className: 'dsh-org-skel-row' },
            h('span', { className: 'dsh-org-skel-block dsh-org-skel-avatar' }),
            h('span', { className: 'dsh-org-skel-lines' },
              h('span', { className: 'dsh-org-skel-block' }),
              h('span', { className: 'dsh-org-skel-block dsh-org-skel-short' }),
            ),
          )),
        ),
        h('div', { className: 'dsh-org-skel-main' },
          h('div', { className: 'dsh-org-skel-row' },
            h('span', { className: 'dsh-org-skel-block dsh-org-skel-wide' }),
          ),
          h('div', { className: 'dsh-org-skel-bubble' }),
          h('div', { className: 'dsh-org-skel-bubble' }),
          h('div', { className: 'dsh-org-skel-bubble is-right' }),
          h('div', { className: 'dsh-org-skel-bubble' }),
        ),
      );
    }

    /* ------------------------------------------------------------------ */
    /* chat list                                                           */
    /* ------------------------------------------------------------------ */

    function ChatRow(props) {
      const { chat, active, employee, employeesById, working, onSelect } = props;
      const messages = visibleChatMessages(chat);
      const last = messages.length > 0 ? messages[messages.length - 1] : null;
      let preview = '';
      if (last) {
        const raw = String(last.text || '').replace(/\s+/g, ' ').trim();
        if (last.role === 'user') {
          preview = '我：' + raw;
        } else if (last.role === 'employee') {
          const sender = last.senderId && employeesById ? employeesById.get(last.senderId) : null;
          const senderName = (sender && sender.name) || last.senderName || '员工';
          preview = senderName + '：' + raw;
        } else {
          preview = raw;
        }
      }
      if (preview.length > 58) preview = preview.slice(0, 58) + '…';
      if (!preview) preview = chat.kind === 'dm' ? '开始对话' : (chat.description || '群聊');
      const displayName = chatDisplayName(chat, employeesById);
      const timeSource = (last && last.at) || chat.updatedAt;
      const time = timeSource ? formatListTime(timeSource) : '';

      return h('button', {
        type: 'button',
        className: 'dsh-org-chatrow' + (active ? ' is-active' : ''),
        onClick: () => onSelect(chat.id),
        'aria-current': active ? 'true' : undefined,
        title: displayName,
      },
        h('span', { className: 'dsh-org-chatrow-avatar' },
          chat.kind === 'group'
            ? h('span', { className: 'dsh-org-avatar dsh-org-avatar-sm dsh-org-avatar-group', 'aria-hidden': 'true' }, '👥')
            : employee
              ? h(Avatar, { avatar: employee.avatar, color: employee.color, size: 'sm' })
              : h('span', { className: 'dsh-org-avatar dsh-org-avatar-sm', 'aria-hidden': 'true' }, '💬'),
        ),
        h('span', { className: 'dsh-org-chatrow-main' },
          h('span', { className: 'dsh-org-chatrow-top' },
            h('span', { className: 'dsh-org-chatrow-name' }, displayName),
            working ? h('span', { className: 'dsh-org-workingdot', title: '团队正在处理', 'aria-hidden': 'true' }) : null,
            h('span', { className: 'dsh-org-chatrow-time' }, time),
          ),
          h('span', { className: 'dsh-org-chatrow-preview' + (preview ? '' : ' dsh-org-chatrow-empty') }, preview),
        ),
      );
    }

    function ChatList(props) {
      const { chats, employeesById, activeChatId, onSelect, onNewGroup, jobs } = props;
      const groups = chats.filter((chat) => chat && chat.kind === 'group');
      const dms = chats.filter((chat) => chat && chat.kind === 'dm');
      const workingChatIds = new Set(
        (Array.isArray(jobs) ? jobs : [])
          .filter((job) => job && (job.status === 'queued' || job.status === 'running') && job.chatId)
          .map((job) => job.chatId),
      );

      const renderRow = (chat) => {
        const employee = chat.kind === 'dm' && chat.employeeId && employeesById
          ? employeesById.get(chat.employeeId)
          : null;
        return h(ChatRow, {
          key: chat.id,
          chat,
          active: chat.id === activeChatId,
          employee,
          employeesById,
          working: workingChatIds.has(chat.id),
          onSelect,
        });
      };

      return h('aside', { className: 'dsh-org-chatlist', 'aria-label': '会话列表' },
        h('div', { className: 'dsh-org-chatlist-head' },
          h('div', { className: 'dsh-org-chatlist-titlewrap' },
            h('span', { className: 'dsh-org-chatlist-title' }, '会话'),
            h('span', { className: 'dsh-org-chatlist-sub' }, chats.length + ' 个'),
          ),
          h('button', {
            type: 'button',
            className: 'dsh-org-iconbtn dsh-org-iconbtn-sm',
            title: '新建群聊',
            'aria-label': '新建群聊',
            onClick: onNewGroup,
          }, iconPlus(13)),
        ),
        h('div', { className: 'dsh-org-chatlist-scroll' },
          h('div', { className: 'dsh-org-chatlist-section' },
            h('div', { className: 'dsh-org-chatlist-label' },
              h('span', null, '群聊'),
              h('span', null, groups.length),
            ),
            groups.length > 0
              ? h('div', { className: 'dsh-org-chatlist-rows' }, groups.map(renderRow))
              : h('div', { className: 'dsh-org-chatlist-empty' }, '暂无群聊'),
          ),
          h('div', { className: 'dsh-org-chatlist-section' },
            h('div', { className: 'dsh-org-chatlist-label' },
              h('span', null, '私信'),
              h('span', null, dms.length),
            ),
            dms.length > 0
              ? h('div', { className: 'dsh-org-chatlist-rows' }, dms.map(renderRow))
              : h('div', { className: 'dsh-org-chatlist-empty' }, '暂无员工私信'),
          ),
        ),
      );
    }

    /* ------------------------------------------------------------------ */
    /* chat detail + composer                                              */
    /* ------------------------------------------------------------------ */

    function ChatComposer(props) {
      const {
        chat, employee, employees, draft, onDraftChange, onSend, sending, error,
        images, onImagesChange,
      } = props;
      const textareaRef = useRef(null);
      const imageInputRef = useRef(null);
      const [imageError, setImageError] = useState(null);
      const attachedImages = Array.isArray(images) ? images : [];

      useEffect(() => {
        const element = textareaRef.current;
        if (!element) return;
        element.style.height = 'auto';
        element.style.height = Math.min(element.scrollHeight, 140) + 'px';
      }, [draft]);

      useEffect(() => {
        setImageError(null);
      }, [chat.id]);

      const memberIds = chat.kind === 'dm'
        ? (chat.employeeId ? [chat.employeeId] : (Array.isArray(chat.memberIds) ? chat.memberIds : []))
        : (Array.isArray(chat.memberIds) ? chat.memberIds : []);
      const memberSet = new Set(memberIds);
      const orderedEmployees = chat.kind === 'dm'
        ? []
        : employees.slice().sort((first, second) => (
            (memberSet.has(second.id) ? 1 : 0) - (memberSet.has(first.id) ? 1 : 0)
          ));

      const insertToken = (token) => {
        const element = textareaRef.current;
        const current = typeof draft === 'string' ? draft : '';
        let start = current.length;
        let end = current.length;
        if (element && typeof element.selectionStart === 'number' && typeof element.selectionEnd === 'number') {
          if (typeof document !== 'undefined' && document.activeElement === element) {
            start = element.selectionStart;
            end = element.selectionEnd;
          }
        }
        const next = current.slice(0, start) + token + current.slice(end);
        onDraftChange(chat.id, next);
        if (element && typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
          window.requestAnimationFrame(() => {
            if (!textareaRef.current) return;
            const caret = start + token.length;
            textareaRef.current.focus();
            try {
              textareaRef.current.setSelectionRange(caret, caret);
            } catch (_) {
              /* ignore selection errors */
            }
          });
        }
      };

      const insertMention = (targetEmployee) => {
        const name = targetEmployee && targetEmployee.name ? targetEmployee.name : '员工';
        insertToken('@' + name + ' ');
      };

      const insertAllMention = () => {
        insertToken(ALL_MENTION_TOKEN + ' ');
      };

      const applyImages = (nextImages) => {
        if (typeof onImagesChange === 'function') onImagesChange(chat.id, nextImages);
      };

      const handleFiles = async (fileList) => {
        if (sending) return;
        const files = Array.from(fileList || []);
        if (files.length === 0) return;
        const current = Array.isArray(attachedImages) ? attachedImages.slice() : [];
        const next = current.slice();
        let total = next.reduce((sum, item) => sum + (Number(item && item.bytes) || 0), 0);
        let failure = '';
        for (const file of files) {
          if (!file || !IMAGE_MEDIA_TYPES.includes(file.type)) {
            failure = '仅支持 PNG、JPEG、WebP、GIF 图片';
            continue;
          }
          if (file.size > IMAGE_LIMITS.fileBytes) {
            failure = '单张图片不能超过 ' + Math.round(IMAGE_LIMITS.fileBytes / 1024 / 1024) + ' MB';
            continue;
          }
          if (next.length >= IMAGE_LIMITS.count) {
            failure = '单条消息最多 ' + IMAGE_LIMITS.count + ' 张图片';
            break;
          }
          if (total + file.size > IMAGE_LIMITS.totalBytes) {
            failure = '图片总大小不能超过 ' + Math.round(IMAGE_LIMITS.totalBytes / 1024 / 1024) + ' MB';
            break;
          }
          try {
            const dataUrl = await readImageFile(file);
            const comma = dataUrl.indexOf(',');
            if (comma < 0) {
              failure = '读取图片失败';
              continue;
            }
            next.push({
              id: 'img-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
              name: file.name || 'image',
              mediaType: file.type,
              bytes: file.size,
              data: dataUrl.slice(comma + 1),
              previewUrl: dataUrl,
            });
            total += file.size;
          } catch (readError) {
            failure = errorMessage(readError);
          }
        }
        setImageError(failure || null);
        if (next.length !== current.length) applyImages(next);
      };

      const removeImage = (imageId) => {
        const next = attachedImages.filter((image) => image && image.id !== imageId);
        setImageError(null);
        applyImages(next);
      };

      const handleSend = () => {
        if (sending) return;
        const text = typeof draft === 'string' ? draft : '';
        if (!text.trim() && attachedImages.length === 0) return;
        setImageError(null);
        onSend(chat.id, text, attachedImages);
      };

      const handleKeyDown = (event) => {
        if (event.key !== 'Enter' || event.shiftKey) return;
        if (event.nativeEvent && event.nativeEvent.isComposing) return;
        if (event.keyCode === 229) return;
        event.preventDefault();
        handleSend();
      };

      const targetName = chat.kind === 'dm'
        ? ((employee && employee.name) || chat.name || '私信')
        : (chat.name || '群聊');
      const canSend = !sending && (
        (typeof draft === 'string' && draft.trim().length > 0) || attachedImages.length > 0
      );
      const shownError = error || imageError;

      return h('div', { className: 'dsh-org-composerwrap' },
        chat.kind === 'group' || orderedEmployees.length > 0
          ? h('div', { className: 'dsh-org-mentions' },
              h('span', { className: 'dsh-org-mentions-label' }, '提及'),
              chat.kind === 'group'
                ? h('button', {
                    type: 'button',
                    className: 'dsh-org-mentionchip dsh-org-mentionchip-all',
                    title: '提醒群内有权限的全部成员',
                    'aria-label': '提及所有人：提醒群内有权限的全部成员',
                    onMouseDown: (event) => event.preventDefault(),
                    onClick: insertAllMention,
                  },
                    h('span', {
                      className: 'dsh-org-mentionchip-icon',
                      'aria-hidden': 'true',
                    }, '📢'),
                    h('span', null, ALL_MENTION_TOKEN),
                  )
                : null,
              orderedEmployees.map((item) => h('button', {
                key: item.id,
                type: 'button',
                className: 'dsh-org-mentionchip',
                title: '提及 ' + (item.name || '员工'),
                onMouseDown: (event) => event.preventDefault(),
                onClick: () => insertMention(item),
              },
                h('span', {
                  className: 'dsh-org-mentionchip-icon',
                  style: { backgroundColor: hexToRgba(safeColor(item.color), 0.26) },
                  'aria-hidden': 'true',
                }, String(item.avatar || DEFAULT_AVATAR)),
                h('span', null, '@' + (item.name || '员工')),
              )),
            )
          : null,
        shownError ? h('div', { className: 'dsh-org-composer-error', role: 'alert' }, shownError) : null,
        attachedImages.length > 0
          ? h('div', { className: 'dsh-org-attachments', 'aria-label': '待发送图片' },
              attachedImages.map((image) => h('div', { key: image.id, className: 'dsh-org-attachment' },
                h('img', { src: image.previewUrl, alt: image.name || '图片' }),
                h('button', {
                  type: 'button',
                  className: 'dsh-org-attachment-remove',
                  title: '移除图片',
                  'aria-label': '移除图片',
                  onClick: () => removeImage(image.id),
                }, iconClose(9)),
              )),
            )
          : null,
        h('div', { className: 'dsh-org-composer' },
          h('input', {
            ref: imageInputRef,
            type: 'file',
            accept: IMAGE_MEDIA_TYPES.join(','),
            multiple: true,
            className: 'dsh-org-fileinput',
            tabIndex: -1,
            'aria-hidden': 'true',
            onChange: (event) => {
              const files = event.target.files;
              event.target.value = '';
              if (files && files.length > 0) void handleFiles(files);
            },
          }),
          h('button', {
            type: 'button',
            className: 'dsh-org-iconbtn dsh-org-iconbtn-sm dsh-org-attachbtn',
            title: '添加图片',
            'aria-label': '添加图片',
            disabled: sending,
            onMouseDown: (event) => event.preventDefault(),
            onClick: () => {
              if (imageInputRef.current) imageInputRef.current.click();
            },
          }, iconImage(15)),
          h('textarea', {
            ref: textareaRef,
            className: 'dsh-org-composerinput',
            value: typeof draft === 'string' ? draft : '',
            rows: 1,
            maxLength: LIMITS.message,
            placeholder: '发送给 ' + targetName + '…',
            'aria-label': '消息输入框',
            spellCheck: false,
            onChange: (event) => onDraftChange(chat.id, event.target.value),
            onKeyDown: handleKeyDown,
            onPaste: (event) => {
              if (sending) return;
              const files = event.clipboardData && event.clipboardData.files;
              if (files && files.length > 0) {
                event.preventDefault();
                void handleFiles(files);
              }
            },
          }),
          h('button', {
            type: 'button',
            className: 'dsh-org-send',
            title: '发送（Enter）',
            'aria-label': '发送消息',
            disabled: !canSend,
            onClick: handleSend,
          }, sending ? h(Spinner) : iconSend(16)),
        ),
        h('div', { className: 'dsh-org-composer-foot' },
          h('span', { className: 'dsh-org-composer-hint' },
            chat.kind === 'dm'
              ? '私聊仅 ' + targetName + ' 参与 · Enter 发送 · Shift+Enter 换行'
              : 'Enter 发送 · Shift+Enter 换行 · 可粘贴图片',
          ),
          h('span', { className: 'dsh-org-composer-count' },
            (typeof draft === 'string' ? draft.length : 0) + ' / ' + LIMITS.message,
          ),
        ),
      );
    }

    function ChatDetail(props) {
      const {
        chat, employee, employees, employeesById, jobs,
        drafts, sending, composerError,
        onDraftChange, onSend, onOpenEmployee, openingId,
        onEditGroup, onNewGroup,
        sessionId, images, onImagesChange,
      } = props;
      const scrollRef = useRef(null);
      const messages = visibleChatMessages(chat);
      const rawMemberIds = Array.isArray(chat.memberIds) ? chat.memberIds : [];
      const members = chat.kind === 'group'
        ? rawMemberIds.map((id) => employeesById.get(id)).filter(Boolean)
        : [];
      const chatJobs = (Array.isArray(jobs) ? jobs : []).filter((job) => (
        job && job.chatId === chat.id && (job.status === 'queued' || job.status === 'running')
      ));
      const lastMessage = messages.length > 0 ? messages[messages.length - 1] : null;
      const lastKey = lastMessage
        ? String(lastMessage.id || '') + '|' + String(lastMessage.at || '') + '|' + String(lastMessage.text || '').length
        : '';
      const hasMessages = messages.length > 0;

      useEffect(() => {
        const element = scrollRef.current;
        if (!element) return;
        element.scrollTop = element.scrollHeight;
      }, [chat.id, messages.length, lastKey, chatJobs.length]);

      const name = chat.kind === 'dm'
        ? ((employee && employee.name) || chat.name || '私信')
        : (chat.name || '未命名群聊');
      const memberCount = chat.kind === 'dm'
        ? 1
        : (members.length > 0 ? members.length : rawMemberIds.length);
      const dmRole = chat.kind === 'dm' && employee && employee.role ? employee.role : '一对一沟通';
      const draft = typeof drafts[chat.id] === 'string' ? drafts[chat.id] : '';

      const renderMessage = (message, index) => {
        const key = message && message.id ? message.id : ('message-' + index);
        const role = message && message.role ? message.role : 'system';
        const text = message && typeof message.text === 'string' ? message.text : '';
        const at = message ? message.at : undefined;
        if (role === 'user') {
          const attachments = Array.isArray(message && message.attachments)
            ? message.attachments.filter((item) => item && typeof item.attachmentId === 'string' && item.attachmentId)
            : [];
          const showImages = attachments.length > 0 && typeof sessionId === 'string' && sessionId;
          const showText = Boolean(text) && !(showImages && text === IMAGE_FALLBACK_TEXT);
          const imageNodes = showImages
            ? h('div', { className: 'dsh-org-msg-images' }, attachments.map((attachment) => {
                const src = imageAttachmentUrl(sessionId, attachment.attachmentId);
                return h('a', {
                  key: attachment.attachmentId,
                  className: 'dsh-org-msg-image-link',
                  href: src,
                  target: '_blank',
                  rel: 'noreferrer',
                  title: attachment.name || '图片',
                }, h('img', {
                  className: 'dsh-org-msg-image',
                  src,
                  alt: attachment.name || '图片',
                  loading: 'lazy',
                }));
              }))
            : null;
          return h('div', { key, className: 'dsh-org-msg dsh-org-msg-user' },
            h('div', { className: 'dsh-org-msg-body' },
              h('div', { className: 'dsh-org-bubble' },
                imageNodes,
                showText ? h(MentionText, { text }) : null,
              ),
              h('div', { className: 'dsh-org-msg-foot' },
                h('span', { className: 'dsh-org-msg-time', title: formatFullTime(at) }, formatMessageTime(at)),
              ),
            ),
          );
        }
        if (role === 'system') {
          return h('div', {
            key,
            className: 'dsh-org-msg-system',
            title: formatFullTime(at),
          }, h(MentionText, { text }));
        }
        const sender = message && message.senderId ? employeesById.get(message.senderId) : null;
        const senderName = (sender && sender.name) || (message && message.senderName) || 'AI 员工';
        const roleLabel = sender && sender.role && sender.role !== senderName ? sender.role : '';
        const avatar = sender ? sender.avatar : '🤖';
        const color = sender ? sender.color : '#7c6cf2';
        const canOpen = Boolean(sender && sender.id && typeof onOpenEmployee === 'function');
        return h('div', { key, className: 'dsh-org-msg dsh-org-msg-emp' },
          h(Avatar, { avatar, color }),
          h('div', { className: 'dsh-org-msg-body' },
            h('div', { className: 'dsh-org-msg-meta' },
              h('span', { className: 'dsh-org-msg-name' }, senderName),
              roleLabel ? h('span', { className: 'dsh-org-msg-role', title: roleLabel }, roleLabel) : null,
            ),
            h('div', {
              className: 'dsh-org-bubble' + (message && message.kind === 'error' ? ' is-error' : ''),
            }, h(MentionText, { text })),
            h('div', { className: 'dsh-org-msg-foot' },
              h('span', { className: 'dsh-org-msg-time', title: formatFullTime(at) }, formatMessageTime(at)),
              canOpen ? h('button', {
                type: 'button',
                className: 'dsh-org-msg-action',
                disabled: openingId === sender.id,
                title: '在右侧打开该员工的会话',
                onClick: () => onOpenEmployee(sender.id),
              }, openingId === sender.id ? '打开中…' : '打开会话 →') : null,
            ),
          ),
        );
      };

      return h('section', { className: 'dsh-org-chatmain' },
        h('div', { className: 'dsh-org-chathead' },
          h('div', { className: 'dsh-org-chathead-main' },
            h('div', { className: 'dsh-org-chathead-title' },
              h('span', { className: 'dsh-org-chathead-name', title: name }, name),
              chat.kind === 'dm' ? h('span', { className: 'dsh-org-badge' }, '私信') : null,
            ),
            chat.kind === 'group'
              ? h('div', { className: 'dsh-org-chathead-meta' },
                  members.length > 0
                    ? h('span', { className: 'dsh-org-stack', 'aria-hidden': 'true' },
                        members.slice(0, 4).map((member) => h('span', { key: member.id, className: 'dsh-org-stackitem' },
                          h(Avatar, { avatar: member.avatar, color: member.color, size: 'xs' }),
                        )),
                      )
                    : null,
                  h('span', null, memberCount + ' 位成员'),
                )
              : h('div', { className: 'dsh-org-chathead-meta' }, dmRole),
          ),
          h('div', { className: 'dsh-org-chathead-actions' },
            chatJobs.length > 0
              ? h('span', { className: 'dsh-org-working' }, h(Spinner), '团队正在处理…')
              : null,
            chat.kind === 'group'
              ? h('button', {
                  type: 'button',
                  className: 'dsh-org-btn dsh-org-btn-sm dsh-org-btn-ghost',
                  title: '编辑群聊',
                  onClick: () => onEditGroup(chat),
                }, iconEdit(12), '编辑')
              : null,
          ),
        ),
        chatJobs.length > 0
          ? h('div', { className: 'dsh-org-jobs', 'aria-label': '进行中的任务' },
              chatJobs.map((job, index) => {
                const statusText = job.status === 'queued' ? '排队中' : '进行中';
                const titles = (Array.isArray(job.taskTitles) ? job.taskTitles : [])
                  .filter((title) => typeof title === 'string' && title.length > 0);
                const assigned = (Array.isArray(job.assigned) ? job.assigned : [])
                  .map((id) => {
                    const member = employeesById.get(id);
                    return member && member.name ? member.name : null;
                  })
                  .filter(Boolean);
                const titleText = titles.length > 0 ? titles.join(' · ') : '组织任务';
                const assignedText = assigned.length > 0 ? '→ ' + assigned.join('、') : '';
                return h('div', { key: job.id || ('job-' + index), className: 'dsh-org-job', title: titleText + (assignedText ? ' ' + assignedText : '') },
                  h('span', { className: 'dsh-org-job-dot ' + (job.status === 'queued' ? 'is-queued' : 'is-running'), 'aria-hidden': 'true' }),
                  h('span', { className: 'dsh-org-job-status' }, statusText),
                  h('span', { className: 'dsh-org-job-titles' }, titleText),
                  assignedText ? h('span', { className: 'dsh-org-job-assigned' }, assignedText) : null,
                );
              }),
            )
          : null,
        h('div', {
          className: 'dsh-org-msgs',
          ref: scrollRef,
          role: 'log',
          'aria-live': 'polite',
          'aria-label': '消息记录',
        },
          hasMessages
            ? messages.map(renderMessage)
            : h('div', { className: 'dsh-org-msgs-empty' },
                h('div', { className: 'dsh-org-msgs-empty-icon', 'aria-hidden': 'true' }, '💬'),
                h('div', { className: 'dsh-org-msgs-empty-title' }, '还没有消息'),
                h('div', { className: 'dsh-org-msgs-empty-text' },
                  chat.kind === 'dm' ? '向这位员工发送第一条消息吧。' : '在群里发条消息，团队成员会协作响应。',
                ),
              ),
        ),
        h(ChatComposer, {
          chat,
          employee,
          employees,
          draft,
          images,
          onDraftChange,
          onImagesChange,
          onSend,
          sending,
          error: composerError || null,
        }),
      );
    }

    /* ------------------------------------------------------------------ */
    /* team view                                                           */
    /* ------------------------------------------------------------------ */

    function TeamCard(props) {
      const { team, employees, onSave, project, permissionCatalog } = props;
      const teamName = team.name || '';
      const teamDescription = team.description || '';
      const teamRouter = team.routerEmployeeId || '';
      const projectPreset = project && typeof project.defaultPermissionPreset === 'string'
        ? project.defaultPermissionPreset
        : '';
      const [name, setName] = useState(teamName);
      const [description, setDescription] = useState(teamDescription);
      const [routerId, setRouterId] = useState(teamRouter);
      const [preset, setPreset] = useState(projectPreset);
      const [errors, setErrors] = useState({});
      const [formError, setFormError] = useState(null);
      const [saving, setSaving] = useState(false);
      const [dirty, setDirty] = useState(false);
      const serverKey = teamName + '\u0000' + teamDescription + '\u0000' + teamRouter + '\u0000' + projectPreset;
      const syncedRef = useRef(serverKey);

      useEffect(() => {
        if (syncedRef.current === serverKey) return;
        syncedRef.current = serverKey;
        if (dirty) return;
        setName(teamName);
        setDescription(teamDescription);
        setRouterId(teamRouter);
        setPreset(projectPreset);
      }, [serverKey, dirty, teamName, teamDescription, teamRouter, projectPreset]);

      const setField = (field, value) => {
        if (field === 'name') setName(value);
        else if (field === 'description') setDescription(value);
        else if (field === 'router') setRouterId(value);
        else if (field === 'preset') setPreset(value);
        setDirty(true);
        setErrors((previous) => {
          if (!previous[field]) return previous;
          const next = Object.assign({}, previous);
          delete next[field];
          return next;
        });
        setFormError(null);
      };

      const routerValue = employees.some((employee) => employee.id === routerId) ? routerId : '';
      const catalogOptions = permissionCatalog && Array.isArray(permissionCatalog.options)
        ? permissionCatalog.options
        : [];
      const presetChoices = catalogOptions.slice();
      if (!presetChoices.some((option) => option && option.value === preset)) {
        presetChoices.unshift({
          value: preset,
          name: preset ? preset : '未设置（使用 DSH 默认）',
        });
      }

      const submit = async (event) => {
        if (event) event.preventDefault();
        if (saving) return;
        const nextErrors = {};
        const trimmedName = name.trim();
        if (!trimmedName) nextErrors.name = '请填写团队名称';
        else if (trimmedName.length > LIMITS.name) nextErrors.name = '团队名称不能超过 ' + LIMITS.name + ' 个字符';
        if (description.length > LIMITS.teamDescription) {
          nextErrors.description = '团队描述不能超过 ' + LIMITS.teamDescription + ' 个字符';
        }
        if (employees.length > 0 && !routerValue) nextErrors.router = '请选择路由员工';
        setErrors(nextErrors);
        if (Object.keys(nextErrors).length > 0) return;
        setSaving(true);
        setFormError(null);
        try {
          const payload = {
            name: trimmedName,
            description,
            routerEmployeeId: employees.length > 0 ? (routerValue || null) : null,
          };
          if (preset && catalogOptions.some((option) => option && option.value === preset)) {
            payload.defaultPermissionPreset = preset;
          }
          const data = await onSave(payload);
          const savedTeam = data && data.state && data.state.team ? normalizeTeam(data.state.team) : null;
          const savedProject = data && data.project ? normalizeProject(data.project) : null;
          const savedPreset = savedProject ? savedProject.defaultPermissionPreset : preset;
          if (savedTeam) {
            const savedRouter = employees.some((employee) => employee.id === savedTeam.routerEmployeeId)
              ? savedTeam.routerEmployeeId
              : '';
            setName(savedTeam.name);
            setDescription(savedTeam.description);
            setRouterId(savedRouter);
            setPreset(savedPreset);
            syncedRef.current = savedTeam.name + '\u0000' + savedTeam.description + '\u0000'
              + savedRouter + '\u0000' + savedPreset;
          }
          setDirty(false);
        } catch (error) {
          setFormError(errorMessage(error));
        } finally {
          setSaving(false);
        }
      };

      return h('form', {
        className: 'dsh-org-card dsh-org-teamcard',
        onSubmit: submit,
        noValidate: true,
      },
        h('div', { className: 'dsh-org-card-head' },
          h('div', { className: 'dsh-org-card-main' },
            h('div', { className: 'dsh-org-card-title' },
              '团队设置',
              dirty ? h('span', { className: 'dsh-org-dirty' }, '未保存') : null,
            ),
            h('div', { className: 'dsh-org-card-desc' }, '定义团队名称、描述，以及负责任务分发的路由员工。'),
          ),
          h('div', { className: 'dsh-org-card-actions' },
            h('button', {
              type: 'submit',
              className: 'dsh-org-btn dsh-org-btn-sm dsh-org-btn-primary',
              disabled: saving,
            }, saving ? '保存中…' : '保存'),
          ),
        ),
        formError ? h('div', { className: 'dsh-org-error', role: 'alert' }, formError) : null,
        h('div', { className: 'dsh-org-teamhead-info', 'aria-label': '项目绑定信息' },
          h('div', { className: 'dsh-org-teamhead-row' },
            h('span', null, '绑定工作区'),
            h('span', { className: 'dsh-org-teamhead-value' },
              project && project.workspaceTitle ? project.workspaceTitle : '—',
            ),
          ),
          project && project.name
            ? h('div', { className: 'dsh-org-teamhead-row' },
                h('span', null, '组织项目'),
                h('span', { className: 'dsh-org-teamhead-value' }, project.name),
              )
            : null,
          h('div', { className: 'dsh-org-teamhead-row' },
            h('span', null, '工作区路径'),
            h('span', { className: 'dsh-org-teamhead-value dsh-org-binding-path' },
              project && project.workspacePath ? project.workspacePath : '—',
            ),
          ),
        ),
        h('div', { className: 'dsh-org-form-grid' },
          h('div', { className: 'dsh-org-field' + (errors.name ? ' has-error' : '') },
            h('label', { className: 'dsh-org-field-label', htmlFor: 'dsh-org-team-name' }, '团队名称', h('span', { className: 'dsh-org-req' }, ' *')),
            h('input', {
              id: 'dsh-org-team-name',
              className: 'dsh-org-input',
              value: name,
              maxLength: LIMITS.name,
              placeholder: '例如：产品研发团队',
              onChange: (event) => setField('name', event.target.value),
            }),
            errors.name ? h('span', { className: 'dsh-org-fielderr', role: 'alert' }, errors.name) : null,
          ),
          h('div', { className: 'dsh-org-field' + (errors.router ? ' has-error' : '') },
            h('label', { className: 'dsh-org-field-label', htmlFor: 'dsh-org-team-router' }, '路由员工'),
            h('select', {
              id: 'dsh-org-team-router',
              className: 'dsh-org-select',
              value: routerValue,
              disabled: employees.length === 0,
              onChange: (event) => setField('router', event.target.value),
            },
              h('option', { value: '' }, employees.length === 0 ? '暂无员工' : '请选择路由员工'),
              employees.map((employee) => h('option', { key: employee.id, value: employee.id }, employee.name || '未命名员工')),
            ),
            h('span', { className: 'dsh-org-field-hint' },
              employees.length === 0 ? '暂无员工，可先在下方添加员工。' : '新任务将由路由员工决定分派给谁。',
            ),
            errors.router ? h('span', { className: 'dsh-org-fielderr', role: 'alert' }, errors.router) : null,
          ),
          h('div', { className: 'dsh-org-field dsh-org-field-wide' },
            h('label', { className: 'dsh-org-field-label', htmlFor: 'dsh-org-team-preset' }, '项目默认 DSH 执行权限'),
            h('select', {
              id: 'dsh-org-team-preset',
              className: 'dsh-org-select',
              value: preset,
              onChange: (event) => setField('preset', event.target.value),
            },
              presetChoices.map((option) => h('option', { key: option.value, value: option.value },
                option.name || option.value,
              )),
            ),
            h('span', { className: 'dsh-org-field-hint' },
              '用于初始化新员工的 DSH 会话；不会追溯修改已经存在的会话。',
            ),
          ),
          h('div', { className: 'dsh-org-field dsh-org-field-wide' + (errors.description ? ' has-error' : '') },
            h('label', { className: 'dsh-org-field-label', htmlFor: 'dsh-org-team-description' }, '团队描述'),
            h('textarea', {
              id: 'dsh-org-team-description',
              className: 'dsh-org-textarea',
              rows: 2,
              value: description,
              maxLength: LIMITS.teamDescription,
              placeholder: '这个团队负责什么？',
              onChange: (event) => setField('description', event.target.value),
            }),
            errors.description ? h('span', { className: 'dsh-org-fielderr', role: 'alert' }, errors.description) : null,
          ),
        ),
      );
    }

    function EmployeeCard(props) {
      const {
        employee, managerName, onEdit, onOpen, onDelete, openingId,
        permissionCatalog, projectDefaultLabel, agentPresets,
      } = props;
      const [confirming, setConfirming] = useState(false);
      const [deleting, setDeleting] = useState(false);
      const [deleteError, setDeleteError] = useState(null);
      const color = safeColor(employee.color);
      const role = employee.role || '';
      const modelSummary = [employee.provider, employee.model, employee.reasoningEffort]
        .filter((value) => typeof value === 'string' && value.length > 0)
        .join(' · ');
      const hasKey = Boolean(employee.hasApiKey);
      const permissions = normalizeOrgPermissions(employee.orgPermissions);
      const permissionLabel = employee.permissionPreset
        ? 'DSH 权限：' + permissionPresetName(permissionCatalog, employee.permissionPreset, employee.permissionPreset)
        : 'DSH 权限：继承项目默认（' + (projectDefaultLabel || '未设置') + '）';
      const chatLabel = '群聊：' + choiceLabel(
        CHAT_VISIBILITY_CHOICES,
        permissions.chatVisibility,
        '项目内所有群聊可见（含未加入的群）',
      );
      const presetInfo = agentPresetMeta(agentPresets, defaultAgentPresetFor(employee));
      const presetLabel = 'Agent 预设：' + agentPresetText(presetInfo);
      const presetTitle = [
        presetInfo.id,
        presetInfo.description,
        presetInfo.missing ? '当前值不在 DSH 预设名册中' : '',
        presetInfo.broken ? '当前不可用' : '',
      ].filter(Boolean).join(' · ');
      const mcpInfo = mcpSummary(employee.mcpServers);

      const handleDelete = async () => {
        if (deleting) return;
        setDeleting(true);
        setDeleteError(null);
        try {
          const removed = await onDelete(employee);
          if (!removed) setDeleting(false);
        } catch (error) {
          setDeleteError(errorMessage(error));
          setDeleting(false);
          setConfirming(false);
        }
      };

      return h('div', { className: 'dsh-org-emp' },
        h('div', { className: 'dsh-org-emp-main' },
          h(Avatar, { avatar: employee.avatar, color }),
          h('div', { className: 'dsh-org-emp-info' },
            h('div', { className: 'dsh-org-emp-top' },
              h('span', { className: 'dsh-org-emp-name' }, employee.name || '未命名员工'),
              role ? h('span', { className: 'dsh-org-emp-role' }, role) : null,
              h('span', {
                className: 'dsh-org-keybadge ' + (hasKey ? 'is-ok' : 'is-missing'),
                title: hasKey ? 'API Key 已保存（不会显示明文）' : '未配置 API Key',
              }, hasKey ? 'API Key 已配置' : 'API Key 未配置'),
            ),
            h('div', { className: 'dsh-org-emp-line', title: modelSummary || '未设置模型' }, modelSummary || '未设置模型'),
            h('div', { className: 'dsh-org-emp-meta' },
              h('span', null, '汇报：' + (managerName || '—')),
              h('span', { className: 'dsh-org-emp-preset', title: presetTitle || presetLabel }, presetLabel),
            ),
            h('div', { className: 'dsh-org-emp-perms' },
              h('span', { className: 'dsh-org-permchip is-accent', title: permissionLabel }, permissionLabel),
              h('span', { className: 'dsh-org-permchip', title: chatLabel }, chatLabel),
              h('span', { className: 'dsh-org-permchip', title: mcpInfo.title }, mcpInfo.label),
            ),
          ),
        ),
        employee.duties
          ? h('div', { className: 'dsh-org-emp-duties', title: employee.duties }, employee.duties)
          : null,
        deleteError ? h('div', { className: 'dsh-org-error', role: 'alert' }, deleteError) : null,
        h('div', { className: 'dsh-org-emp-actions' },
          h('button', {
            type: 'button',
            className: 'dsh-org-btn dsh-org-btn-sm dsh-org-btn-ghost',
            onClick: () => onEdit(employee),
          }, '编辑'),
          h('button', {
            type: 'button',
            className: 'dsh-org-btn dsh-org-btn-sm dsh-org-btn-ghost',
            disabled: openingId === employee.id || typeof onOpen !== 'function',
            title: '打开该员工的会话',
            onClick: () => onOpen(employee),
          }, openingId === employee.id ? '打开中…' : '打开会话'),
          confirming
            ? h(React.Fragment, null,
                h('span', { className: 'dsh-org-confirm-text' }, '确认删除？'),
                h('button', {
                  type: 'button',
                  className: 'dsh-org-btn dsh-org-btn-sm dsh-org-btn-danger',
                  disabled: deleting,
                  onClick: handleDelete,
                }, deleting ? '删除中…' : '确认删除'),
                h('button', {
                  type: 'button',
                  className: 'dsh-org-btn dsh-org-btn-sm dsh-org-btn-ghost',
                  disabled: deleting,
                  onClick: () => {
                    setConfirming(false);
                    setDeleteError(null);
                  },
                }, '取消'),
              )
            : h('button', {
                type: 'button',
                className: 'dsh-org-btn dsh-org-btn-sm dsh-org-btn-danger-ghost',
                onClick: () => {
                  setConfirming(true);
                  setDeleteError(null);
                },
              }, '删除'),
        ),
      );
    }

    function TeamView(props) {
      const {
        team, employees, onSaveTeam, onAddEmployee, onEditEmployee,
        onDeleteEmployee, onOpenEmployee, openingId, project, permissionCatalog, agentPresets,
      } = props;
      const { roots, orphaned } = useMemo(() => buildOrgTree(employees), [employees]);
      const employeesById = useMemo(() => {
        const map = new Map();
        employees.forEach((employee) => {
          if (employee && employee.id) map.set(employee.id, employee);
        });
        return map;
      }, [employees]);
      const projectDefaultLabel = permissionPresetName(
        permissionCatalog,
        project && project.defaultPermissionPreset ? project.defaultPermissionPreset : '',
        '未设置',
      );

      const renderNode = (node) => h('div', { key: node.employee.id, className: 'dsh-org-tree-branch' },
        h(EmployeeCard, {
          employee: node.employee,
          managerName: node.employee.reportsTo
            ? (employeesById.has(node.employee.reportsTo)
                ? (employeesById.get(node.employee.reportsTo).name || '未命名员工')
                : '上级不存在')
            : '',
          openingId,
          permissionCatalog,
          projectDefaultLabel,
          agentPresets,
          onEdit: onEditEmployee,
          onOpen: onOpenEmployee,
          onDelete: onDeleteEmployee,
        }),
        node.children.length > 0
          ? h('div', { className: 'dsh-org-tree-children' }, node.children.map(renderNode))
          : null,
      );

      const orphanCount = countTreeNodes(orphaned);

      return h('div', { className: 'dsh-org-team' },
        h(TeamCard, { team, employees, onSave: onSaveTeam, project, permissionCatalog }),
        h('div', { className: 'dsh-org-team-head' },
          h('div', null,
            h('div', { className: 'dsh-org-section-title' }, '组织架构'),
            h('div', { className: 'dsh-org-section-sub' },
              employees.length + ' 名员工' + (orphanCount > 0 ? ' · ' + orphanCount + ' 个未归属' : ''),
            ),
          ),
          h('button', {
            type: 'button',
            className: 'dsh-org-btn dsh-org-btn-sm dsh-org-btn-primary',
            onClick: onAddEmployee,
          }, iconPlus(13), '添加员工'),
        ),
        employees.length === 0
          ? h('div', { className: 'dsh-org-state dsh-org-state-inline' },
              h('div', { className: 'dsh-org-state-icon', 'aria-hidden': 'true' }, '🧭'),
              h('div', { className: 'dsh-org-state-title' }, '还没有员工'),
              h('div', { className: 'dsh-org-state-text' }, '添加第一位 AI 员工，开始搭建你的组织。'),
              h('button', {
                type: 'button',
                className: 'dsh-org-btn dsh-org-btn-sm dsh-org-btn-primary',
                onClick: onAddEmployee,
              }, '添加员工'),
            )
          : h(React.Fragment, null,
              roots.length > 0
                ? h('div', { className: 'dsh-org-tree' }, roots.map(renderNode))
                : null,
              orphaned.length > 0
                ? h('div', { className: 'dsh-org-tree-group' },
                    h('div', { className: 'dsh-org-tree-group-label' }, '未归属'),
                    h('div', { className: 'dsh-org-tree' }, orphaned.map(renderNode)),
                  )
                : null,
            ),
      );
    }

    /* ------------------------------------------------------------------ */
    /* employee modal                                                      */
    /* ------------------------------------------------------------------ */

    function EmployeeModal(props) {
      const {
        employee, employees, team, onClose, onSave, project, permissionCatalog, agentPresets,
      } = props;
      const isEdit = Boolean(employee && employee.id);
      const [prefix] = useState(() => 'dsh-org-emp-' + (++formSequence));
      const [form, setForm] = useState(() => employeeToForm(employee, employees, team));
      const [apiKeyValue, setApiKeyValue] = useState('');
      const [clearKey, setClearKey] = useState(false);
      const [errors, setErrors] = useState({});
      const [formError, setFormError] = useState(null);
      const [saving, setSaving] = useState(false);
      const hasApiKey = Boolean(isEdit && employee && employee.hasApiKey);
      const allowedParents = useMemo(() => {
        if (!isEdit) return employees;
        const excluded = collectDescendantIds(employees, employee.id);
        excluded.add(employee.id);
        return employees.filter((item) => !excluded.has(item.id));
      }, [employees, employee, isEdit]);
      const agentPresetRoster = Array.isArray(agentPresets) ? agentPresets : [];
      const initialAgentPreset = defaultAgentPresetFor(employee);
      const catalogOptions = permissionCatalog && Array.isArray(permissionCatalog.options)
        ? permissionCatalog.options
        : [];
      const projectDefaultPreset = project && typeof project.defaultPermissionPreset === 'string'
        ? project.defaultPermissionPreset
        : '';
      const projectDefaultLabel = permissionPresetName(permissionCatalog, projectDefaultPreset, '未设置');
      const initialPreset = employee && typeof employee.permissionPreset === 'string'
        ? employee.permissionPreset
        : '';
      const presetChoices = catalogOptions.slice();
      if (form.permissionPreset && !presetChoices.some((option) => option.value === form.permissionPreset)) {
        presetChoices.push({ value: form.permissionPreset, name: form.permissionPreset });
      }
      const currentAgentPresetValue = typeof form.agentPreset === 'string' ? form.agentPreset : '';
      const agentPresetChoices = buildAgentPresetChoices(agentPresetRoster, currentAgentPresetValue);
      const selectedAgentPreset = agentPresetChoices.find((choice) => choice.id === currentAgentPresetValue) || null;
      const agentPresetChanged = currentAgentPresetValue !== initialAgentPreset;
      const mcpEntries = Array.isArray(form.mcpServers) ? form.mcpServers : [];
      const mcpBuild = buildMcpServers(mcpEntries);
      const storedMcpServers = employee && employee.mcpServers;
      const initialMcpServers = Array.isArray(storedMcpServers) ? storedMcpServers : [];
      const mcpChanged = Boolean(
        isEdit && employee && employee.sessionId
        && mcpBuild.errors.length === 0
        && stableJson(mcpBuild.servers) !== stableJson(initialMcpServers),
      );
      const mcpAtLimit = mcpEntries.length >= MCP_LIMITS.servers;
      const mcpErrorList = Array.isArray(errors.mcpServers) ? errors.mcpServers : [];

      const updateField = (field, value) => {
        setForm((previous) => {
          const next = Object.assign({}, previous);
          next[field] = value;
          return next;
        });
        setErrors((previous) => {
          if (!previous[field]) return previous;
          const next = Object.assign({}, previous);
          delete next[field];
          return next;
        });
        setFormError(null);
      };

      const updateOrgPermission = (field, value) => {
        setForm((previous) => {
          const next = Object.assign({}, previous);
          next.orgPermissions = Object.assign({}, previous.orgPermissions, { [field]: value });
          return next;
        });
        setErrors((previous) => {
          if (!previous[field] && !previous.orgPermissions) return previous;
          const next = Object.assign({}, previous);
          delete next[field];
          delete next.orgPermissions;
          return next;
        });
        setFormError(null);
      };

      const clearMcpErrors = () => {
        setErrors((previous) => {
          if (!previous.mcpServers) return previous;
          const next = Object.assign({}, previous);
          delete next.mcpServers;
          return next;
        });
        setFormError(null);
      };

      const updateMcpEntry = (index, key, value) => {
        setForm((previous) => {
          const list = Array.isArray(previous.mcpServers) ? previous.mcpServers.slice() : [];
          if (!list[index]) return previous;
          list[index] = Object.assign({}, list[index], { [key]: value });
          return Object.assign({}, previous, { mcpServers: list });
        });
        clearMcpErrors();
      };

      const addMcpEntry = () => {
        setForm((previous) => {
          const list = Array.isArray(previous.mcpServers) ? previous.mcpServers : [];
          if (list.length >= MCP_LIMITS.servers) return previous;
          return Object.assign({}, previous, { mcpServers: list.concat(newMcpFormEntry()) });
        });
        clearMcpErrors();
      };

      const removeMcpEntry = (index) => {
        setForm((previous) => {
          const list = Array.isArray(previous.mcpServers) ? previous.mcpServers : [];
          if (!list[index]) return previous;
          return Object.assign({}, previous, {
            mcpServers: list.filter((_, itemIndex) => itemIndex !== index),
          });
        });
        clearMcpErrors();
      };

      const changeApiKey = (value) => {
        setApiKeyValue(value);
        if (value !== '') setClearKey(false);
        setErrors((previous) => {
          if (!previous.apiKey) return previous;
          const next = Object.assign({}, previous);
          delete next.apiKey;
          return next;
        });
        setFormError(null);
      };

      const toggleClearKey = () => {
        setApiKeyValue('');
        setClearKey((previous) => !previous);
        setErrors((previous) => {
          if (!previous.apiKey) return previous;
          const next = Object.assign({}, previous);
          delete next.apiKey;
          return next;
        });
        setFormError(null);
      };

      const field = (options) => {
        const id = prefix + '-' + options.key;
        return h('div', {
          className: 'dsh-org-field' + (options.wide ? ' dsh-org-field-wide' : '') + (options.error ? ' has-error' : ''),
        },
          h('label', { className: 'dsh-org-field-label', htmlFor: id },
            options.label,
            options.required ? h('span', { className: 'dsh-org-req' }, ' *') : null,
          ),
          options.children(id),
          options.hint ? h('span', { className: 'dsh-org-field-hint' }, options.hint) : null,
          options.error ? h('span', { className: 'dsh-org-fielderr', role: 'alert' }, options.error) : null,
        );
      };

      const submit = async (event) => {
        if (event) event.preventDefault();
        if (saving) return;
        const nextErrors = {};
        const name = form.name.trim();
        if (!name) nextErrors.name = '请填写员工姓名';
        else if (name.length > LIMITS.name) nextErrors.name = '姓名不能超过 ' + LIMITS.name + ' 个字符';
        const role = form.role.trim();
        if (role.length > LIMITS.role) nextErrors.role = '角色不能超过 ' + LIMITS.role + ' 个字符';
        const avatar = form.avatar.trim();
        if (!avatar) nextErrors.avatar = '请填写一个头像 Emoji';
        else if (avatar.length > LIMITS.avatar) nextErrors.avatar = '头像不能超过 ' + LIMITS.avatar + ' 个字符';
        const color = form.color;
        if (!/^#[0-9a-fA-F]{6}$/.test(color)) nextErrors.color = '请选择有效的颜色';
        const duties = form.duties.trim();
        if (duties.length > LIMITS.text) nextErrors.duties = '职责不能超过 ' + LIMITS.text + ' 个字符';
        const scope = form.scope.trim();
        if (scope.length > LIMITS.text) nextErrors.scope = '范围不能超过 ' + LIMITS.text + ' 个字符';
        const provider = form.provider.trim();
        if (!provider) nextErrors.provider = '请填写 Provider';
        else if (provider.length > LIMITS.provider) nextErrors.provider = 'Provider 不能超过 ' + LIMITS.provider + ' 个字符';
        const model = form.model.trim();
        if (!model) nextErrors.model = '请填写模型名称';
        else if (model.length > LIMITS.model) nextErrors.model = '模型名称不能超过 ' + LIMITS.model + ' 个字符';
        const reasoningEffort = form.reasoningEffort;
        if (REASONING_EFFORTS.indexOf(reasoningEffort) < 0) nextErrors.reasoningEffort = '请选择推理强度';
        const baseUrl = form.baseUrl.trim();
        if (baseUrl.length > LIMITS.baseUrl) nextErrors.baseUrl = 'Base URL 不能超过 ' + LIMITS.baseUrl + ' 个字符';
        else if (baseUrl && !/^https?:\/\//i.test(baseUrl)) nextErrors.baseUrl = 'Base URL 必须以 http:// 或 https:// 开头';
        const agentPreset = typeof form.agentPreset === 'string' ? form.agentPreset.trim() : '';
        if (!agentPreset) {
          nextErrors.agentPreset = '请选择 Agent 预设';
        } else if (agentPresetRoster.length > 0) {
          const presetEntry = agentPresetRoster.find((item) => item.id === agentPreset);
          if (!presetEntry) nextErrors.agentPreset = '请选择 DSH 预设名册中可用的 Agent 预设';
          else if (presetEntry.broken) nextErrors.agentPreset = '该 Agent 预设当前不可用，请选择其他预设';
        }
        const keyValue = apiKeyValue.trim();
        if (keyValue.length > LIMITS.apiKey) nextErrors.apiKey = 'API Key 过长';
        const allowedIds = new Set(allowedParents.map((item) => item.id));
        const reportsTo = form.reportsTo && allowedIds.has(form.reportsTo) ? form.reportsTo : null;
        const permissionPreset = typeof form.permissionPreset === 'string' ? form.permissionPreset.trim() : '';
        const knownPresetIds = new Set(catalogOptions.map((option) => option.value));
        if (permissionPreset && permissionPreset !== initialPreset && !knownPresetIds.has(permissionPreset)) {
          nextErrors.permissionPreset = '请选择有效的 DSH 执行权限';
        }
        const permissions = normalizeOrgPermissions(form.orgPermissions);
        const chatVisibility = permissions.chatVisibility;
        if (mcpBuild.errors.length > 0) nextErrors.mcpServers = mcpBuild.errors;
        setErrors(nextErrors);
        if (Object.keys(nextErrors).length > 0) return;

        const payload = {
          name,
          role,
          avatar,
          color,
          duties,
          scope,
          reportsTo,
          provider,
          model,
          reasoningEffort,
          baseUrl,
          agentPreset,
          permissionPreset,
          orgPermissions: { chatVisibility },
          mcpServers: mcpBuild.servers,
        };
        if (isEdit) {
          payload.id = employee.id;
          if (keyValue !== '') payload.apiKey = keyValue;
          else if (clearKey) payload.apiKey = '';
        } else {
          payload.apiKey = keyValue;
        }

        setSaving(true);
        setFormError(null);
        try {
          await onSave(payload);
          onClose();
        } catch (error) {
          setFormError(errorMessage(error));
        } finally {
          setSaving(false);
        }
      };

      const parentValue = form.reportsTo && allowedParents.some((item) => item.id === form.reportsTo)
        ? form.reportsTo
        : '';
      const orgPermissions = normalizeOrgPermissions(form.orgPermissions);
      const agentPresetHint = agentPresetRoster.length === 0
        ? '预设决定该员工的工具、技能与能力定义；当前未读取到 DSH 预设名册，已提供回退选项。'
        : '预设决定该员工的工具、技能与能力定义；名册来自 DSH Agent 预设。';
      const agentPresetField = field({
        key: 'agentPreset',
        label: 'Agent 预设',
        required: true,
        wide: true,
        error: errors.agentPreset,
        hint: agentPresetHint,
        children: (id) => h(React.Fragment, null,
          h('select', {
            id,
            className: 'dsh-org-select',
            value: currentAgentPresetValue,
            onChange: (event) => updateField('agentPreset', event.target.value),
          },
            h('option', { value: '', disabled: true }, '请选择 Agent 预设'),
            agentPresetChoices.map((choice) => h('option', {
              key: choice.id,
              value: choice.id,
              disabled: Boolean(choice.broken) && choice.id !== currentAgentPresetValue,
              title: choice.description || undefined,
            }, agentPresetOptionText(choice))),
          ),
          selectedAgentPreset
            ? h('div', {
                className: 'dsh-org-preset-detail'
                  + (selectedAgentPreset.broken || selectedAgentPreset.missing ? ' is-warn' : ''),
              },
                h('div', { className: 'dsh-org-preset-detail-head' },
                  h('span', null, selectedAgentPreset.name || selectedAgentPreset.id),
                  selectedAgentPreset.name && selectedAgentPreset.name !== selectedAgentPreset.id
                    ? h('span', { className: 'dsh-org-preset-detail-id' }, selectedAgentPreset.id)
                    : null,
                ),
                selectedAgentPreset.description
                  ? h('span', null, selectedAgentPreset.description)
                  : null,
                selectedAgentPreset.missing
                  ? h('span', { className: 'dsh-org-preset-detail-warn' },
                      '当前值不在 DSH 预设名册中，请重新选择可用的 Agent 预设后再保存。',
                    )
                  : null,
                selectedAgentPreset.broken
                  ? h('span', { className: 'dsh-org-preset-detail-warn' },
                      '该预设当前不可用'
                      + (typeof selectedAgentPreset.broken === 'string' ? '：' + selectedAgentPreset.broken : '')
                      + '，请选择其他预设。',
                    )
                  : null,
                agentPresetChanged && isEdit && employee && employee.sessionId
                  ? h('span', { className: 'dsh-org-preset-detail-warn' },
                      '保存后将开启新的员工会话；旧 DSH 会话仍保留，系统聊天记录不受影响。',
                    )
                  : null,
              )
            : null,
        ),
      });
      const keyPlaceholder = clearKey
        ? '已标记清除，保存后生效'
        : (isEdit
            ? (hasApiKey ? '已保存，留空表示保持不变' : '未配置（留空使用默认路由）')
            : '可留空');
      const keyHint = isEdit
        ? '已保存的 Key 不会回显。留空表示保持不变；输入新值将覆盖；清除后保存可移除。'
        : '填写后将使用该 Key 调用模型；留空则沿用默认路由。自定义 Key 会切换到 OpenAI 兼容 Provider。';
      const renderMcpEntry = (entry, index) => {
        const mcpField = (options) => field(Object.assign({}, options, {
          key: 'mcp-' + index + '-' + options.key,
        }));
        const transport = entry.transport === 'streamable-http' ? 'streamable-http' : 'stdio';
        const fields = [
          mcpField({
            key: 'serverName',
            label: '名称 serverName',
            required: true,
            hint: '只能使用字母、数字、下划线和连字符（1–' + MCP_LIMITS.serverName + ' 个字符）；同一员工内唯一，不同员工可同名。工具名前缀：' + mcpToolPrefix(entry.serverName),
            children: (id) => h('input', {
              id,
              className: 'dsh-org-input',
              value: entry.serverName,
              maxLength: MCP_LIMITS.serverName,
              placeholder: '例如：filesystem',
              spellCheck: false,
              onChange: (event) => updateMcpEntry(index, 'serverName', event.target.value),
            }),
          }),
          mcpField({
            key: 'transport',
            label: '传输方式',
            children: (id) => h('select', {
              id,
              className: 'dsh-org-select',
              value: transport,
              onChange: (event) => updateMcpEntry(index, 'transport', event.target.value),
            }, MCP_TRANSPORTS.map((option) => h('option', { key: option.value, value: option.value }, option.label))),
          }),
        ];
        if (transport === 'stdio') {
          fields.push(
            mcpField({
              key: 'command',
              label: '启动命令 command',
              required: true,
              hint: '在本机启动 MCP 服务的命令，例如 npx 或可执行文件路径。',
              children: (id) => h('input', {
                id,
                className: 'dsh-org-input',
                value: entry.command,
                maxLength: MCP_LIMITS.command,
                placeholder: '例如：npx',
                spellCheck: false,
                onChange: (event) => updateMcpEntry(index, 'command', event.target.value),
              }),
            }),
            mcpField({
              key: 'cwd',
              label: '工作目录 cwd',
              hint: '可选；留空使用默认工作目录。',
              children: (id) => h('input', {
                id,
                className: 'dsh-org-input',
                value: entry.cwd,
                maxLength: MCP_LIMITS.cwd,
                placeholder: '/path/to/workspace',
                spellCheck: false,
                onChange: (event) => updateMcpEntry(index, 'cwd', event.target.value),
              }),
            }),
            mcpField({
              key: 'argsText',
              label: '参数 args',
              wide: true,
              hint: '每行一个参数；自动去除首尾空白并忽略空行。',
              children: (id) => h('textarea', {
                id,
                className: 'dsh-org-textarea dsh-org-mcp-code',
                rows: 2,
                value: entry.argsText,
                spellCheck: false,
                placeholder: '-y\n@modelcontextprotocol/server-filesystem\n/path/to/dir',
                onChange: (event) => updateMcpEntry(index, 'argsText', event.target.value),
              }),
            }),
            mcpField({
              key: 'envText',
              label: '环境变量 env',
              wide: true,
              hint: '每行一个 KEY=VALUE；按首个 = 拆分，key 去除首尾空白，value 原样保留；忽略空行。',
              children: (id) => h('textarea', {
                id,
                className: 'dsh-org-textarea dsh-org-mcp-code',
                rows: 2,
                value: entry.envText,
                spellCheck: false,
                placeholder: 'API_TOKEN=${credential:MCP_TOKEN}\nLOG_LEVEL=info',
                onChange: (event) => updateMcpEntry(index, 'envText', event.target.value),
              }),
            }),
          );
        } else {
          fields.push(
            mcpField({
              key: 'url',
              label: 'URL',
              required: true,
              wide: true,
              hint: '必须为 http:// 或 https:// 地址。',
              children: (id) => h('input', {
                id,
                className: 'dsh-org-input',
                value: entry.url,
                maxLength: MCP_LIMITS.url,
                placeholder: 'https://example.com/mcp',
                spellCheck: false,
                onChange: (event) => updateMcpEntry(index, 'url', event.target.value),
              }),
            }),
            mcpField({
              key: 'headersText',
              label: '请求头 headers',
              wide: true,
              hint: '每行一个 Name: Value；按首个冒号拆分，名称和值均去除首尾空白；忽略空行。',
              children: (id) => h('textarea', {
                id,
                className: 'dsh-org-textarea dsh-org-mcp-code',
                rows: 2,
                value: entry.headersText,
                spellCheck: false,
                placeholder: 'Authorization: Bearer ${credential:MCP_TOKEN}\nX-Project: demo',
                onChange: (event) => updateMcpEntry(index, 'headersText', event.target.value),
              }),
            }),
          );
        }
        fields.push(
          mcpField({
            key: 'advancedText',
            label: '高级配置（JSON，可选）',
            wide: true,
            hint: '填写除 serverName、transport、command、args、env、cwd、url、headers 之外的 DSH mcp-client 字段（如 toolLoading、startupTimeoutMs、failOnStartupError、toolCallTimeoutMs、reconnect、expandTemplates 等；具体以服务端 DSH 校验为准）。',
            children: (id) => h('textarea', {
              id,
              className: 'dsh-org-textarea dsh-org-mcp-code',
              rows: 3,
              value: entry.advancedText,
              spellCheck: false,
              placeholder: '{\n  "toolLoading": "on-demand",\n  "expandTemplates": true\n}',
              onChange: (event) => updateMcpEntry(index, 'advancedText', event.target.value),
            }),
          }),
        );
        return h('div', { key: 'mcp-' + index, className: 'dsh-org-card dsh-org-mcp-card' },
          h('div', { className: 'dsh-org-card-head dsh-org-mcp-card-head' },
            h('div', { className: 'dsh-org-mcp-card-title' },
              h('span', null, 'MCP 服务器 ' + (index + 1)),
              entry.serverName && entry.serverName.trim()
                ? h('span', { className: 'dsh-org-mcp-tool-preview' }, mcpToolPrefix(entry.serverName))
                : null,
            ),
            h('button', {
              type: 'button',
              className: 'dsh-org-btn dsh-org-btn-sm dsh-org-btn-danger-ghost',
              disabled: saving,
              title: '删除该 MCP 服务器',
              'aria-label': '删除 MCP 服务器 ' + (index + 1),
              onClick: () => removeMcpEntry(index),
            }, '删除'),
          ),
          h('div', { className: 'dsh-org-mcp-fields' }, ...fields),
        );
      };

      return h(Modal, {
        title: isEdit ? '编辑员工' : '添加员工',
        wide: true,
        onClose,
        closeDisabled: saving,
        onSubmit: submit,
        footer: h('div', { className: 'dsh-org-modal-foot' },
          h('span', { className: 'dsh-org-foothint' }, '带 * 为必填项'),
          h('div', { className: 'dsh-org-modal-actions' },
            h('button', {
              type: 'button',
              className: 'dsh-org-btn dsh-org-btn-ghost',
              disabled: saving,
              onClick: () => {
                if (!saving) onClose();
              },
            }, '取消'),
            h('button', {
              type: 'submit',
              className: 'dsh-org-btn dsh-org-btn-primary',
              disabled: saving,
            }, saving ? '保存中…' : '保存'),
          ),
        ),
      },
        formError ? h('div', { className: 'dsh-org-modal-err', role: 'alert' }, formError) : null,
        h('div', { className: 'dsh-org-form' },
          h('div', { className: 'dsh-org-form-section' }, '基本信息'),
          h('div', { className: 'dsh-org-form-grid' },
            field({
              key: 'name', label: '姓名', required: true, error: errors.name,
              children: (id) => h('input', {
                id,
                className: 'dsh-org-input',
                value: form.name,
                maxLength: LIMITS.name,
                autoFocus: true,
                placeholder: '例如：产品经理',
                onChange: (event) => updateField('name', event.target.value),
              }),
            }),
            field({
              key: 'role', label: '角色', error: errors.role,
              children: (id) => h('input', {
                id,
                className: 'dsh-org-input',
                value: form.role,
                maxLength: LIMITS.role,
                placeholder: '例如：需求分析与产品设计',
                onChange: (event) => updateField('role', event.target.value),
              }),
            }),
            field({
              key: 'avatar', label: '头像 Emoji', required: true, error: errors.avatar,
              children: (id) => h('input', {
                id,
                className: 'dsh-org-input',
                value: form.avatar,
                maxLength: LIMITS.avatar,
                placeholder: '🧭',
                onChange: (event) => updateField('avatar', event.target.value),
              }),
            }),
            field({
              key: 'color', label: '颜色', required: true, error: errors.color,
              children: (id) => h('div', { className: 'dsh-org-colorrow' },
                h('input', {
                  id,
                  type: 'color',
                  className: 'dsh-org-color',
                  value: safeColor(form.color),
                  onChange: (event) => updateField('color', event.target.value),
                }),
                h('div', { className: 'dsh-org-swatches' },
                  EMPLOYEE_COLORS.map((preset) => h('button', {
                    key: preset,
                    type: 'button',
                    className: 'dsh-org-swatchbtn' + (form.color.toLowerCase() === preset.toLowerCase() ? ' is-active' : ''),
                    style: { backgroundColor: preset },
                    title: preset,
                    'aria-label': '使用颜色 ' + preset,
                    onClick: () => updateField('color', preset),
                  })),
                ),
              ),
            }),
            field({
              key: 'reportsTo', label: '汇报对象',
              hint: isEdit ? '不能选择自己或自己的下属，避免循环汇报。' : '决定员工在组织架构中的层级。',
              children: (id) => h('select', {
                id,
                className: 'dsh-org-select',
                value: parentValue,
                onChange: (event) => updateField('reportsTo', event.target.value),
              },
                h('option', { value: '' }, '无（根节点）'),
                allowedParents.map((item) => h('option', { key: item.id, value: item.id }, item.name || '未命名员工')),
              ),
            }),
            field({
              key: 'duties', label: '职责', wide: true, error: errors.duties,
              children: (id) => h('textarea', {
                id,
                className: 'dsh-org-textarea',
                rows: 2,
                value: form.duties,
                maxLength: LIMITS.text,
                placeholder: '这位员工负责哪些工作？',
                onChange: (event) => updateField('duties', event.target.value),
              }),
            }),
            field({
              key: 'scope', label: '范围', wide: true, error: errors.scope,
              hint: '说明不负责、不越界的事项，帮助路由员工分派任务。',
              children: (id) => h('textarea', {
                id,
                className: 'dsh-org-textarea',
                rows: 2,
                value: form.scope,
                maxLength: LIMITS.text,
                placeholder: '例如：不负责视觉设计与后端实现。',
                onChange: (event) => updateField('scope', event.target.value),
              }),
            }),
          ),
          h('div', { className: 'dsh-org-form-section' }, 'Agent 预设（工具与能力定义）'),
          h('div', { className: 'dsh-org-form-grid' },
            agentPresetField,
            h('p', { className: 'dsh-org-perm-note dsh-org-field-wide', role: 'note' },
              'standard 提供完整 DSH 工具集（含原生子代理、文件/终端、技能、Web、上下文压缩等）。'
              + '预设由 DSH 统一管理：可在 DSH 的 Creator 模式中创建或自定义预设，然后回到这里选择。'
              + '已有会话的员工更换预设时，系统会自动开启新的员工会话（旧 DSH 会话仍保留，系统聊天记录不受影响）；员工正在执行任务时需等待任务结束后再切换。',
            ),
          ),
          h('div', { className: 'dsh-org-form-section' }, 'MCP 工具连接'),
          h('div', { className: 'dsh-org-mcp-section' },
            h('p', { className: 'dsh-org-perm-note', role: 'note' },
              '默认不连接任何 MCP 服务器。每项配置一个 MCP 服务器，最多 ' + MCP_LIMITS.servers + ' 个；MCP 工具、instructions 与 resources 按 Agent 作用域挂载，仅该员工本人可用（原生子代理不继承），工具名形如 mcp__<名称>__<工具>。'
              + 'env / headers 会以明文保存并回显给已授权的组织用户；如包含密钥，建议使用 DSH credential 模板 ${credential:REF} 并设置高级配置 "expandTemplates": true，或仅保存非敏感配置。',
            ),
            mcpErrorList.length > 0
              ? h('div', { className: 'dsh-org-mcp-errors', role: 'alert' },
                  h('div', { className: 'dsh-org-mcp-errors-title' }, '请修正以下 MCP 配置：'),
                  h('ul', { className: 'dsh-org-mcp-errors-list' },
                    mcpErrorList.map((message, index) => h('li', { key: 'mcp-error-' + index }, message)),
                  ),
                )
              : null,
            mcpChanged
              ? h('div', { className: 'dsh-org-mcp-reload', role: 'note' },
                  '保存后会重新加载该员工的 MCP 连接（保留 DSH 会话上下文；员工忙碌时需等待任务结束）'
                  + (agentPresetChanged
                    ? '。同时切换 Agent 预设时，将改为开启新的员工会话（旧 DSH 会话仍保留）。'
                    : '。'),
                )
              : null,
            mcpEntries.length === 0
              ? h('div', { className: 'dsh-org-mcp-empty' }, '尚未配置 MCP 服务器；默认不连接任何 MCP 工具。')
              : h('div', { className: 'dsh-org-mcp-list' }, mcpEntries.map(renderMcpEntry)),
            h('div', { className: 'dsh-org-mcp-actions' },
              h('button', {
                type: 'button',
                className: 'dsh-org-btn dsh-org-btn-sm',
                disabled: saving || mcpAtLimit,
                title: mcpAtLimit ? '最多配置 ' + MCP_LIMITS.servers + ' 个 MCP 服务器' : '添加 MCP 服务器',
                onClick: addMcpEntry,
              }, iconPlus(13), '添加 MCP 服务器'),
              h('span', { className: 'dsh-org-field-hint' },
                '已配置 ' + mcpEntries.length + ' / ' + MCP_LIMITS.servers + ' 个'
                + (mcpAtLimit ? '（已达上限）' : ''),
              ),
            ),
          ),
          h('div', { className: 'dsh-org-form-section' }, '组织权限'),
          h('div', { className: 'dsh-org-form-grid' },
            field({
              key: 'permissionPreset',
              label: '初始 DSH 执行权限（新会话）',
              wide: true,
              error: errors.permissionPreset,
              hint: '用于初始化该员工的新会话；留空继承项目默认；不会覆盖已经手动调整过的现有会话。',
              children: (id) => h('select', {
                id,
                className: 'dsh-org-select',
                value: form.permissionPreset,
                onChange: (event) => updateField('permissionPreset', event.target.value),
              },
                h('option', { value: '' }, '继承项目默认（' + projectDefaultLabel + '）'),
                presetChoices.map((option) => h('option', {
                  key: option.value,
                  value: option.value,
                }, option.name || option.value)),
              ),
            }),
            field({
              key: 'chatVisibility',
              label: '群聊可见范围',
              error: errors.chatVisibility,
              hint: '控制该员工可以参与哪些群聊；你始终可以看到项目内全部聊天。',
              children: (id) => h('select', {
                id,
                className: 'dsh-org-select',
                value: orgPermissions.chatVisibility,
                onChange: (event) => updateOrgPermission('chatVisibility', event.target.value),
              },
                CHAT_VISIBILITY_CHOICES.map((option) => h('option', {
                  key: option.value,
                  value: option.value,
                }, option.label)),
              ),
            }),
            h('p', { className: 'dsh-org-perm-note dsh-org-field-wide', role: 'note' },
              '以上组织权限只控制群聊可见范围；你始终可以看到项目内全部聊天，也可以直接指挥任何员工。',
            ),
          ),
          h('div', { className: 'dsh-org-form-section' }, '模型与密钥'),
          h('div', { className: 'dsh-org-form-grid' },
            field({
              key: 'provider', label: 'Provider', required: true, error: errors.provider,
              children: (id) => h('input', {
                id,
                className: 'dsh-org-input',
                value: form.provider,
                maxLength: LIMITS.provider,
                placeholder: DEFAULT_PROVIDER,
                spellCheck: false,
                onChange: (event) => updateField('provider', event.target.value),
              }),
              hint: '默认 deepseek-official；配置自定义 API Key 时会切换到 OpenAI 兼容 Provider。',
            }),
            field({
              key: 'model', label: '模型', required: true, error: errors.model,
              children: (id) => h('input', {
                id,
                className: 'dsh-org-input',
                value: form.model,
                maxLength: LIMITS.model,
                placeholder: DEFAULT_MODEL,
                spellCheck: false,
                onChange: (event) => updateField('model', event.target.value),
              }),
            }),
            field({
              key: 'reasoningEffort', label: '推理强度', error: errors.reasoningEffort,
              children: (id) => h('select', {
                id,
                className: 'dsh-org-select',
                value: form.reasoningEffort,
                onChange: (event) => updateField('reasoningEffort', event.target.value),
              },
                REASONING_EFFORTS.map((effort) => h('option', { key: effort, value: effort }, effort)),
              ),
              hint: '越强越慢；预算有限时使用 low / medium。',
            }),
            field({
              key: 'baseUrl', label: 'Base URL', required: true, wide: true, error: errors.baseUrl,
              children: (id) => h('input', {
                id,
                className: 'dsh-org-input',
                value: form.baseUrl,
                maxLength: LIMITS.baseUrl,
                placeholder: DEFAULT_BASE_URL,
                spellCheck: false,
                onChange: (event) => updateField('baseUrl', event.target.value),
              }),
              hint: 'OpenAI 兼容接口地址；留空默认使用 ' + DEFAULT_BASE_URL + '。',
            }),
            h('div', { className: 'dsh-org-field dsh-org-field-wide' + (errors.apiKey ? ' has-error' : '') },
              h('label', { className: 'dsh-org-field-label', htmlFor: prefix + '-apiKey' }, 'API Key'),
              h('div', { className: 'dsh-org-keyrow' },
                h('input', {
                  id: prefix + '-apiKey',
                  type: 'password',
                  className: 'dsh-org-input',
                  value: apiKeyValue,
                  maxLength: LIMITS.apiKey,
                  autoComplete: 'new-password',
                  spellCheck: false,
                  placeholder: keyPlaceholder,
                  onChange: (event) => changeApiKey(event.target.value),
                }),
                hasApiKey
                  ? h('button', {
                      type: 'button',
                      className: 'dsh-org-btn dsh-org-btn-sm dsh-org-btn-ghost',
                      disabled: saving,
                      onClick: toggleClearKey,
                    }, clearKey ? '撤销清除' : '清除已保存的 Key')
                  : null,
              ),
              h('span', { className: 'dsh-org-field-hint' }, keyHint),
              errors.apiKey ? h('span', { className: 'dsh-org-fielderr', role: 'alert' }, errors.apiKey) : null,
            ),
          ),
        ),
      );
    }

    /* ------------------------------------------------------------------ */
    /* group modal                                                         */
    /* ------------------------------------------------------------------ */

    function GroupModal(props) {
      const { mode, group, employees, onClose, onSave, onDelete } = props;
      const isEdit = mode === 'edit' && Boolean(group);
      const [prefix] = useState(() => 'dsh-org-group-' + (++formSequence));
      const [name, setName] = useState(() => (isEdit && group ? group.name || '' : ''));
      const [description, setDescription] = useState(() => (isEdit && group ? group.description || '' : ''));
      const [selected, setSelected] = useState(() => {
        const known = new Set(employees.map((employee) => employee.id));
        if (isEdit && group) {
          return new Set((Array.isArray(group.memberIds) ? group.memberIds : []).filter((id) => known.has(id)));
        }
        return new Set(employees.map((employee) => employee.id));
      });
      const [errors, setErrors] = useState({});
      const [formError, setFormError] = useState(null);
      const [saving, setSaving] = useState(false);
      const [confirmingDelete, setConfirmingDelete] = useState(false);
      const [deleting, setDeleting] = useState(false);

      const clearError = (key) => {
        setErrors((previous) => {
          if (!previous[key]) return previous;
          const next = Object.assign({}, previous);
          delete next[key];
          return next;
        });
        setFormError(null);
      };

      const toggleMember = (id) => {
        setSelected((previous) => {
          const next = new Set(previous);
          if (next.has(id)) next.delete(id);
          else next.add(id);
          return next;
        });
        clearError('members');
      };

      const selectAll = () => {
        setSelected(new Set(employees.map((employee) => employee.id)));
        clearError('members');
      };

      const clearAll = () => {
        setSelected(new Set());
        clearError('members');
      };

      const submit = async (event) => {
        if (event) event.preventDefault();
        if (saving || deleting) return;
        const nextErrors = {};
        const trimmedName = name.trim();
        if (!trimmedName) nextErrors.name = '请填写群聊名称';
        else if (trimmedName.length > LIMITS.groupName) nextErrors.name = '群聊名称不能超过 ' + LIMITS.groupName + ' 个字符';
        if (description.length > LIMITS.groupDescription) {
          nextErrors.description = '群描述不能超过 ' + LIMITS.groupDescription + ' 个字符';
        }
        const memberIds = employees.filter((employee) => selected.has(employee.id)).map((employee) => employee.id);
        if (memberIds.length === 0) nextErrors.members = '请至少选择一名成员';
        setErrors(nextErrors);
        if (Object.keys(nextErrors).length > 0) return;
        const payload = { name: trimmedName, description, memberIds };
        if (isEdit) payload.id = group.id;
        setSaving(true);
        setFormError(null);
        try {
          await onSave(payload);
          onClose();
        } catch (error) {
          setFormError(errorMessage(error));
        } finally {
          setSaving(false);
        }
      };

      const handleDelete = async () => {
        if (!isEdit || !group || saving || deleting) return;
        setDeleting(true);
        setFormError(null);
        try {
          await onDelete(group.id);
          onClose();
        } catch (error) {
          setFormError(errorMessage(error));
          setConfirmingDelete(false);
        } finally {
          setDeleting(false);
        }
      };

      const busy = saving || deleting;
      const canDelete = isEdit && group && group.kind !== 'dm' && typeof onDelete === 'function';
      const selectedCount = employees.reduce((count, employee) => count + (selected.has(employee.id) ? 1 : 0), 0);

      return h(Modal, {
        title: isEdit ? '编辑群聊' : '新建群聊',
        onClose,
        closeDisabled: busy,
        onSubmit: submit,
        footer: h('div', { className: 'dsh-org-modal-foot' },
          canDelete
            ? (confirmingDelete
                ? h('div', { className: 'dsh-org-groupdel' },
                    h('span', { className: 'dsh-org-confirm-text' }, '删除后消息不可恢复'),
                    h('button', {
                      type: 'button',
                      className: 'dsh-org-btn dsh-org-btn-sm dsh-org-btn-danger',
                      disabled: busy,
                      onClick: handleDelete,
                    }, deleting ? '删除中…' : '确认删除'),
                    h('button', {
                      type: 'button',
                      className: 'dsh-org-btn dsh-org-btn-sm dsh-org-btn-ghost',
                      disabled: busy,
                      onClick: () => {
                        setConfirmingDelete(false);
                        setFormError(null);
                      },
                    }, '返回'),
                  )
                : h('button', {
                    type: 'button',
                    className: 'dsh-org-btn dsh-org-btn-sm dsh-org-btn-danger-ghost',
                    disabled: busy,
                    onClick: () => {
                      setConfirmingDelete(true);
                      setFormError(null);
                    },
                  }, '删除群聊'))
            : h('span', { className: 'dsh-org-foothint' }, '群聊消息对所有成员可见'),
          h('div', { className: 'dsh-org-modal-actions' },
            h('button', {
              type: 'button',
              className: 'dsh-org-btn dsh-org-btn-ghost',
              disabled: busy,
              onClick: () => {
                if (!busy) onClose();
              },
            }, '取消'),
            h('button', {
              type: 'submit',
              className: 'dsh-org-btn dsh-org-btn-primary',
              disabled: busy,
            }, saving ? '保存中…' : '保存'),
          ),
        ),
      },
        formError ? h('div', { className: 'dsh-org-modal-err', role: 'alert' }, formError) : null,
        h('div', { className: 'dsh-org-field' + (errors.name ? ' has-error' : '') },
          h('label', { className: 'dsh-org-field-label', htmlFor: prefix + '-name' }, '群聊名称', h('span', { className: 'dsh-org-req' }, ' *')),
          h('input', {
            id: prefix + '-name',
            className: 'dsh-org-input',
            value: name,
            maxLength: LIMITS.groupName,
            autoFocus: true,
            placeholder: '例如：产品评审群',
            onChange: (event) => {
              setName(event.target.value);
              clearError('name');
            },
          }),
          errors.name ? h('span', { className: 'dsh-org-fielderr', role: 'alert' }, errors.name) : null,
        ),
        h('div', { className: 'dsh-org-field' + (errors.description ? ' has-error' : '') },
          h('label', { className: 'dsh-org-field-label', htmlFor: prefix + '-description' }, '群描述'),
          h('textarea', {
            id: prefix + '-description',
            className: 'dsh-org-textarea',
            rows: 2,
            value: description,
            maxLength: LIMITS.groupDescription,
            placeholder: '这个群聊用来做什么？',
            onChange: (event) => {
              setDescription(event.target.value);
              clearError('description');
            },
          }),
          errors.description ? h('span', { className: 'dsh-org-fielderr', role: 'alert' }, errors.description) : null,
        ),
        h('div', { className: 'dsh-org-members-field' + (errors.members ? ' has-error' : '') },
          h('div', { className: 'dsh-org-members-head' },
            h('div', { className: 'dsh-org-field-label' },
              '成员',
              h('span', { className: 'dsh-org-count' }, '已选 ' + selectedCount + ' / ' + employees.length),
            ),
            h('div', { className: 'dsh-org-members-tools' },
              h('button', {
                type: 'button',
                className: 'dsh-org-linkbtn',
                disabled: employees.length === 0,
                onClick: selectAll,
              }, '全选'),
              h('button', {
                type: 'button',
                className: 'dsh-org-linkbtn',
                disabled: employees.length === 0,
                onClick: clearAll,
              }, '清空'),
            ),
          ),
          employees.length === 0
            ? h('span', { className: 'dsh-org-field-hint' }, '还没有员工，请先在「团队」中添加员工。')
            : h('div', { className: 'dsh-org-checkgrid' },
                employees.map((employee) => {
                  const inputId = prefix + '-member-' + employee.id;
                  const checked = selected.has(employee.id);
                  return h('label', {
                    key: employee.id,
                    htmlFor: inputId,
                    className: 'dsh-org-check' + (checked ? ' is-checked' : ''),
                  },
                    h('input', {
                      id: inputId,
                      type: 'checkbox',
                      checked,
                      onChange: () => toggleMember(employee.id),
                    }),
                    h(Avatar, { avatar: employee.avatar, color: employee.color, size: 'xs' }),
                    h('span', { className: 'dsh-org-check-name' }, employee.name || '未命名员工'),
                  );
                }),
              ),
          errors.members ? h('span', { className: 'dsh-org-fielderr', role: 'alert' }, errors.members) : null,
        ),
      );
    }

    /* ------------------------------------------------------------------ */
    /* header entry + main panel                                           */
    /* ------------------------------------------------------------------ */

    function OrganizationHeaderButton(props) {
      const { openOrg } = props;
      return h('button', {
        type: 'button',
        className: 'dsh-org-headerbtn',
        title: '打开 AI 组织',
        'aria-label': '打开 AI 组织',
        onClick: () => {
          if (typeof openOrg === 'function') openOrg();
        },
      }, iconOrg(14), h('span', { className: 'dsh-org-headerbtn-label' }, '组织'));
    }

    function OrganizationOnboarding(props) {
      const {
        permissionContext, permissionCatalog, teamName, creating, error,
        onTeamNameChange, onCreate,
      } = props;
      const workspaceTitle = permissionContext && permissionContext.workspaceTitle
        ? permissionContext.workspaceTitle
        : '';
      const workspacePath = permissionContext && permissionContext.workspacePath
        ? permissionContext.workspacePath
        : '';
      const currentPreset = permissionContext ? permissionContext.currentPermissionPreset : null;
      const currentPresetLabel = permissionPresetName(permissionCatalog, currentPreset, '未设置');

      return h('div', { className: 'dsh-org-onboard' },
        h('div', { className: 'dsh-org-onboard-card' },
          h('div', { className: 'dsh-org-onboard-icon', 'aria-hidden': 'true' }, '🏢'),
          h('h3', { className: 'dsh-org-onboard-title' }, '为这个工作区创建 AI 组织'),
          h('p', { className: 'dsh-org-onboard-text' },
            '当前工作区还没有 AI 组织。创建后会初始化默认团队和角色，之后可以随时调整。',
          ),
          h('div', { className: 'dsh-org-binding', 'aria-label': '绑定的工作区' },
            h('div', { className: 'dsh-org-binding-row' },
              h('span', { className: 'dsh-org-binding-label' }, '工作区'),
              h('span', { className: 'dsh-org-binding-value' }, workspaceTitle || '当前工作区'),
            ),
            workspacePath
              ? h('div', { className: 'dsh-org-binding-row' },
                  h('span', { className: 'dsh-org-binding-label' }, '路径'),
                  h('span', { className: 'dsh-org-binding-value dsh-org-binding-path' }, workspacePath),
                )
              : null,
          ),
          h('p', { className: 'dsh-org-onboard-text' },
            '创建后会内置六个默认角色：产品经理、前端开发、后端开发、UI 设计师、项目经理、运营。'
            + '每个角色的职责、范围、Agent 预设和权限都可以在「团队」标签页中随时重新定义。',
          ),
          h('p', { className: 'dsh-org-onboard-text' },
            '组织以工作区为单位隔离：员工、群聊、任务与权限都只属于当前工作区。',
          ),
          h('div', { className: 'dsh-org-onboard-perm' },
            h('span', { className: 'dsh-org-onboard-perm-label' }, '当前 DSH 会话的权限预设'),
            h('span', { className: 'dsh-org-onboard-perm-value' }, currentPresetLabel),
            h('span', { className: 'dsh-org-onboard-perm-label' },
              '它会作为项目的默认执行权限，用于初始化之后新建的员工会话；不会追溯修改已经存在的会话。',
            ),
          ),
          h('form', { className: 'dsh-org-onboard-form', onSubmit: onCreate },
            h('div', { className: 'dsh-org-field' + (error ? ' has-error' : '') },
              h('label', { className: 'dsh-org-field-label', htmlFor: 'dsh-org-onboard-teamname' }, '团队名称'),
              h('input', {
                id: 'dsh-org-onboard-teamname',
                className: 'dsh-org-input',
                value: teamName,
                maxLength: LIMITS.name,
                disabled: creating,
                placeholder: DEFAULT_TEAM_NAME,
                'aria-describedby': 'dsh-org-onboard-teamname-hint',
                onChange: (event) => onTeamNameChange(event.target.value),
              }),
              h('span', { id: 'dsh-org-onboard-teamname-hint', className: 'dsh-org-field-hint' },
                '默认「' + DEFAULT_TEAM_NAME + '」，创建后也可以在「团队」中修改。',
              ),
              error ? h('span', { className: 'dsh-org-fielderr', role: 'alert' }, error) : null,
            ),
            h('button', {
              type: 'submit',
              className: 'dsh-org-btn dsh-org-btn-primary dsh-org-onboard-submit',
              disabled: creating,
              'aria-busy': creating ? 'true' : 'false',
            }, creating ? '创建中…' : '创建项目组织'),
          ),
        ),
      );
    }

    function OrganizationPanel(props) {
      const { openSession } = props;
      const sessionIdValue = typeof props.sessionId === 'string' ? props.sessionId.trim() : '';
      const hasSession = sessionIdValue !== '';
      const [orgState, setOrgState] = useState(null);
      const [rawProject, setRawProject] = useState(null);
      const [rawCatalog, setRawCatalog] = useState(null);
      const [rawAgentPresets, setRawAgentPresets] = useState(null);
      const [rawContext, setRawContext] = useState(null);
      const [loadedSessionId, setLoadedSessionId] = useState('');
      const [snapshotLoaded, setSnapshotLoaded] = useState(false);
      const [loading, setLoading] = useState(true);
      const [syncError, setSyncError] = useState(null);
      const [actionError, setActionError] = useState(null);
      const [refreshNonce, setRefreshNonce] = useState(0);
      const [refreshTick, setRefreshTick] = useState(0);
      const [view, setView] = useState('chat');
      const [activeChatId, setActiveChatId] = useState(null);
      const [drafts, setDrafts] = useState({});
      const [imageDrafts, setImageDrafts] = useState({});
      const [sendingChats, setSendingChats] = useState({});
      const [composerErrors, setComposerErrors] = useState({});
      const [openingId, setOpeningId] = useState(null);
      const [groupModal, setGroupModal] = useState(null);
      const [employeeModal, setEmployeeModal] = useState(null);
      const [jobs, setJobs] = useState([]);
      const [onboardTeamName, setOnboardTeamName] = useState(DEFAULT_TEAM_NAME);
      const [creating, setCreating] = useState(false);
      const [onboardError, setOnboardError] = useState(null);
      const activeSessionRef = useRef(sessionIdValue);
      activeSessionRef.current = sessionIdValue;
      const creatingRef = useRef(false);
      const sameSession = hasSession && loadedSessionId === sessionIdValue;
      const state = sameSession ? orgState : null;
      const project = sameSession ? rawProject : null;
      const permissionCatalog = sameSession ? rawCatalog : null;
      const agentPresets = sameSession && Array.isArray(rawAgentPresets) ? rawAgentPresets : [];
      const permissionContext = sameSession ? rawContext : null;
      const currentJobs = sameSession ? jobs : [];
      const showLoading = hasSession && (loading || !sameSession);
      const visibleSyncError = sameSession ? syncError : null;

      const chats = Array.isArray(state && state.chats) ? state.chats : [];
      const employees = Array.isArray(state && state.employees) ? state.employees : [];
      const team = useMemo(() => normalizeTeam(state && state.team), [state]);
      const employeesById = useMemo(() => {
        const map = new Map();
        employees.forEach((employee) => {
          if (employee && employee.id) map.set(employee.id, employee);
        });
        return map;
      }, [employees]);
      const activeChat = useMemo(() => {
        if (chats.length === 0) return null;
        if (activeChatId) {
          const found = chats.find((chat) => chat.id === activeChatId);
          if (found) return found;
        }
        return chats.find((chat) => chat.kind === 'group') || chats[0];
      }, [chats, activeChatId]);
      const activeJobs = useMemo(() => currentJobs.filter((job) => (
        job && (job.status === 'queued' || job.status === 'running')
      )), [currentJobs]);

      const applySnapshot = (data, sid) => {
        if (!data || typeof data !== 'object') return;
        const target = sid || activeSessionRef.current;
        if (activeSessionRef.current !== target) return;
        let applied = false;
        if (Object.prototype.hasOwnProperty.call(data, 'project')) {
          setRawProject(normalizeProject(data.project));
          applied = true;
        }
        if (Object.prototype.hasOwnProperty.call(data, 'state')) {
          setOrgState(data.state && typeof data.state === 'object' ? data.state : null);
          applied = true;
        }
        if (Array.isArray(data.jobs)) {
          setJobs(data.jobs);
          applied = true;
        }
        if (Object.prototype.hasOwnProperty.call(data, 'permissionCatalog')) {
          setRawCatalog(normalizePermissionCatalog(data.permissionCatalog));
          applied = true;
        }
        if (Object.prototype.hasOwnProperty.call(data, 'agentPresets')) {
          setRawAgentPresets(normalizeAgentPresets(data.agentPresets));
          applied = true;
        }
        if (Object.prototype.hasOwnProperty.call(data, 'context')
          || (data.workspace && typeof data.workspace === 'object')) {
          const source = Object.assign(
            {},
            data.context && typeof data.context === 'object' ? data.context : {},
          );
          const workspace = data.workspace && typeof data.workspace === 'object' ? data.workspace : null;
          if (workspace) {
            if (!source.workspaceId && typeof workspace.id === 'string') source.workspaceId = workspace.id;
            if (!source.workspaceTitle && typeof workspace.title === 'string') source.workspaceTitle = workspace.title;
            if (!source.workspacePath && typeof workspace.path === 'string') source.workspacePath = workspace.path;
          }
          if (data.project && typeof data.project === 'object') {
            if (!source.workspaceTitle && typeof data.project.workspaceTitle === 'string') {
              source.workspaceTitle = data.project.workspaceTitle;
            }
            if (!source.workspacePath && typeof data.project.workspacePath === 'string') {
              source.workspacePath = data.project.workspacePath;
            }
          }
          setRawContext(normalizeContext(source, target));
          applied = true;
        }
        if (!applied) return;
        setLoadedSessionId(target);
        setSnapshotLoaded(true);
        setSyncError(null);
      };

      const refresh = () => {
        if (!hasSession) return;
        setSyncError(null);
        setLoading(true);
        setRefreshNonce((value) => value + 1);
      };

      useEffect(() => {
        setOrgState(null);
        setRawProject(null);
        setRawCatalog(null);
        setRawAgentPresets(null);
        setRawContext(null);
        setJobs([]);
        setLoadedSessionId('');
        setSnapshotLoaded(false);
        setSyncError(null);
        setActionError(null);
        setOnboardError(null);
        setOnboardTeamName(DEFAULT_TEAM_NAME);
        setCreating(false);
        creatingRef.current = false;
        setLoading(hasSession);
        setView('chat');
        setActiveChatId(null);
        setDrafts({});
        setImageDrafts({});
        setSendingChats({});
        setComposerErrors({});
        setOpeningId(null);
        setGroupModal(null);
        setEmployeeModal(null);
      }, [sessionIdValue, hasSession]);

      useEffect(() => {
        if (!hasSession) return undefined;
        const sid = sessionIdValue;
        let cancelled = false;
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        apiRequest(
          buildStateRequestPath(sid),
          undefined,
          controller ? { signal: controller.signal } : undefined,
        )
          .then((payload) => {
            if (cancelled || activeSessionRef.current !== sid) return;
            const data = payload && typeof payload === 'object' ? payload : null;
            if (!data
              || (!Object.prototype.hasOwnProperty.call(data, 'state')
                && !Object.prototype.hasOwnProperty.call(data, 'project'))) {
              throw new Error('组织状态格式不正确');
            }
            applySnapshot(data, sid);
            setLoadedSessionId(sid);
            setSyncError(null);
            setLoading(false);
          })
          .catch((error) => {
            if (cancelled || (error && error.aborted) || activeSessionRef.current !== sid) return;
            setSyncError(errorMessage(error));
            setLoadedSessionId(sid);
            setLoading(false);
          });
        return () => {
          cancelled = true;
          if (controller) controller.abort();
        };
      }, [sessionIdValue, hasSession, refreshNonce, refreshTick]);

      useEffect(() => {
        const tick = () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
          setRefreshTick((value) => value + 1);
        };
        const interval = window.setInterval(tick, POLL_MS);
        const onVisibilityChange = () => {
          if (document.visibilityState === 'visible') tick();
        };
        document.addEventListener('visibilitychange', onVisibilityChange);
        return () => {
          window.clearInterval(interval);
          document.removeEventListener('visibilitychange', onVisibilityChange);
        };
      }, []);

      const sendMessage = async (chatId, rawText, rawImages) => {
        const text = typeof rawText === 'string' ? rawText.trim() : '';
        const images = Array.isArray(rawImages)
          ? rawImages.filter((image) => image && image.mediaType && image.data)
          : [];
        if ((!text && images.length === 0) || !hasSession) return;
        const sid = sessionIdValue;
        setSendingChats((previous) => Object.assign({}, previous, { [chatId]: true }));
        setComposerErrors((previous) => {
          if (!previous[chatId]) return previous;
          const next = Object.assign({}, previous);
          delete next[chatId];
          return next;
        });
        try {
          const payload = { chatId, text, sessionId: sid };
          if (images.length > 0) {
            payload.images = images.map((image) => ({
              mediaType: image.mediaType,
              data: image.data,
              ...(image.name ? { name: image.name } : {}),
            }));
          }
          const data = await apiRequest(ROUTES.chatDispatch, payload);
          if (activeSessionRef.current !== sid) return;
          applySnapshot(data, sid);
          if (data && data.job && data.job.id) {
            setJobs((previous) => [data.job].concat(
              previous.filter((job) => !job || job.id !== data.job.id),
            ).slice(0, 24));
          }
          if (typeof rawText === 'string' && rawText.length > 0) {
            setDrafts((previous) => {
              const current = previous[chatId];
              if (typeof current !== 'string') return previous;
              if (current === rawText) return Object.assign({}, previous, { [chatId]: '' });
              if (current.indexOf(rawText) === 0) {
                const rest = current.slice(rawText.length);
                if (rest.trim() === '') return Object.assign({}, previous, { [chatId]: '' });
                return Object.assign({}, previous, { [chatId]: rest.replace(/^[ \t\r\n]+/, '') });
              }
              return previous;
            });
          }
          if (images.length > 0) {
            setImageDrafts((previous) => {
              if (!previous[chatId]) return previous;
              const next = Object.assign({}, previous);
              delete next[chatId];
              return next;
            });
          }
          refresh();
        } catch (error) {
          if (activeSessionRef.current !== sid) return;
          setComposerErrors((previous) => Object.assign({}, previous, { [chatId]: errorMessage(error) }));
        } finally {
          setSendingChats((previous) => {
            if (!previous[chatId]) return previous;
            const next = Object.assign({}, previous);
            delete next[chatId];
            return next;
          });
        }
      };

      const openEmployeeSession = async (employeeId) => {
        if (!employeeId || openingId || !hasSession) return;
        const sid = sessionIdValue;
        setOpeningId(employeeId);
        setActionError(null);
        try {
          const data = await apiRequest(ROUTES.employeeOpen, { id: employeeId, sessionId: sid });
          if (activeSessionRef.current !== sid) return;
          if (data && typeof data.sessionId === 'string' && data.sessionId) {
            if (typeof openSession === 'function') await openSession(data.sessionId);
            else setActionError('当前环境无法打开会话');
          } else {
            setActionError('未能获取员工会话 ID');
          }
        } catch (error) {
          if (activeSessionRef.current !== sid) return;
          setActionError(errorMessage(error));
        } finally {
          setOpeningId(null);
        }
      };

      const saveTeam = async (payload) => {
        const sid = sessionIdValue;
        const data = await apiRequest(ROUTES.teamSave, Object.assign({}, payload, { sessionId: sid }));
        if (activeSessionRef.current === sid) {
          applySnapshot(data, sid);
          refresh();
        }
        return data;
      };

      const saveEmployee = async (payload) => {
        const sid = sessionIdValue;
        const data = await apiRequest(ROUTES.employeeSave, { employee: payload, sessionId: sid });
        if (activeSessionRef.current === sid) {
          applySnapshot(data, sid);
          refresh();
        }
        return data;
      };

      const deleteEmployee = async (employee) => {
        if (!employee || !employee.id || !hasSession) return false;
        const sid = sessionIdValue;
        try {
          const data = await apiRequest(ROUTES.employeeDelete, { id: employee.id, sessionId: sid });
          if (activeSessionRef.current !== sid) return false;
          applySnapshot(data, sid);
          refresh();
          return true;
        } catch (error) {
          if (activeSessionRef.current !== sid) return false;
          setActionError(errorMessage(error));
          return false;
        }
      };

      const saveGroup = async (payload) => {
        const sid = sessionIdValue;
        const previousIds = new Set(chats.map((chat) => chat.id));
        const data = await apiRequest(ROUTES.groupSave, { group: payload, sessionId: sid });
        if (activeSessionRef.current !== sid) return data;
        applySnapshot(data, sid);
        if (!payload.id && data.state && Array.isArray(data.state.chats)) {
          const created = data.state.chats.find((chat) => chat.kind === 'group' && !previousIds.has(chat.id));
          if (created) setActiveChatId(created.id);
        }
        refresh();
        return data;
      };

      const deleteGroup = async (id) => {
        const sid = sessionIdValue;
        const data = await apiRequest(ROUTES.groupDelete, { id, sessionId: sid });
        if (activeSessionRef.current === sid) {
          applySnapshot(data, sid);
          refresh();
        }
        return data;
      };

      const createOrganization = async (event) => {
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
        if (!hasSession || creatingRef.current) return;
        const sid = sessionIdValue;
        const teamNameValue = typeof onboardTeamName === 'string' ? onboardTeamName.trim() : '';
        if (!teamNameValue) {
          setOnboardError('请填写团队名称');
          return;
        }
        creatingRef.current = true;
        setCreating(true);
        setOnboardError(null);
        try {
          const data = await apiRequest(ROUTES.projectCreate, { sessionId: sid, teamName: teamNameValue });
          if (activeSessionRef.current !== sid) return;
          applySnapshot(data, sid);
          refresh();
        } catch (error) {
          if (activeSessionRef.current !== sid) return;
          setOnboardError(errorMessage(error));
        } finally {
          if (activeSessionRef.current === sid) {
            creatingRef.current = false;
            setCreating(false);
          }
        }
      };

      const updateDraft = (chatId, text) => {
        setDrafts((previous) => Object.assign({}, previous, { [chatId]: text }));
      };

      const updateChatImages = (chatId, images) => {
        setImageDrafts((previous) => {
          const next = Object.assign({}, previous);
          if (!Array.isArray(images) || images.length === 0) delete next[chatId];
          else next[chatId] = images;
          return next;
        });
      };

      const statusBusy = activeJobs.length > 0;
      let statusText = '空闲';
      if (!hasSession) statusText = '未绑定';
      else if (!state && !project) {
        if (showLoading) statusText = '连接中';
        else if (visibleSyncError) statusText = '未连接';
        else statusText = '待创建';
      } else if (!state) statusText = '加载中';
      else if (visibleSyncError) statusText = '同步中断';
      else if (statusBusy) statusText = '处理中';
      const statusClass = 'dsh-org-status'
        + (statusBusy && !visibleSyncError ? ' is-busy' : '')
        + (visibleSyncError ? ' is-offline' : '');

      const renderChatSelector = () => {
        if (view !== 'chat' || chats.length === 0) return null;
        const groupChats = chats.filter((chat) => chat.kind === 'group');
        const dmChats = chats.filter((chat) => chat.kind === 'dm');
        return h('div', { className: 'dsh-org-chatselectbar' },
          h('span', { className: 'dsh-org-chatselect-label' }, '会话'),
          h('select', {
            className: 'dsh-org-chatselect',
            value: activeChat ? activeChat.id : '',
            'aria-label': '选择会话',
            onChange: (event) => setActiveChatId(event.target.value),
          },
            groupChats.length > 0
              ? h('optgroup', { label: '群聊' },
                  groupChats.map((chat) => h('option', { key: chat.id, value: chat.id }, chatDisplayName(chat, employeesById))),
                )
              : null,
            dmChats.length > 0
              ? h('optgroup', { label: '私信' },
                  dmChats.map((chat) => h('option', { key: chat.id, value: chat.id }, chatDisplayName(chat, employeesById))),
                )
              : null,
          ),
        );
      };

      let bodyContent = null;
      if (!hasSession) {
        bodyContent = h('div', { className: 'dsh-org-state', role: 'status' },
          h('div', { className: 'dsh-org-state-icon', 'aria-hidden': 'true' }, '🔗'),
          h('div', { className: 'dsh-org-state-title' }, '请从工作区会话打开'),
          h('div', { className: 'dsh-org-state-text' },
            '组织面板需要绑定一个工作区会话。请先打开一个工作区会话，再从该会话的侧边栏打开「组织」。',
          ),
        );
      } else if (!state) {
        if (showLoading) {
          bodyContent = h(LoadingSkeleton);
        } else if (visibleSyncError && !snapshotLoaded) {
          bodyContent = h('div', { className: 'dsh-org-state' },
            h('div', { className: 'dsh-org-state-icon', 'aria-hidden': 'true' }, '⚠️'),
            h('div', { className: 'dsh-org-state-title' }, '无法加载组织数据'),
            h('div', { className: 'dsh-org-state-text' }, visibleSyncError),
            h('button', {
              type: 'button',
              className: 'dsh-org-btn dsh-org-btn-sm dsh-org-btn-primary',
              onClick: refresh,
            }, '重试'),
          );
        } else if (project) {
          bodyContent = h('div', { className: 'dsh-org-state' },
            h('div', { className: 'dsh-org-state-icon', 'aria-hidden': 'true' }, '⚠️'),
            h('div', { className: 'dsh-org-state-title' }, '组织状态不完整'),
            h('div', { className: 'dsh-org-state-text' }, '已找到组织项目，但还没有读取到组织数据，请重试。'),
            h('button', {
              type: 'button',
              className: 'dsh-org-btn dsh-org-btn-sm dsh-org-btn-primary',
              onClick: refresh,
            }, '重试'),
          );
        } else {
          bodyContent = h(OrganizationOnboarding, {
            permissionContext,
            permissionCatalog,
            teamName: onboardTeamName,
            creating,
            error: onboardError,
            onTeamNameChange: (value) => {
              setOnboardTeamName(value);
              if (onboardError) setOnboardError(null);
            },
            onCreate: createOrganization,
          });
        }
      } else if (view === 'team') {
        bodyContent = h(TeamView, {
          team,
          employees,
          project,
          permissionCatalog,
          agentPresets,
          onSaveTeam: saveTeam,
          onAddEmployee: () => setEmployeeModal({ employee: null }),
          onEditEmployee: (employee) => setEmployeeModal({ employee }),
          onDeleteEmployee: deleteEmployee,
          onOpenEmployee: (employee) => openEmployeeSession(employee.id),
          openingId,
        });
      } else {
        bodyContent = h('div', { className: 'dsh-org-chat' },
          h(ChatList, {
            chats,
            employeesById,
            activeChatId: activeChat ? activeChat.id : activeChatId,
            onSelect: setActiveChatId,
            onNewGroup: () => setGroupModal({ mode: 'create', group: null }),
            jobs: currentJobs,
          }),
          activeChat
            ? h(ChatDetail, {
                chat: activeChat,
                sessionId: sessionIdValue,
                employee: activeChat.kind === 'dm' && activeChat.employeeId
                  ? employeesById.get(activeChat.employeeId) || null
                  : null,
                employees,
                employeesById,
                jobs: currentJobs,
                drafts,
                images: imageDrafts[activeChat.id] || [],
                sending: Boolean(sendingChats[activeChat.id]),
                composerError: composerErrors[activeChat.id] || null,
                onDraftChange: updateDraft,
                onImagesChange: updateChatImages,
                onSend: sendMessage,
                onOpenEmployee: openEmployeeSession,
                openingId,
                onEditGroup: (chat) => setGroupModal({ mode: 'edit', group: chat }),
                onNewGroup: () => setGroupModal({ mode: 'create', group: null }),
              })
            : h('div', { className: 'dsh-org-chatmain' },
                h('div', { className: 'dsh-org-state' },
                  h('div', { className: 'dsh-org-state-icon', 'aria-hidden': 'true' }, '💬'),
                  h('div', { className: 'dsh-org-state-title' }, '还没有会话'),
                  h('div', { className: 'dsh-org-state-text' }, '新建群聊，或先在「团队」中添加员工。'),
                  h('button', {
                    type: 'button',
                    className: 'dsh-org-btn dsh-org-btn-sm dsh-org-btn-primary',
                    onClick: () => setGroupModal({ mode: 'create', group: null }),
                  }, '新建群聊'),
                ),
              ),
        );
      }

      const headerTeamName = state
        ? (team.name || '未命名团队')
        : (project ? (project.name || '未命名团队') : '—');

      return h(React.Fragment, null,
        h('div', { className: 'dsh-org-panel' },
          h('div', { className: 'dsh-org-top' },
            h('div', { className: 'dsh-org-toprow' },
              h('div', { className: 'dsh-org-brand' },
                h('span', { className: 'dsh-org-logo', 'aria-hidden': 'true' }, iconOrg(14)),
                h('span', { className: 'dsh-org-title' }, '组织'),
                h('span', { className: 'dsh-org-teamname', title: headerTeamName }, headerTeamName),
                h('span', {
                  className: statusClass,
                  title: '状态：' + statusText + (activeJobs.length > 0 ? '，' + activeJobs.length + ' 个任务活跃' : ''),
                },
                  h('span', { className: 'dsh-org-status-dot', 'aria-hidden': 'true' }),
                  statusText,
                ),
              ),
              h('div', { className: 'dsh-org-topactions' },
                h('button', {
                  type: 'button',
                  className: 'dsh-org-iconbtn' + (showLoading ? ' is-loading' : ''),
                  title: '刷新',
                  'aria-label': '刷新组织数据',
                  onClick: refresh,
                }, iconRefresh(14)),
              ),
            ),
            h('div', { className: 'dsh-org-tabrow' },
              h('div', { className: 'dsh-org-tabs', role: 'tablist', 'aria-label': '视图切换' },
                h('button', {
                  type: 'button',
                  role: 'tab',
                  'aria-selected': view === 'chat',
                  className: 'dsh-org-tab' + (view === 'chat' ? ' is-active' : ''),
                  onClick: () => setView('chat'),
                }, '聊天'),
                h('button', {
                  type: 'button',
                  role: 'tab',
                  'aria-selected': view === 'team',
                  className: 'dsh-org-tab' + (view === 'team' ? ' is-active' : ''),
                  onClick: () => setView('team'),
                }, '团队'),
              ),
            ),
          ),
          actionError
            ? h('div', { className: 'dsh-org-banner dsh-org-banner-error', role: 'alert' },
                h('span', { className: 'dsh-org-banner-text' }, actionError),
                h('button', {
                  type: 'button',
                  className: 'dsh-org-banner-close',
                  title: '关闭',
                  'aria-label': '关闭提示',
                  onClick: () => setActionError(null),
                }, iconClose(11)),
              )
            : null,
          visibleSyncError && snapshotLoaded
            ? h('div', { className: 'dsh-org-banner dsh-org-banner-warn', role: 'status' },
                h('span', { className: 'dsh-org-banner-text' },
                  (state ? '同步失败，显示的是上次数据：' : '同步失败：') + visibleSyncError),
                h('button', {
                  type: 'button',
                  className: 'dsh-org-banner-action',
                  onClick: refresh,
                }, '重试'),
              )
            : null,
          renderChatSelector(),
          h('div', { className: 'dsh-org-body' }, bodyContent),
        ),
        groupModal
          ? h(GroupModal, {
              key: 'group:' + groupModal.mode + ':' + (groupModal.group ? groupModal.group.id : 'new'),
              mode: groupModal.mode,
              group: groupModal.group,
              employees,
              onClose: () => setGroupModal(null),
              onSave: saveGroup,
              onDelete: deleteGroup,
            })
          : null,
        employeeModal
          ? h(EmployeeModal, {
              key: 'employee:' + (employeeModal.employee ? employeeModal.employee.id : 'new'),
              employee: employeeModal.employee,
              employees,
              team,
              project,
              permissionCatalog,
              agentPresets,
              onClose: () => setEmployeeModal(null),
              onSave: saveEmployee,
            })
          : null,
      );
    }

    return {
      inject: ['slots', 'locale', 'sidebarRight', 'sidebarRightTabs', 'uiWorkspace'],
      apply(ctx) {
        ctx.effect(() => {
          const style = document.createElement('style');
          style.setAttribute('data-dsh-organization', '');
          style.textContent = CSS_TEXT;
          document.head.appendChild(style);
          return () => {
            style.remove();
          };
        }, 'organization: styles');

        ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
          name: 'conversation.session.header.utilities',
          id: 'organization-entry',
          order: 50,
          locale: NS,
          inject: () => ({
            openOrg: () => ctx.sidebarRight.openTab(TAB_KIND),
          }),
        }, OrganizationHeaderButton));

        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: TAB_ID,
          kind: TAB_KIND,
          priority: 'builtin',
          title: () => '组织',
        }), 'organization: page tab');

        ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab',
          key: TAB_ID,
          locale: NS,
          inject: () => ({
            openSession: (sessionId) => ctx.uiWorkspace.openSession(sessionId),
          }),
        }, OrganizationPanel));
      },
    };
  },
});
