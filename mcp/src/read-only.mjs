// Restrict both the advertised arguments and the direct dispatch path. The
// commit guard in runtime.mjs is independent of this allowlist.
export const READ_QUERIES = Object.freeze({
  manage_affiliation: { actions: ['list'], description: '查询附属物和可选控制者。' },
  review_actor_edit: { actions: ['list', 'get'], description: '列出改卡申请或读取待审批内容。' },
  manage_party: { actions: ['list'], description: '查看分队和场景。' },
  manage_trigger: { actions: ['list', 'get'], description: '列出或查看当前场景机关。' },
  weapon_attack: { actions: ['preview'], description: '试算武器攻击和弹药消耗。' },
  cast_spell: { actions: ['preview'], description: '预览施法目标、资源与待裁定项。' },
  spawn_token: { description: '仅预览图鉴遭遇的棋子布置，要求 encounter 和 preview=true。' },
});

export function validQuery(name, args) {
  if (!Object.hasOwn(READ_QUERIES, name)) return true;
  if (name === 'spawn_token') return Array.isArray(args?.encounter) && args?.preview === true;
  return READ_QUERIES[name].actions.includes(args?.action);
}

export function readOnlyTool(tool) {
  const { name, inputSchema: schema } = tool;
  if (!Object.hasOwn(READ_QUERIES, name) && name !== 'roll_dice') return tool;
  const { actions, description } = READ_QUERIES[name] || {};
  const properties = { ...schema.properties };
  const required = new Set(schema.required || []);
  if (name === 'roll_dice') properties.postToChat = { type: 'boolean', enum: [false], default: false };
  else if (name === 'spawn_token') {
    properties.preview = { type: 'boolean', enum: [true] };
    required.add('encounter');
    required.add('preview');
  } else {
    properties.action = { type: 'string', enum: [...actions] };
    required.add('action');
    if (name === 'cast_spell') {
      for (const k of ['previewId', 'poolId', 'refundResources']) delete properties[k];
    }
    if (name === 'weapon_attack') {
      delete properties.previewId;
      delete properties.resolutionId;
    }
    if (name === 'manage_affiliation') {
      for (const k of Object.keys(properties))
        if (!['sceneId', 'action', 'ownerTokenId', 'tokenId'].includes(k)) delete properties[k];
    }
    if (name === 'review_actor_edit') {
      delete properties.note;
      delete properties.expectedRevision;
    }
    if (name === 'manage_party' || name === 'manage_trigger') {
      for (const k of Object.keys(properties))
        if (!['sceneId', 'action', 'triggerId'].includes(k)) delete properties[k];
    }
  }
  return {
    ...tool,
    description: '只读。' + (description || '仅返回掷骰结果，不写聊天。'),
    inputSchema: { ...schema, properties, required: [...required] },
  };
}
