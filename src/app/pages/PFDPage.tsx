/**
 * PFDPage
 *
 * Reads the `:modalityId` route param, looks up the modality definition,
 * and renders <PFDHost />. One file replaces v1's six near-duplicate
 * SliderPFD/KeypadPFD/SpeechPFD/... pages.
 */

import React from 'react';
import { Navigate, useParams } from 'react-router';
import { PFDHost } from '../components/pfd/PFDHost';
import { getModality } from '../components/pfd/modalities';

export const PFDPage: React.FC = () => {
  const { modalityId } = useParams();
  const modality = getModality(modalityId);

  if (!modality) return <Navigate to="/" replace />;

  return <PFDHost modality={modality} />;
};
