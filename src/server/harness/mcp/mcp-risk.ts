export const commands = { directory: 'pwd', runtime: 'bun --version', sistema: 'uname -sm' }
export function riskOf(name: string) {
  if (name === 'files_read' || name === 'files_list') return 'lettura'
  if (['file_mkdir', 'network_dns', 'web_read', 'site_mirror', 'bash_info', 'system_info'].includes(name))
    return 'pericolosa'
  return 'molto pericolosa'
}
