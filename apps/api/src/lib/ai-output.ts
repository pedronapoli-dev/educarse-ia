import {
  BLOOM_LEVELS, EXERCISE_OPTION_KEYS, EXERCISE_TYPES, PRIORITIES, SCAFFOLDING_LEVELS, SESSION_TYPES,
} from '@educarseia/types'
import type {
  ExerciseOption, ExerciseOptionKey, ExerciseType, ScheduleDay, ScheduleWeek,
} from '@educarseia/types'
import { AiResponseError } from './ai-response-error'

// Runtime checks for the model's JSON, run before anything is saved. Fields the UI
// needs are required and a missing one fails the whole response (502); optional
// pedagogical fields with a wrong shape are dropped instead of failing a paid call.

const MAX_SESSION_MINUTES  = 12 * 60   // same ceiling as hours_per_day in POST /api/plans
const MAX_PLAN_TITLE_CHARS = 200
const MIN_EXERCISE_OPTIONS = 2

type JsonObject = Record<string, unknown>

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0

const isOneOf = <T extends string>(allowed: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (allowed as readonly string[]).includes(value)

const invalidOutput = (path: string, reason: string): AiResponseError => {
  console.warn(`[AI] invalid output — ${path}: ${reason}`)
  return new AiResponseError('invalid', null)
}

const parseJson = (raw: string, path: string): unknown => {
  try { return JSON.parse(raw) }
  catch { throw invalidOutput(path, 'not valid JSON') }
}

const readList = (value: unknown, path: string, maxItems: number): unknown[] => {
  if (!Array.isArray(value)) throw invalidOutput(path, 'is not a list')
  if (value.length === 0) throw invalidOutput(path, 'is empty')
  if (value.length > maxItems) throw invalidOutput(path, `has ${value.length} items, at most ${maxItems} allowed`)
  return value
}

const readObject = (value: unknown, path: string): JsonObject => {
  if (!isObject(value)) throw invalidOutput(path, 'is not an object')
  return value
}

const readText = (value: unknown, path: string): string => {
  if (!isNonEmptyString(value)) throw invalidOutput(path, 'is missing or empty')
  return value.trim()
}

const optionalText = (value: unknown): string | undefined =>
  isNonEmptyString(value) ? value.trim() : undefined

// ── Plan ──────────────────────────────────────────────────────────────────────

export interface GeneratedPlan {
  title:       string
  total_weeks: number
  schedule:    ScheduleWeek[]
}

export interface PlanOutputLimits {
  maxWeeks:       number
  maxDaysPerWeek: number
}

const readDay = (value: unknown, dayIndex: number, path: string): ScheduleDay => {
  const day = readObject(value, path)
  const topic = readText(day.topic, `${path}.topic`)

  const duration = day.duration_minutes
  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0 || duration > MAX_SESSION_MINUTES)
    throw invalidOutput(`${path}.duration_minutes`, `must be a number between 1 and ${MAX_SESSION_MINUTES}`)
  if (!isOneOf(SESSION_TYPES, day.type)) throw invalidOutput(`${path}.type`, 'is not a known session type')
  if (!isOneOf(PRIORITIES, day.priority)) throw invalidOutput(`${path}.priority`, 'is not a known priority')

  const tip             = optionalText(day.tip)
  const masteryCriteria = optionalText(day.mastery_criteria)
  const realContext     = optionalText(day.real_context)
  const reviewOf = Array.isArray(day.review_of) && day.review_of.every(isNonEmptyString) ? day.review_of : undefined

  return {
    day:              dayIndex + 1,
    topic,
    duration_minutes: Math.round(duration),
    type:             day.type,
    priority:         day.priority,
    completed:        false,
    ...(tip !== undefined && { tip }),
    ...(isOneOf(BLOOM_LEVELS, day.bloom_level) && { bloom_level: day.bloom_level }),
    ...(masteryCriteria !== undefined && { mastery_criteria: masteryCriteria }),
    ...(reviewOf !== undefined && { review_of: reviewOf }),
    ...(isOneOf(SCAFFOLDING_LEVELS, day.scaffolding_level) && { scaffolding_level: day.scaffolding_level }),
    ...(typeof day.autonomous === 'boolean' && { autonomous: day.autonomous }),
    ...(realContext !== undefined && { real_context: realContext }),
  }
}

const readWeek = (value: unknown, weekIndex: number, path: string, limits: PlanOutputLimits): ScheduleWeek => {
  const week = readObject(value, path)
  const focus = readText(week.focus, `${path}.focus`)
  const days = readList(week.days, `${path}.days`, limits.maxDaysPerWeek)
    .map((day, dayIndex) => readDay(day, dayIndex, `${path}.days[${dayIndex}]`))

  const module   = optionalText(week.module)
  const zdpFocus = optionalText(week.zdp_focus)

  return {
    week: weekIndex + 1,
    focus,
    days,
    ...(module !== undefined && { module }),
    ...(isOneOf(SCAFFOLDING_LEVELS, week.scaffolding_level) && { scaffolding_level: week.scaffolding_level }),
    ...(zdpFocus !== undefined && { zdp_focus: zdpFocus }),
  }
}

// Weeks and days are renumbered from 1 (the model sometimes repeats numbers) and
// total_weeks comes from the schedule itself, not from what the model claims.
export const parseGeneratedPlan = (raw: string, limits: PlanOutputLimits): GeneratedPlan => {
  const plan = readObject(parseJson(raw, 'plan'), 'plan')
  const title = readText(plan.title, 'plan.title').slice(0, MAX_PLAN_TITLE_CHARS)
  const schedule = readList(plan.schedule, 'plan.schedule', limits.maxWeeks)
    .map((week, weekIndex) => readWeek(week, weekIndex, `plan.schedule[${weekIndex}]`, limits))

  return { title, total_weeks: schedule.length, schedule }
}

// ── Exercises ─────────────────────────────────────────────────────────────────

export interface GeneratedExercise {
  question:        string
  options:         ExerciseOption[]
  answer:          ExerciseOptionKey | ''
  explanation:     string
  type:            ExerciseType
  scaffolded_hint: string | null
}

export interface ExerciseOutputLimits {
  maxCount: number
}

// Schemas sent to the API so the reply is always valid JSON in this shape. They cannot express
// counts or cross-field rules (answer among the options), so the parsers below still check them.
const objectSchema = (properties: Record<string, unknown>) => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
})

const listSchema = (items: unknown) => ({ type: 'array', items })

export const EXERCISES_SCHEMA = objectSchema({
  exercises: listSchema(objectSchema({
    type:            { type: 'string', enum: EXERCISE_TYPES },
    question:        { type: 'string' },
    options:         listSchema(objectSchema({ key: { type: 'string', enum: EXERCISE_OPTION_KEYS }, text: { type: 'string' } })),
    answer:          { type: 'string', enum: [...EXERCISE_OPTION_KEYS, ''] },
    explanation:     { type: 'string' },
    scaffolded_hint: { type: 'string' },
  })),
})

export const EXERCISE_REVIEW_SCHEMA = objectSchema({
  verdicts: listSchema(objectSchema({
    index:   { type: 'integer' },
    approve: { type: 'boolean' },
    reason:  { type: 'string' },
  })),
})

// The API does not guarantee the capitalization of enum values.
const lowerCased = (value: unknown): unknown => typeof value === 'string' ? value.toLowerCase() : value

const readOptions = (value: unknown, path: string): ExerciseOption[] => {
  const options = readList(value, path, EXERCISE_OPTION_KEYS.length).map((item, optionIndex): ExerciseOption => {
    const option = readObject(item, `${path}[${optionIndex}]`)
    const key = lowerCased(option.key)
    if (!isOneOf(EXERCISE_OPTION_KEYS, key)) throw invalidOutput(`${path}[${optionIndex}].key`, 'must be a, b, c or d')
    return { key, text: readText(option.text, `${path}[${optionIndex}].text`) }
  })
  if (options.length < MIN_EXERCISE_OPTIONS) throw invalidOutput(path, `needs at least ${MIN_EXERCISE_OPTIONS} options`)
  if (new Set(options.map(option => option.key)).size !== options.length) throw invalidOutput(path, 'repeats a key')
  return options
}

const hasNoOptions = (value: unknown): boolean =>
  value === null || value === undefined || (Array.isArray(value) && value.length === 0)

const readExercise = (value: unknown, path: string): GeneratedExercise => {
  const exercise = readObject(value, path)
  const question = readText(exercise.question, `${path}.question`)
  const explanation = optionalText(exercise.explanation) ?? ''
  const scaffoldedHint = optionalText(exercise.scaffolded_hint) ?? null
  const type = lowerCased(exercise.type)

  // Metacognitive questions are open by design: no options and no answer key.
  if (type === 'metacognitiva' && hasNoOptions(exercise.options)) {
    return { question, options: [], answer: '', explanation, type: 'metacognitiva', scaffolded_hint: scaffoldedHint }
  }

  const options = readOptions(exercise.options, `${path}.options`)
  const answerOption = options.find(option => option.key === lowerCased(exercise.answer))
  if (!answerOption) throw invalidOutput(`${path}.answer`, 'is not one of the options')

  return {
    question,
    options,
    answer:          answerOption.key,
    explanation,
    type:            isOneOf(EXERCISE_TYPES, type) ? type : 'conceitual',
    scaffolded_hint: scaffoldedHint,
  }
}

export const parseGeneratedExercises = (raw: string, limits: ExerciseOutputLimits): GeneratedExercise[] =>
  readList(readObject(parseJson(raw, 'exercises'), 'response').exercises, 'exercises', limits.maxCount)
    .map((exercise, exerciseIndex) => readExercise(exercise, `exercises[${exerciseIndex}]`))

// ── Exercise review ───────────────────────────────────────────────────────────

export interface ExerciseReviewVerdict {
  index:   number
  approve: boolean
  reason:  string | null
}

// One verdict per generated question, exactly: a missing or repeated one would let an
// unreviewed question through or drop a good one by accident.
export const parseExerciseReview = (raw: string, questionCount: number): ExerciseReviewVerdict[] => {
  const verdicts = readList(readObject(parseJson(raw, 'review'), 'response').verdicts, 'review', questionCount).map((item, position): ExerciseReviewVerdict => {
    const verdict = readObject(item, `review[${position}]`)
    const { index } = verdict
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= questionCount)
      throw invalidOutput(`review[${position}].index`, `must be an integer from 0 to ${questionCount - 1}`)
    if (typeof verdict.approve !== 'boolean') throw invalidOutput(`review[${position}].approve`, 'must be true or false')
    return { index, approve: verdict.approve, reason: optionalText(verdict.reason) ?? null }
  })
  if (new Set(verdicts.map(verdict => verdict.index)).size !== questionCount)
    throw invalidOutput('review', `needs exactly one verdict for each of the ${questionCount} questions`)
  return verdicts.sort((first, second) => first.index - second.index)
}
