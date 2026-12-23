import { escapeHtml } from '../ui/html.js';

export function chatDestinations(world) {
  const scene = world?.scenes?.find(s => s.id === world.activeSceneId);
  const options = [{ key: 'public', name: '公开 · 所有玩家', route: { channel: 'public' } }];
  if (scene) options.push({ key: 'scene:' + scene.id, name: '场景 · ' + (scene.name || scene.id),
    route: { channel: 'scene', sceneId: scene.id } });
  for (const group of world?.sceneRouting?.groups || []) {
    options.push({ key: 'party:' + group.id, name: '队聊 · ' + group.name,
      route: { channel: 'party', groupId: group.id } });
  }
  return options;
}

// Keep a draft addressed to its original recipient. If that recipient has
// disappeared, require the sender to choose again before sending anything.
export function refreshChatDestination(select, world) {
  if (!select) return;
  const options = chatDestinations(world);
  const html = options.map(item => `<option value="${escapeHtml(item.key)}">${escapeHtml(item.name)}</option>`).join('');
  if (select.lastRoutes === html) return;
  const previous = select.lastRoutes ? select.value : 'public';
  const keep = options.some(item => item.key === previous);
  select.innerHTML = (keep ? '' : '<option value="" disabled>请重新选择频道</option>') + html;
  select.value = keep ? previous : '';
  select.lastRoutes = html;
}

export function messageChannelLabel(message, world) {
  if (message.channel === 'party') {
    const name = world?.sceneRouting?.groups?.find(g => g.id === message.groupId)?.name;
    return name ? '队聊 · ' + name : '队聊';
  }
  if (message.channel === 'scene') {
    const name = world?.scenes?.find(s => s.id === message.sceneId)?.name;
    return name ? '场景 · ' + name : '场景';
  }
  return message.channel === 'public' ? '公开' : '';
}
