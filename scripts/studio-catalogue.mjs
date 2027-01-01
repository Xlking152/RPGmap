// V4.5.1 uses independent editor projects. Keep all older receipts immutable.
export const STUDIO_MAPS = Object.freeze([
  ["m7-layout-capital","0.4.0","北宋兰州城","54bad00f7b73c919f6bbc770d039cf5f059ac62f0f2b6cbbfac2f25d31a25487"],
  ["frontier-tavern-inn","1.3.0","边境酒馆旅店","fee7654a636b5b5ebb56263fd8ec5f3a24dd44667d078caf334a692f924e1655"],
  ["forest-ambush-bridge","1.2.0","林间溪桥伏击战","598c329b61f9cc323de03a7bb772925fb9921171d3279b06a09bfc2c3d1c36b4"],
  ["ancient-ruins-camp","1.2.0","荒野古遗迹营地","49066325704a2b4fa6535b837f0b7b6f446b24b431c2244c2eee08c006ce46f7"],
  ["cave-entrance-dungeon","1.2.0","石砌地牢墓穴","8702fb6730ad223922346df0093100c7b10f541e330fa25e6670b74f4afe8a9e"],
  ["harbor-warehouse","1.2.0","港口仓库","1ad0c8ea5da9b0e43a9eb0e6baac03c7a75ad776e9bc167783a1167533a3d2f9"],
  ["mountain-pass-fort","1.2.0","山隘哨堡","753484874178a1fc0b12a5785a8bcb8e7395ced63c0fbed8535e5fe7fbcd96e7"],
  ["underground-temple","1.2.0","地下神殿","2a57721dfd7c6215fc4650f7d7d48bacfd0cbbd0a3a22f73881d077c9e95c308"],
].map(([id,version,title,fingerprint])=>Object.freeze({
  id, version, fingerprint, filename:id+'-'+version+'.rpgmap', localized:title+'-'+version+'.rpgmap',
})));
