// Fixed discovery lists for separate client connections. The endpoint still
// checks its own authorization and read-only policy on every operation.
const base = ['get_map_state', 'get_actor_sheet'];
export const TOOL_PROFILES = Object.freeze({
  play: [
    ...base,
    'preview_rule_card',
    'apply_rule_card',
    'preview_move_path',
    'move_token',
    'list_scene_portals',
    'use_portal',
    'query_area_targets',
    'weapon_attack',
    'cast_spell',
    'group_check',
    'roll_dice',
    'next_turn',
    'search_compendium',
    'get_compendium_item',
  ],
  rules: [
    ...base,
    'preview_rule_card',
    'apply_rule_card',
    'review_actor_edit',
    'weapon_attack',
    'cast_spell',
    'search_compendium',
    'get_compendium_item',
    'grant_compendium_item',
    'spend_resource',
    'preview_level_up',
    'apply_level_up',
    'add_buff',
    'update_buff',
    'remove_buff',
    'group_check',
    'rest_actor',
  ],
  scene: [
    ...base,
    'preview_move_path',
    'move_token',
    'undo_move',
    'list_scene_portals',
    'use_portal',
    'use_door',
    'traverse_window',
    'set_window_shutter',
    'manage_lights',
    'manage_trigger',
    'manage_party',
    'manage_affiliation',
    'transition_scene_tokens',
    'switch_scene',
    'spawn_token',
    'add_marker',
    'remove_marker',
    'execute_operations',
  ],
});

export function listProfile(tools, profile) {
  if (profile === 'all') return tools;
  if (!Object.hasOwn(TOOL_PROFILES, profile)) return null;
  return tools.filter((t) => TOOL_PROFILES[profile].includes(t.name));
}

export function profileInstructions(profile, readOnly) {
  const purpose = {
    play:
      '用 get_actor_sheet 查动作。用 preview_rule_card 的 action=use 预演普攻、法术、战技和自定义技能。' +
      (readOnly ? '' : '确认后携带 previewId 调用 apply_rule_card。') +
      '也可用 weapon_attack 或 cast_spell，请勿重复结算。',
    rules:
      '查看数值来源用 get_actor_sheet 的 includeSources。规则卡先 preview_rule_card 试算。' +
      (readOnly ? '' : '确认后携带 previewId 调用 apply_rule_card。'),
    scene: '指定 focusTokenId 读取附近可交互对象，用 manage_party 核对分队和当前场景。',
  }[profile];
  return `RPGmap ${profile} 工具组${readOnly ? '（只读，仅限查询、预览与纯掷骰）' : ''}。先用 get_map_state 确认场景。${purpose}`;
}
