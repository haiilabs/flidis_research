/**
 * PFDPage routing test: an unknown :modalityId should redirect to "/".
 * Confirms the registry-lookup gate keeps bad URLs from blowing up the host.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { describe, expect, it } from 'vitest';

import { PFDPage } from './PFDPage';
import { MODALITY_REGISTRY } from '../components/pfd/modalities';

describe('PFDPage', () => {
  it('redirects to "/" when the :modalityId is not registered', () => {
    render(
      <MemoryRouter initialEntries={['/pfd/does-not-exist']}>
        <Routes>
          <Route path="/" element={<div>HOME PAGE</div>} />
          <Route path="/pfd/:modalityId" element={<PFDPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText('HOME PAGE')).toBeInTheDocument();
  });

  it('renders PFDHost for every registered modality slug', () => {
    for (const m of MODALITY_REGISTRY) {
      const { unmount } = render(
        <MemoryRouter initialEntries={[`/pfd/${m.id}`]}>
          <Routes>
            <Route path="/pfd/:modalityId" element={<PFDPage />} />
          </Routes>
        </MemoryRouter>,
      );
      // PFDHost always renders a SessionBar with a "Session" label.
      expect(screen.getByText(/Session/i)).toBeInTheDocument();
      unmount();
    }
  });
});
