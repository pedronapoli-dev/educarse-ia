// ============================================================
// @educarseia/types
// Fonte única de verdade para tipos compartilhados entre
// apps/web (Next.js) e apps/api (Fastify).
//
// Frontend:  import type { Plan } from '@/types'
// Backend:   import type { Plan } from '@educarseia/types'
// ============================================================

export type UserPlan = 'free' | 'basic' | 'pro' | 'max' | 'beta'

export interface PlanLimits {
  maxPlans:       number | null  // null = ilimitado
  maxApiCallsPerMonth: number | null  // null = ilimitado
}

export const PLAN_LIMITS: Record<UserPlan, PlanLimits> = {
  free:  { maxPlans: 2,    maxApiCallsPerMonth: 10  },
  basic: { maxPlans: 10,   maxApiCallsPerMonth: 30  },
  pro:   { maxPlans: null, maxApiCallsPerMonth: 100 },
  max:   { maxPlans: null, maxApiCallsPerMonth: null },
  beta:  { maxPlans: null, maxApiCallsPerMonth: 100 },
}

export interface User {
  id:                     string
  email:                  string
  full_name?:             string | null
  university?:            string | null
  course?:                string | null
  semester?:              number | null
  plan:                   UserPlan
  plans_count:            number
  api_calls_this_month:   number
  api_calls_reset_at?:    string | null
  stripe_customer_id?:    string | null
  created_at:             string
  updated_at:             string
}

export type SubjectSourceType = 'pdf' | 'text' | 'manual'

export interface Subject {
  id:                  string
  user_id:             string
  name:                string
  code?:               string | null
  course?:             string | null
  university?:         string | null
  credits?:            number | null
  workload_hours?:     number | null
  description?:        string | null
  topics:              string[]
  bibliography:        string[]
  prerequisites:       string[]
  raw_text?:           string | null
  source_type:         SubjectSourceType
  created_at:          string
}

// ─── Deterministic extraction types ──────────────────────────────────────────

/** Confidence level assigned by the rule-based extractor per field. */
export type ExtractionConfidence = 'high' | 'medium' | 'low' | 'missing'

/**
 * Result of the deterministic ementa parser — partially filled.
 * Fields absent here are missing from the document or below confidence threshold.
 * Claude receives this to: (1) fill gaps, (2) add pedagogical analysis.
 */
export interface PartialParsedSubject {
  name?:           string
  code?:           string
  course?:         string
  university?:     string
  credits?:        number
  workload_hours?: number
  description?:    string
  topics?:         string[]
  bibliography?:   string[]
  prerequisites?:  string[]
  /** Confidence per field — Claude ignores 'high' fields, focuses on the rest */
  _confidence:     Partial<Record<string, ExtractionConfidence>>
  /** Raw section text by section name — fed to Claude for gap-filling */
  _rawSections:    Record<string, string>
}

export interface ParsedSubject {
  name:               string
  code:               string | null
  course:             string | null
  university:         string | null
  credits:            number | null
  workload_hours:     number | null
  description:        string
  topics:             string[]
  bibliography:       string[]
  prerequisites:      string[]
  // Pedagogical enrichments (optional — populated when AI can infer)
  difficulty_level?:   'acessível' | 'desafiador' | 'avançado'
  zdp_entry_point?:    string                    // Knowledge required before starting
  topic_dependencies?: Record<string, string[]>  // topic → its internal prerequisites
}

/** Tamanho máximo do texto colado na criação de uma ementa (cerca de 70 páginas, cabe um ementário). */
export const MAX_SUBJECT_TEXT_CHARS = 200_000

// ─── Limites de entrada ──────────────────────────────────────────────────────
// Todo texto enviado pelo cliente que chega a um prompt tem teto: sem ele, uma
// requisição de 1 MB vira uma chamada de IA cara.

/** Rótulo de uma linha: tópico, nome de disciplina, curso, bloqueio anterior. */
export const MAX_LABEL_CHARS = 300

/** Texto livre do aluno: contexto de aplicação, dificuldades, critério de domínio. */
export const MAX_FREE_TEXT_CHARS = 2_000

/** Tópicos numa requisição. Um plano tem até 12 semanas × 7 dias de sessões. */
export const MAX_TOPICS_PER_REQUEST = 100

/** Bloqueios anteriores informados no perfil do aluno. */
export const MAX_PREVIOUS_BLOCKS = 20

// ─── Ementário (documento com várias disciplinas) ────────────────────────────

/** Teto de disciplinas de um ementário processadas pela IA em um único plano de estudos. */
export const MAX_EMENTARIO_SELECTION = 5

/** Tamanho máximo do trecho de uma disciplina enviado para a completude por IA. */
export const MAX_EMENTARIO_ENTRY_CHARS = 12_000

/** Disciplina identificada sem IA. `source_text` volta à API quando o aluno a escolhe. */
export interface EmentarioEntry {
  index:          number
  name:           string
  code:           string | null
  workload_hours: number | null
  source_text:    string
}

// ── Pedagogical progression types ────────────────────────────────────────────

// Scaffolding level: support intensity that should DECREASE over plan duration
// The arrays are the runtime source for checking the model's output (apps/api/src/lib/ai-output.ts).
export const SCAFFOLDING_LEVELS = ['alto', 'medio', 'baixo'] as const
export type ScaffoldingLevel = typeof SCAFFOLDING_LEVELS[number]

export const SESSION_TYPES = ['teoria', 'exercicio', 'revisao'] as const
export type SessionType = typeof SESSION_TYPES[number]

export const PRIORITIES = ['alta', 'media', 'baixa'] as const
export type Priority = typeof PRIORITIES[number]

export type PlanStatus  = 'active' | 'completed' | 'archived'

export const BLOOM_LEVELS = ['lembrar', 'entender', 'aplicar', 'analisar', 'avaliar', 'criar'] as const
export type BloomLevel = typeof BLOOM_LEVELS[number]

export interface ScheduleDay {
  day:                number
  topic:              string
  duration_minutes:   number
  type:               SessionType
  priority:           Priority
  completed:          boolean
  tip?:               string
  bloom_level?:       BloomLevel       // Bloom cognitive level targeted by this session
  mastery_criteria?:  string           // Observable criterion to confirm mastery before advancing
  review_of?:         string[]         // Topics reviewed (populated when type === 'revisao')
  scaffolding_level?: ScaffoldingLevel // Support intensity: 'alto' early → 'baixo' late in plan
  autonomous?:        boolean          // true = no-AI session (strengthens metacognition)
  real_context?:      string           // Connection to student's real-life goal (Freire/Darcy)
}

export interface ScheduleWeek {
  week:              number
  focus:             string
  days:              ScheduleDay[]
  module?:           string            // Instructional phase, e.g. "Fundamentos" / "Aprofundamento"
  scaffolding_level?: ScaffoldingLevel // Week-level scaffolding (decreases over plan)
  zdp_focus?:        string            // What ZDP gap this week bridges
}

export interface Plan {
  id:            string
  user_id:       string
  subject_id:    string
  title:         string
  status:        PlanStatus
  hours_per_day: number
  days_per_week: number
  exam_date?:    string | null
  total_weeks:   number
  schedule:      ScheduleWeek[]
  progress:              number
  application_context?:  string | null
  created_at:            string
  updated_at:            string
  subjects?:             Subject
}

export interface CreatePlanInput {
  subject_id:    string
  hours_per_day: number
  days_per_week: number
  exam_date?:    string
  course?:       string
  // Student profile for ZDP-calibrated plan generation
  student_profile?: StudentProfile
}

// ── Student diagnostic types ──────────────────────────────────────────────────

export const LEARNING_FORMATS = ['videos', 'leitura', 'exercicios', 'projetos', 'flashcards', 'podcasts'] as const
export type LearningFormat = typeof LEARNING_FORMATS[number]

export interface StudentProfile {
  prior_knowledge_level:    number            // 0–10 self-assessment
  learning_formats:         LearningFormat[]  // Preferred study formats
  previous_blocks?:         string[]          // What failed in past attempts
  application_context:      string            // Why learning this (real goal)
  weekly_hours_available:   number            // Realistic hours/week
}

export interface DiagnosticResult {
  zdp_entry_point:                string      // Current state → target state gap
  critical_prerequisites:         string[]    // Must be mastered before plan begins
  risk_topics:                    string[]    // Topics likely to create blocks
  estimated_difficulty:           'acessível' | 'desafiador' | 'avançado'
  recommended_scaffolding_start:  ScaffoldingLevel
  recommended_student_level:      StudentLevel
}

// ── Check-in and recalibration types ─────────────────────────────────────────

export type StudentLevel       = 'iniciante' | 'intermediario' | 'avancado'
export type PlanUrgency        = 'baixa' | 'media' | 'alta'
export type PlanPhase          = 'inicial' | 'intermediaria' | 'final'
export type PerformanceTrend   = 'atrasado' | 'no-ritmo' | 'adiantado'
export type RecalibrationAction = 'manter' | 'desacelerar' | 'acelerar' | 'recalibrar'

export interface PlanCheckin {
  week:                      number
  quantitative_progress:     number               // % of sessions completed
  qualitative_progress:      number               // % mastery criteria confirmed
  spaced_reviews_completed:  boolean
  difficulties:              string               // Student-reported obstacles
  performance_trend:         PerformanceTrend
  proposed_action:           RecalibrationAction
  action_rationale:          string               // Human-centered explanation (Freire)
}

export type RecalibrateActionType =
  | 'subdividir_topico' | 'mudar_formato' | 'reduzir_escopo'
  | 'acelerar' | 'reconectar_objetivo' | 'ajustar_scaffolding'

export interface RecalibrateActionItem {
  action_type:  RecalibrateActionType
  target_topic: string
  description:  string
  rationale:    string
}

export type RecalibrateRootCause = 'ZDP violado' | 'carga cognitiva excessiva' | 'motivação' | 'ritmo'

export interface RecalibrateResult {
  diagnosis:              string
  root_cause:             RecalibrateRootCause
  actions:                RecalibrateActionItem[]
  new_scaffolding_level:  ScaffoldingLevel
  topics_to_skip:         string[]
  motivational_message:   string
  revised_timeline:       string | null
}

// ── Exercise types ────────────────────────────────────────────────────────────

export const EXERCISE_TYPES = ['conceitual', 'aplicacao', 'analise', 'metacognitiva'] as const
export type ExerciseType = typeof EXERCISE_TYPES[number]

export const EXERCISE_OPTION_KEYS = ['a', 'b', 'c', 'd'] as const
export type ExerciseOptionKey = typeof EXERCISE_OPTION_KEYS[number]
export type ExerciseOption = { key: ExerciseOptionKey; text: string }

export interface Exercise {
  id:               string
  plan_id:          string
  user_id:          string
  topic:            string
  question:         string
  options:          ExerciseOption[]
  answer:           string
  explanation:      string
  type:             ExerciseType
  scaffolded_hint?: string    // Teacher hint if student is stuck (no answer revealed)
  user_answer?:     string | null
  answered_at?:     string | null
  created_at:       string
}

// The answer key, revealed only after the student's own answer is saved:
// reading it beforehand would turn retrieval practice into recognition.
export type ExerciseAnswerKey = Pick<Exercise, 'answer' | 'explanation'>

type ExerciseQuestion = Omit<Exercise, 'answer' | 'explanation' | 'user_answer' | 'answered_at'>

/** An exercise as the API sends it to the student. */
export type StudentExercise =
  | (ExerciseQuestion & { user_answer: null; answered_at: null })
  | (ExerciseQuestion & ExerciseAnswerKey & { user_answer: string; answered_at: string })

/** PATCH /api/exercises/:id/answer: only the first answer counts, so `user_answer` may differ from the one just sent. */
export interface ExerciseAnswerResult extends ExerciseAnswerKey {
  user_answer: string
  correct:     boolean
}

export interface StudySession {
  id:               string
  user_id:          string
  plan_id:          string
  topic:            string
  week:             number
  day:              number
  duration_actual?: number | null
  completed:        boolean
  notes?:           string | null
  started_at?:      string | null
  completed_at?:    string | null
  created_at:       string
}

export interface ApiError {
  error:        string
  upgrade_url?: string
}

export interface LimitedResponse {
  limited:     true
  upgrade_url: string
  usage:       { used: number; max: number | null; percent: number }
}

export interface UsageWarning {
  warning:     true
  usage:       { used: number; max: number | null; percent: number }
}

export interface CooldownResponse {
  cooldown:  true
  retry_at:  string
  message:   string
}

// ── Router types ──────────────────────────────────────────────────────────────

export type SkillId =
  | 'parse-subject'
  | 'generate-plan'
  | 'generate-exercises'
  | 'diagnose-student'
  | 'checkin'
  | 'recalibrate'

export interface SkillRoute {
  skillId:      SkillId
  systemPrompt: string
  variantName:  string
  rationale:    string   // Why this variant was selected (for logging/debugging)
}

export interface RoutingContext {
  skill:              SkillId
  studentLevel?:      StudentLevel
  urgency?:           PlanUrgency
  planPhase?:         PlanPhase
  performanceTrend?:  PerformanceTrend
}
