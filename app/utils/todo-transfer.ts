/** 只在打开转交选择器时取工序候选人，其他待办沿用原有主数据。 */
export async function todoTransferIds(todo: { id: string; refType: string }, users: { id: string }[], self?: string) {
  const ids = todo.refType === 'step' || todo.refType === 'part'
    ? await clientRequest(`/api/todos/${encodeURIComponent(todo.id)}/targets`)
    : users.map(u => u.id)
  const available = new Set(ids)
  return users.filter(u => u.id !== self && available.has(u.id)).map(u => u.id)
}
