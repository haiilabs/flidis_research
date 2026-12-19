/**
 * ScenariosPage smoke + minimal-behaviour test. Verifies an empty
 * builder-owned scenario catalog and the structured scenario builder flow.
 */

import React from 'react';
import { render, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it } from 'vitest';

import { ScenariosPage } from './ScenariosPage';
import { DB } from '../utils/db';

function freshDbName(label: string): string {
  return `flidis-scenarios-test-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function renderPage() {
  return render(
    <MemoryRouter>
      <ScenariosPage />
    </MemoryRouter>,
  );
}

function clickButton(container: HTMLElement, label: RegExp): void {
  const button = Array.from(container.querySelectorAll('button'))
    .find(b => label.test(b.textContent ?? '')) as HTMLButtonElement | undefined;
  expect(button).toBeDefined();
  fireEvent.click(button!);
}

describe('ScenariosPage', () => {
  beforeEach(async () => {
    await DB._resetForTests({ name: freshDbName('page') });
  });

  it('starts with an empty builder-owned scenario catalog', async () => {
    const { container } = renderPage();
    await waitFor(() => {
      expect(container.textContent).toContain('0 saved');
      expect(container.textContent).toContain('No scenarios yet');
    });
  });

  it('clicking New opens an editable draft + Save persists', async () => {
    const { container } = renderPage();
    await waitFor(() => expect(container.textContent).toContain('0 saved'));

    clickButton(container, /^\s*New\s*$/i);

    await waitFor(() => {
      expect(container.querySelector('input[aria-label="name"]')).not.toBeNull();
    });

    const nameInput = container.querySelector('input[aria-label="name"]') as HTMLInputElement;
    expect(nameInput.value).toBe('New scenario');
    fireEvent.change(nameInput, { target: { value: 'Custom test scenario' } });

    const saveBtn = container.querySelector('button[type="submit"]') as HTMLButtonElement;
    fireEvent.click(saveBtn);

    await waitFor(async () => {
      const rows = await DB.listScenarios();
      const saved = rows.find(r => r.params.name === 'Custom test scenario');
      expect(saved).toBeDefined();
      expect(saved!.params.events.some(event => event.action === 'set_sensitivity')).toBe(true);
    });
  });

  it('renders a compiled timeline preview instead of editable raw events JSON', async () => {
    const { container } = renderPage();
    await waitFor(() => expect(container.textContent).toContain('0 saved'));

    clickButton(container, /^\s*New\s*$/i);

    await waitFor(() => {
      const timelineTab = Array.from(container.querySelectorAll('button'))
        .find(b => b.textContent?.trim() === 'Timeline');
      expect(timelineTab).toBeDefined();
    });
    clickButton(container, /^Timeline$/);

    await waitFor(() => {
      expect(container.textContent).toContain('Compiled timeline');
      expect(container.textContent).toContain('set_instruction');
      expect(container.querySelector('textarea[aria-label="events"]')).toBeNull();
    });
  });

  it('starts new scenarios from the FLIDIS measurement template', async () => {
    const { container } = renderPage();
    await waitFor(() => expect(container.textContent).toContain('0 saved'));

    clickButton(container, /^\s*New\s*$/i);

    const saveBtn = container.querySelector('button[type="submit"]') as HTMLButtonElement;
    fireEvent.click(saveBtn);

    await waitFor(async () => {
      const rows = await DB.listScenarios();
      const saved = rows.find(r => r.params.name === 'New scenario');
      expect(saved).toBeDefined();
      expect(saved!.params.scenarioType).toBe('experiment');
      expect(saved!.params.task_duration).toBe(180);
      expect(saved!.params.requireParticipantId).toBe(true);
      expect(saved!.params.callOuts.map(c => c.time)).toEqual([30, 80, 130]);
      expect(saved!.params.callOuts.map(c => c.duration)).toEqual([45, 45, 45]);
      expect(saved!.params.callOuts.map(c => c.param)).toEqual(['IAS', 'ALT', 'HDG']);
    });
  });

  it('Callouts tab edits draft.callOuts on Add + per-row patch', async () => {
    const { container } = renderPage();
    await waitFor(() => expect(container.textContent).toContain('0 saved'));

    clickButton(container, /^\s*New\s*$/i);

    await waitFor(() => {
      const calloutsTab = Array.from(container.querySelectorAll('button'))
        .find(b => b.textContent?.trim().startsWith('Callouts'));
      expect(calloutsTab).toBeDefined();
    });
    clickButton(container, /^Callouts/);

    const addBtn = Array.from(container.querySelectorAll('button'))
      .find(b => /Add callout/i.test(b.textContent ?? '')) as HTMLButtonElement;
    expect(addBtn).toBeDefined();
    fireEvent.click(addBtn);

    await waitFor(() => {
      expect(container.querySelector('input[aria-label="callout-id"]')).not.toBeNull();
    });
    const valueInput = container.querySelector('input[aria-label="callout-value"]') as HTMLInputElement;
    fireEvent.change(valueInput, { target: { value: '12000' } });
    expect(valueInput.value).toBe('12000');
  });

});
