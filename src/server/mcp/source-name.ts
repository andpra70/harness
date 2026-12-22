export function isExcludedName(name: string) {
  return (name.startsWith('.') && name !== '.gitignore') || name === 'node_modules'
}
