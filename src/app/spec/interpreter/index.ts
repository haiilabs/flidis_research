/**
 * Public interpreter API. See [docs/interpreter.md](../../../../docs/platform/reference/interpreter.md)
 * for the contract and worked examples.
 */

export { createExecution, UnsupportedPatternKindError } from './execution';
export { UnsupportedOperatorError } from './cursor';
export { useInterpreter } from './react';
export type { UseInterpreterOptions, UseInterpreterResult } from './react';
export { ExecutionLogPanel, logToJson, logToCsv } from './ExecutionLogPanel';
export type { ExecutionLogPanelProps, ExecutionLogPanelVariant } from './ExecutionLogPanel';
export {
  JOYSTICK_KEYPAD_STRATEGY,
  TOUCH_KEYPAD_STRATEGY,
} from './keypadAtomStrategy';
export type { KeypadAtomStrategy, KeypadAtomStrategyId, KeypadInputMode } from './keypadAtomStrategy';

export type {
  AtomEvent,
  CursorFrame,
  Execution,
  ExecutionOptions,
  ExecutionPhase,
  ExecutionState,
  FireResult,
  LifecycleEvent,
  LifecycleKind,
  AccumulatorState,
  Unsubscribe,
} from './types';

export type { LogEntry, LogEntryKind } from './log';
