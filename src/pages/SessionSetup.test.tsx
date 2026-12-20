import 'fake-indexeddb/auto';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import SessionSetup from './SessionSetup';
import { db } from '../offline/db';

function Target() {
  const loc = useLocation();
  return <p data-testid="state">{JSON.stringify((loc.state as { config: unknown }).config)}</p>;
}

async function setup() {
  sessionStorage.clear();
  await Promise.all([db.categories.clear(), db.laws.clear()]);
  await db.categories.bulkPut([{ id: 'c2', name: 'Polizeirecht', sort: 2 }, { id: 'c1', name: 'Strafrecht', sort: 1 }]);
  await db.laws.bulkPut([
    { id: 'l1', category_id: 'c1', short_name: 'StGB', full_name: 'Strafgesetzbuch', status: 'active', sort: 1 },
    { id: 'l2', category_id: 'c1', short_name: 'StPO', full_name: 'Strafprozessordnung', status: 'active', sort: 2 },
    { id: 'l3', category_id: 'c2', short_name: 'PolG', full_name: 'Polizeigesetz', status: 'active', sort: 1 },
    { id: 'l4', category_id: 'c2', short_name: 'Hidden', full_name: 'Hidden', status: 'pending_generation', sort: 2 },
  ]);
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/session/neu']}>
      <Routes>
        <Route path="/session/neu" element={<SessionSetup />} />
        <Route path="/session" element={<Target />} />
      </Routes>
    </MemoryRouter>,
  );
  await screen.findByText('StGB');
  return user;
}

describe('SessionSetup', () => {
  beforeEach(() => { sessionStorage.clear(); });

  it('lists only active laws, categories sorted', async () => {
    await setup();
    expect(screen.queryByText('Hidden')).toBeNull();
    const names = screen.getAllByRole('button', { name: /Strafrecht|Polizeirecht/ }).map(b => b.textContent);
    expect(names).toEqual(['Strafrecht', 'Polizeirecht']);
  });

  it('Start disabled without law; category selects all its laws; single law deselectable', async () => {
    const user = await setup();
    const start = screen.getByRole('button', { name: 'Start' });
    expect(start).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Strafrecht' }));
    expect(screen.getByRole('checkbox', { name: 'StGB' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'StPO' })).toBeChecked();
    expect(start).toBeEnabled();
    await user.click(screen.getByRole('checkbox', { name: 'StPO' }));
    expect(screen.getByRole('checkbox', { name: 'StPO' })).not.toBeChecked();
  });

  it('quick time, format and start navigate with config and persist it', async () => {
    const user = await setup();
    await user.click(screen.getByRole('button', { name: 'Strafrecht' }));
    await user.click(screen.getByRole('checkbox', { name: 'StPO' }));
    await user.click(screen.getByRole('button', { name: '15 Min' }));
    await user.click(screen.getByRole('radio', { name: 'Nur Fälle' }));
    await user.click(screen.getByRole('button', { name: 'Start' }));
    const expected = { lawIds: ['l1'], minutes: 15, format: 'fall' };
    expect(JSON.parse((await screen.findByTestId('state')).textContent!)).toEqual(expected);
    expect(JSON.parse(sessionStorage.getItem('sessionConfig')!)).toEqual(expected);
  });

  it('custom minutes 1-180 else hint and Start disabled', async () => {
    const user = await setup();
    await user.click(screen.getByRole('checkbox', { name: 'PolG' }));
    const input = screen.getByLabelText('Eigene Minuten');
    await user.type(input, '181');
    expect(screen.getByRole('alert')).toHaveTextContent('1 bis 180');
    expect(screen.getByRole('button', { name: 'Start' })).toBeDisabled();
    await user.clear(input);
    await user.type(input, '0');
    expect(screen.getByRole('button', { name: 'Start' })).toBeDisabled();
    await user.clear(input);
    await user.type(input, '45');
    expect(screen.queryByRole('alert')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(JSON.parse(screen.getByTestId('state').textContent!).minutes).toBe(45));
  });

  it('shows hint when no content is loaded yet and updates when sync stores laws', async () => {
    await Promise.all([db.categories.clear(), db.laws.clear()]);
    render(
      <MemoryRouter initialEntries={['/session/neu']}>
        <Routes><Route path="/session/neu" element={<SessionSetup />} /></Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText('Inhalte werden geladen – bitte kurz mit dem Internet verbinden.')).toBeInTheDocument();
    await db.categories.bulkPut([{ id: 'c1', name: 'Strafrecht', sort: 1 }]);
    await db.laws.bulkPut([{ id: 'l1', category_id: 'c1', short_name: 'StGB', full_name: 'Strafgesetzbuch', status: 'active', sort: 1 }]);
    expect(await screen.findByRole('checkbox', { name: 'StGB' })).toBeInTheDocument();
    expect(screen.queryByText(/Inhalte werden geladen/)).toBeNull();
  });
});
