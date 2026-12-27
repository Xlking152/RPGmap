const MAX_MESSAGES = 500;

// A pending combat prompt owns a decision and may already hold paid resources.
// Trim the oldest ordinary messages first, including on load and manual clear.
export function retainChat(messages, clear = false) {
  let remove = messages.length - (clear ? 0 : MAX_MESSAGES);
  if (remove <= 0) return messages;
  let write = 0;
  for (const item of messages) {
    const data = item?.data;
    if (remove && !(data?.status === 'pending' && (data.reactionWindow || data.turnAction))) { remove--; continue; }
    messages[write++] = item;
  }
  messages.length = write;
  return messages;
}

function uid(prefix) {
  const value = globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2) + Date.now().toString(36);
  return `${prefix}-${value}`;
}

function text(value, fallback = '') {
  return typeof value === 'string' ? value.trim() : fallback;
}

function safeData(value) {
  if (value == null) return null;
  try { return structuredClone(value); }
  catch { return null; }
}

function channelFields(item) {
  return {
    ...(['public', 'scene', 'party'].includes(item.channel) ? { channel: item.channel } : {}),
    ...(text(item.sceneId) ? { sceneId: text(item.sceneId) } : {}),
    ...(item.channel === 'party' && text(item.groupId) ? { groupId: text(item.groupId) } : {}),
    ...(item.channel === 'party' && Array.isArray(item.partyRecipients)
      ? { partyRecipients: item.partyRecipients.filter(id => typeof id === 'string').slice(0, 64) } : {}),
  };
}

export function createEmptyChatState() {
  return { schemaVersion: 1, messages: [] };
}

export function normalizeChatState(raw) {
  if (!raw || typeof raw !== 'object') return createEmptyChatState();
  const messages = Array.isArray(raw.messages) ? retainChat(raw.messages.filter(Boolean)).map(item => ({
    id: String(item.id || uid('message')),
    type: ['chat', 'system', 'combat', 'damage', 'healing', 'roll'].includes(item.type) ? item.type : 'system',
    text: text(item.text),
    createdAt: Number.isFinite(Date.parse(item.createdAt)) ? item.createdAt : new Date().toISOString(),
    sender: item.sender && typeof item.sender === 'object' ? {
      id: String(item.sender.id || ''), name: text(item.sender.name), role: text(item.sender.role),
    } : null,
    data: safeData(item.data),
    ...channelFields(item),
  })) : [];
  return { schemaVersion: 1, messages };
}

export function appendMessage(state, { type = 'system', text: message = '', sender = null, data = null, ...route } = {}) {
  const item = {
    id: uid('message'),
    type: ['chat', 'system', 'combat', 'damage', 'healing', 'roll'].includes(type) ? type : 'system',
    text: text(message),
    createdAt: new Date().toISOString(),
    sender: sender && typeof sender === 'object' ? { id: String(sender.id || ''), name: text(sender.name), role: text(sender.role) } : null,
    data: safeData(data),
    ...channelFields(route),
  };
  state.messages ||= [];
  state.messages.push(item);
  retainChat(state.messages);
  return item;
}

export function clearMessages(state) {
  state.messages = retainChat(state.messages || [], true);
  return state;
}
