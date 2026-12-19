import { compileScenario, isDisturbancePreset } from './compileScenario';
import type { GeneratedScenario, ScenarioEvent } from './types';

export interface ScenarioValidationIssue {
  path: string;
  message: string;
}

export interface ScenarioValidationResult {
  ok: boolean;
  issues: ScenarioValidationIssue[];
}

const TRACKING_ACTIONS = new Set<string>([
  'show',
  'hide',
  'start',
  'stop',
  'set_auto',
  'set_manual',
  'set_sensitivity',
  'set_disturbance',
]);
const INSTRUCTION_ACTIONS = new Set<string>(['set_instruction']);
const SUPPORTED_TARGETS = new Set(['tracking', 'instruction']);

type CandidateEvent = Partial<ScenarioEvent> & {
  target?: unknown;
  action?: unknown;
  value?: unknown;
  trigger?: unknown;
};

export function prepareScenarioForPersistence(
  scenario: GeneratedScenario,
  authoredEvents?: unknown[],
): GeneratedScenario {
  const baseIssues = validateScenarioShape(scenario);
  const authoredIssues = authoredEvents ? validateScenarioEvents(authoredEvents, 'events') : [];
  const compiledEvents = baseIssues.length === 0 ? compileScenario(scenario) : [];
  const compiledIssues = compiledEvents.length > 0
    ? validateScenarioEvents(compiledEvents, 'compiled events')
    : [];
  const issues = [...baseIssues, ...authoredIssues, ...compiledIssues];

  if (issues.length > 0) {
    throw new Error(formatScenarioValidationIssues(issues));
  }

  return { ...scenario, events: compiledEvents };
}

export function validateScenarioEvents(
  events: unknown[],
  pathPrefix = 'events',
): ScenarioValidationIssue[] {
  const issues: ScenarioValidationIssue[] = [];
  events.forEach((event, index) => {
    const path = `${pathPrefix}[${index}]`;
    validateScenarioEvent(event, path, issues);
  });
  return issues;
}

export function validateScenarioShape(scenario: GeneratedScenario): ScenarioValidationIssue[] {
  const issues: ScenarioValidationIssue[] = [];

  if (!scenario.id?.trim()) issues.push({ path: 'id', message: 'id is required' });
  if (!scenario.name?.trim()) issues.push({ path: 'name', message: 'name is required' });
  if (!Number.isFinite(scenario.task_duration) || scenario.task_duration <= 0) {
    issues.push({ path: 'task_duration', message: 'task_duration must be > 0' });
  }
  if (!Number.isFinite(scenario.sensitivity)) {
    issues.push({ path: 'sensitivity', message: 'sensitivity must be a finite number' });
  }
  if (!scenario.disturbance || !isDisturbancePreset(scenario.disturbance.preset)) {
    issues.push({ path: 'disturbance.preset', message: 'disturbance.preset must be low or high' });
  }
  if (scenario.disturbance?.trialDurationS !== undefined &&
      scenario.disturbance.trialDurationS !== scenario.task_duration) {
    issues.push({
      path: 'disturbance.trialDurationS',
      message: 'disturbance.trialDurationS must match canonical task_duration',
    });
  }
  if (scenario.disturbance?.startTime !== undefined &&
      (!Number.isFinite(scenario.disturbance.startTime) || scenario.disturbance.startTime < 0)) {
    issues.push({ path: 'disturbance.startTime', message: 'disturbance.startTime must be >= 0' });
  }
  if (scenario.primaryTask?.kind === 'regulator' &&
      scenario.disturbance &&
      isDisturbancePreset(scenario.disturbance.preset) &&
      scenario.primaryTask.disturbancePreset !== scenario.disturbance.preset) {
    issues.push({
      path: 'disturbance.preset',
      message: 'disturbance.preset must match primaryTask.disturbancePreset for regulator scenarios',
    });
  }
  scenario.autoSolverWindows?.forEach((window, index) => {
    if (!Number.isFinite(window.startTime) || window.startTime < 0) {
      issues.push({ path: `autoSolverWindows[${index}].startTime`, message: 'startTime must be >= 0' });
    }
    if (!Number.isFinite(window.endTime) || window.endTime < window.startTime) {
      issues.push({ path: `autoSolverWindows[${index}].endTime`, message: 'endTime must be >= startTime' });
    }
  });
  scenario.callOuts?.forEach((callOut, index) => {
    if (!callOut.id?.trim()) issues.push({ path: `callOuts[${index}].id`, message: 'id is required' });
    if (!Number.isFinite(callOut.time) || callOut.time < 0) {
      issues.push({ path: `callOuts[${index}].time`, message: 'time must be >= 0' });
    }
    if (!Number.isFinite(callOut.duration) || callOut.duration < 0) {
      issues.push({ path: `callOuts[${index}].duration`, message: 'duration must be >= 0' });
    }
    if (!callOut.text?.trim()) {
      issues.push({ path: `callOuts[${index}].text`, message: 'text is required' });
    }
  });

  return issues;
}

export function formatScenarioValidationIssues(issues: ScenarioValidationIssue[]): string {
  return issues.map(issue => `${issue.path}: ${issue.message}`).join('; ');
}

function validateScenarioEvent(
  event: unknown,
  path: string,
  issues: ScenarioValidationIssue[],
): void {
  if (!event || typeof event !== 'object') {
    issues.push({ path, message: 'event must be an object' });
    return;
  }

  const candidate = event as CandidateEvent;

  if (!Number.isFinite(candidate.time) || (candidate.time as number) < 0) {
    issues.push({ path: `${path}.time`, message: 'time must be >= 0' });
  }
  if (typeof candidate.target !== 'string' || !SUPPORTED_TARGETS.has(candidate.target)) {
    issues.push({ path: `${path}.target`, message: `unsupported target '${String(candidate.target)}'` });
    return;
  }

  if (candidate.target === 'tracking') validateTrackingEvent(candidate, path, issues);
  if (candidate.target === 'instruction') validateInstructionEvent(candidate, path, issues);
  validateTrigger(candidate, path, issues);
}

function validateTrackingEvent(
  event: CandidateEvent,
  path: string,
  issues: ScenarioValidationIssue[],
): void {
  if (typeof event.action !== 'string' || !TRACKING_ACTIONS.has(event.action)) {
    issues.push({ path: `${path}.action`, message: `unsupported tracking action '${String(event.action)}'` });
    return;
  }
  if (event.action === 'set_sensitivity' && !Number.isFinite(event.value)) {
    issues.push({ path: `${path}.value`, message: 'set_sensitivity value must be a finite number' });
  }
  if (event.action === 'set_disturbance' &&
      event.value !== false &&
      !isDisturbancePreset(event.value)) {
    issues.push({ path: `${path}.value`, message: 'set_disturbance value must be false, low, or high' });
  }
}

function validateInstructionEvent(
  event: CandidateEvent,
  path: string,
  issues: ScenarioValidationIssue[],
): void {
  if (typeof event.action !== 'string' || !INSTRUCTION_ACTIONS.has(event.action)) {
    issues.push({ path: `${path}.action`, message: `unsupported instruction action '${String(event.action)}'` });
    return;
  }
  if (event.value === null || typeof event.value === 'string') return;
  if (!event.value || typeof event.value !== 'object') {
    issues.push({ path: `${path}.value`, message: 'set_instruction value must be null, text, or callout metadata' });
    return;
  }
  const value = event.value as { text?: unknown; audio?: unknown; calloutId?: unknown };
  if (typeof value.text !== 'string' || !value.text.trim()) {
    issues.push({ path: `${path}.value.text`, message: 'callout text is required' });
  }
  if (value.audio !== 'voice' && value.audio !== 'chime' && value.audio !== 'none') {
    issues.push({ path: `${path}.value.audio`, message: 'audio must be voice, chime, or none' });
  }
  if (typeof value.calloutId !== 'string' || !value.calloutId.trim()) {
    issues.push({ path: `${path}.value.calloutId`, message: 'calloutId is required' });
  }
}

function validateTrigger(
  event: CandidateEvent,
  path: string,
  issues: ScenarioValidationIssue[],
): void {
  if (!event.trigger) return;
  if (typeof event.trigger !== 'object') {
    issues.push({ path: `${path}.trigger`, message: 'trigger must be an object' });
    return;
  }
  const trigger = event.trigger as { kind?: unknown; threshold?: unknown; sustainedForS?: unknown };
  if (trigger.kind !== 'rmse_exceeds') {
    issues.push({ path: `${path}.trigger.kind`, message: `unsupported trigger '${String(trigger.kind)}'` });
    return;
  }
  if (!Number.isFinite(trigger.threshold)) {
    issues.push({ path: `${path}.trigger.threshold`, message: 'threshold must be a finite number' });
  }
  if (!Number.isFinite(trigger.sustainedForS) || (trigger.sustainedForS as number) < 0) {
    issues.push({ path: `${path}.trigger.sustainedForS`, message: 'sustainedForS must be >= 0' });
  }
}
