// Keep authored secrets out of the downloadable map and client bundle.
export function seedSceneTriggers(scene) {
  if (scene.triggers !== undefined || scene.mapPackage?.version !== '1.0.0') return;
  const add = (id, name, coords, mode, ...effects) => {
    const [x1, y1, x2, y2] = coords;
    (scene.triggers ||= []).push({ id, name, rect: { x1, y1, x2, y2 }, mode, enabled: true, effects, fired: [] });
  };
  const note = text => ({ type: 'handout', text });
  const cue = cue => ({ type: 'sound', cue });
  const unlock = featureId => ({ type: 'door', featureId, open: true, locked: false });
  switch (scene.mapPackage?.id) {
    case 'harbor-warehouse':
      add('south-dock', '栈桥绊铃', [43.5, 27, 48, 31.5], 'party',
        cue('alarm'), note('踩松的木板扯动了一线铜铃。仓库里传来靴子踏上木梯的声音。'));
      break;
    case 'mountain-pass-fort':
      add('bridge-warning', '桥头警戒线', [28.5, 13.5, 31.5, 18], 'once',
        note('铁闸后悬着一截断链。拉紧的钢索沿崖壁通向东南角的绞盘。'));
      add('winch', '绞盘踏杆', [52.5, 30, 55.5, 33], 'once',
        unlock('fort-portcullis'), cue('chime'), note('绞盘的配重落下，山道上的铁闸升起。'));
      break;
    case 'underground-temple':
      add('pressure-plate', '石板暗箭', [18, 19.5, 21, 22.5], 'token',
        { type: 'damage', amount: 6, save: '反射', dc: 13 },
        note('石缝中射出一排短箭。箭槽边刻着半枚太阳，缺口朝东。'));
      add('sun-dial', '东殿日轮', [43.5, 19.5, 46.5, 22.5], 'once',
        unlock('temple-veil'), cue('chime'), note('日轮缓缓转动，北廊的浮雕向墙内退去，露出暗道。'));
      break;
  }
}
