export const mcpProfiles = Object.freeze({ all: '全部', play: '跑团常用', rules: '规则与角色', scene: '场景管理' });

export function mcpEndpoint(base, profile) {
  const url = new URL(base);
  if (profile === 'all' || !Object.hasOwn(mcpProfiles, profile)) url.searchParams.delete('profile');
  else url.searchParams.set('profile', profile);
  return url.href;
}
