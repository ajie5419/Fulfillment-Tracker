import { z } from 'zod'
import { ISSUE_CATEGORY_TEXT } from './issues'

type Category = keyof typeof ISSUE_CATEGORY_TEXT
export const issueCategory = z.enum(Object.keys(ISSUE_CATEGORY_TEXT) as [Category, ...Category[]], {
  message: '请选择异常分类',
})
