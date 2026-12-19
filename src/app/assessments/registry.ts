import React from 'react';
import type { AssessmentType } from './types';

import { NasaTlxAssessment } from '../components/assessments/NasaTlxAssessment';
import { SusAssessment }     from '../components/assessments/SusAssessment';
import { FlidisUsabilityAssessment } from '../components/assessments/FlidisUsabilityAssessment';
import { MrqAssessment } from '../components/assessments/MrqAssessment';

export interface AssessmentComponentProps {
  onComplete: (response: unknown, durationMs: number) => void;
}

export interface AssessmentEntry {
  type:        AssessmentType;
  label:       string;
  description: string;
  Component:   React.FC<AssessmentComponentProps>;
}

export const ASSESSMENT_REGISTRY: Record<AssessmentType, AssessmentEntry> = {
  'nasa-tlx': {
    type:        'nasa-tlx',
    label:       'NASA-TLX',
    description: 'NASA Task Load Index — 6 subscales measuring perceived workload',
    Component:   NasaTlxAssessment,
  },
  'sus': {
    type:        'sus',
    label:       'SUS',
    description: 'System Usability Scale — 10 standardised usability questions',
    Component:   SusAssessment,
  },
  'flidis-usability': {
    type:        'flidis-usability',
    label:       'Usability',
    description: 'Per-method usability under load: ease, confidence, use-while-flying, error recovery, speed, notes, ranking',
    Component:   FlidisUsabilityAssessment,
  },
  'mrq': {
    type:        'mrq',
    label:       'MRQ',
    description: 'Multiple Resources Questionnaire — per-resource subjective demand (7-item flight-deck subset)',
    Component:   MrqAssessment,
  },
};
