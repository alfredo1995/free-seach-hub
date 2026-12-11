import { z } from 'zod';

export const feedbackStatus = z.enum(['accepted', 'rejected', 'duplicate', 'stale', 'irrelevant', 'unavailable', 'converted']);
export type FeedbackStatus = z.infer<typeof feedbackStatus>;
export type QualityDimension = 'relevance' | 'availability' | 'activity' | 'content' | 'freshness' | 'acceptance' | 'uniqueness' | 'stability';
export type QualityWeights = Partial<Record<QualityDimension, number>>;
export const qualityWeights = z.object({
  relevance: z.number().min(0).max(100).optional(),
  availability: z.number().min(0).max(100).optional(),
  activity: z.number().min(0).max(100).optional(),
  content: z.number().min(0).max(100).optional(),
  freshness: z.number().min(0).max(100).optional(),
  acceptance: z.number().min(0).max(100).optional(),
  uniqueness: z.number().min(0).max(100).optional(),
  stability: z.number().min(0).max(100).optional(),
}).strict();

export const feedbackAccepted = (status: FeedbackStatus) => status === 'accepted' || status === 'converted';

interface Evidence {
  score: number;
  lastChecked?: string;
  lastChanged?: string;
  monitoringError?: string;
  checks?: number;
  successfulChecks?: number;
  changes?: number;
  contentLength?: number;
  consecutiveFailures?: number;
}

const defaultWeights: Record<QualityDimension, number> = {
  relevance: 32, availability: 12, activity: 5, content: 6, freshness: 8, acceptance: 25, uniqueness: 5, stability: 7,
};
const day = 86400000;

export function scoreSource(evidence: Evidence, feedback: FeedbackStatus[], weights: QualityWeights = {}, now = Date.now()) {
  const reasons: Array<{ dimension: QualityDimension; value: number; detail: string }> = [];
  function add(dimension: QualityDimension, value: number, detail: string) {
    reasons.push({ dimension, value: Math.round(Math.max(0, Math.min(1, value)) * 100), detail });
  }
  add('relevance', evidence.score, 'Correspondência com os termos do projeto');
  if (evidence.lastChecked) add('availability', evidence.monitoringError ? 0 : 1,
    evidence.monitoringError ? 'Falha na última verificação' : 'Página acessível na última verificação');
  if (evidence.checks && evidence.checks > 1) {
    add('stability', (evidence.successfulChecks ?? 0) / evidence.checks, `${evidence.successfulChecks ?? 0}/${evidence.checks} verificações concluídas`);
    add('activity', (evidence.changes ?? 0) / (evidence.checks - 1), `${evidence.changes ?? 0} mudanças detectadas entre verificações`);
  }
  if (evidence.lastChanged && evidence.changes) add('freshness',
    1 - (now - Date.parse(evidence.lastChanged)) / (30 * day), 'Tempo desde a última mudança observada');
  if (evidence.contentLength !== undefined) add('content', evidence.contentLength / 1000, 'Volume do texto extraído na última verificação');
  if (feedback.length) {
    const accepted = feedback.filter(feedbackAccepted).length;
    const duplicates = feedback.filter(status => status === 'duplicate').length;
    add('acceptance', accepted / feedback.length, `${accepted}/${feedback.length} avaliações aproveitadas`);
    add('uniqueness', 1 - duplicates / feedback.length, `${duplicates} avaliações de duplicidade`);
  }
  const total = reasons.reduce((sum, reason) => sum + (weights[reason.dimension] ?? defaultWeights[reason.dimension]), 0);
  const score = total ? Math.round(reasons.reduce((sum, row) =>
    sum + row.value * (weights[row.dimension] ?? defaultWeights[row.dimension]), 0) / total) : Math.round(evidence.score * 100);
  const classification = score >= 90 ? 'excellent' : score >= 70 ? 'relevant' : score >= 50 ? 'potential' : score >= 30 ? 'low' : 'unproductive';
  return { score, classification, reasons };
}

export function monitoringMinutes(evidence: Evidence, score: number, adaptive: boolean, configured?: number) {
  if (evidence.monitoringError) return Math.min(1440, 60 * 2 ** Math.min(5, Math.max(0, (evidence.consecutiveFailures ?? 1) - 1)));
  if (!adaptive || (evidence.checks ?? 0) < 3) return configured ?? 1440;
  const interval = score >= 90 ? 15 : score >= 70 ? 30 : score >= 50 ? 120 : score >= 30 ? 360 : 1440;
  return Math.max(configured ?? 15, interval);
}
