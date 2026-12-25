import type { ReviewChoice } from '@place/contracts/transfers'
import type { DisplayChange } from '../../application/personal-import.js'

function render(value: string) {
  return JSON.stringify(value).replace(/[\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, ' ')
}

function selection(value: string, count: number): ReviewChoice[] | undefined {
  if (value === 'all' || value === 'none') return Array(count).fill(value === 'all' ? 'overwrite' : 'ignore')
  const result = Array<ReviewChoice>(count).fill('ignore')
  for (const part of value.split(',')) {
    const range = /^(\d+)(?:-(\d+))?$/u.exec(part.trim())
    if (!range) return
    const start = Number(range[1])
    const end = Number(range[2] ?? range[1])
    if (start < 1 || end < start || end > count) return
    result.fill('overwrite', start - 1, end)
  }
  return result
}

export async function reviewChanges(
  changes: readonly DisplayChange[],
  ask: (question: string) => Promise<string>,
  write: (message: string) => void,
): Promise<ReviewChoice[] | undefined> {
  const labels = { name: '장소명', note: '메모', comment: '댓글' }
  for (const [i, c] of changes.entries()) {
    const before = c.before === null ? '없음' : render(c.before)
    const after = c.after === null ? '가져온 값 없음 (덮어쓰면 삭제)' : render(c.after)
    write(`${i + 1}. ${render(c.list)} / ${render(c.place)} · ${labels[c.field]}  ${before} → ${after}\n`)
  }
  for (;;) {
    const value = (await ask('덮어쓸 번호를 입력하세요 (예 1,3-5). 나머지는 무시합니다. all 전체 덮어쓰기 / none 전체 무시 / q 취소 > ')).trim()
    if (value === 'q') return
    const choices = selection(value, changes.length)
    if (choices) return choices
    write('표시된 번호 또는 all, none, q 중 하나를 입력하세요.\n')
  }
}
