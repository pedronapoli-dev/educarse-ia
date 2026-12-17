import type { Exercise, StudentExercise } from '@educarseia/types'

// The answer key goes out only for exercises the student has already answered.
export const toStudentExercise = ({ answer, explanation, user_answer, answered_at, ...question }: Exercise): StudentExercise =>
  user_answer && answered_at
    ? { ...question, answer, explanation, user_answer, answered_at }
    : { ...question, user_answer: null, answered_at: null }
