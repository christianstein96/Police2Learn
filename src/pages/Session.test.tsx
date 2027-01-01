import 'fake-indexeddb/auto';
import { act, render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LearnSession from './Session';
import { db } from '../offline/db';
import { queueReport, recordAnswer, syncAll } from '../offline/sync';
import { todayBerlin } from '../learning/leitner';
import { getSessionGuard } from '../lib/sessionGuard';

vi.mock('../lib/supabase', () => ({ supabase: { tag: 'sb' } }));
vi.mock('../offline/sync', () => ({
  recordAnswer: vi.fn(),
  queueReport: vi.fn(),
  syncAll: vi.fn().mockResolvedValue({ ok: true }),
}));

const card = (id: string, over: Record<string, unknown> = {}) => ({
  id, law_id: 'l1', kind: 'wissen' as const, front: `Frage ${id}`, back: `Antwort ${id}`,
  explanation: `Erklärung ${id}`, norm_ref: `§ ${id}`, status: 'active' as const, updated_at: '2026-01-01', ...over,
});

function Summary() {
  const loc = useLocation();
  const r = (loc.state as { result: { reviews: unknown[] } } | null)?.result;
  return <p data-testid="summary">{r ? `reviews:${r.reviews.length}` : 'none'}</p>;
}

function renderSession(state?: unknown) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: '/session', state }]}>
      <Routes>
        <Route path="/session" element={<LearnSession />} />
        <Route path="/session/neu" element={<p>SETUP</p>} />
        <Route path="/auswertung" element={<Summary />} />
      </Routes>
    </MemoryRouter>,
  );
}

const config = { lawIds: ['l1'], minutes: 5, format: 'mix' as const };

async function seed(cards: ReturnType<typeof card>[]) {
  await Promise.all([db.cards.clear(), db.progress.clear()]);
  await db.cards.bulkPut(cards);
}

beforeEach(() => {
  sessionStorage.clear();
  vi.mocked(recordAnswer).mockReset().mockImplementation(async (cardId, known) => ({
    client_id: `r-${cardId}`, card_id: cardId, known, reviewed_at: 'x', box: 1, due_on: 'y',
  }));
  vi.mocked(queueReport).mockReset().mockResolvedValue(undefined);
  vi.mocked(syncAll).mockClear();
});
afterEach(() => { vi.useRealTimers(); });

describe('Session', () => {
  it('redirects to setup without config', async () => {
    renderSession();
    expect(await screen.findByText('SETUP')).toBeInTheDocument();
  });

  it('accepts config from sessionStorage after reload', async () => {
    await seed([card('a')]);
    sessionStorage.setItem('sessionConfig', JSON.stringify(config));
    renderSession();
    expect(await screen.findByText('Frage a')).toBeInTheDocument();
  });

  it('shows front and kind, reveals answer, rates and moves on', async () => {
    await seed([card('a'), card('b', { kind: 'fall' })]);
    renderSession({ config });
    await screen.findByRole('button', { name: 'Aufdecken' });
    const first = screen.queryByText('Frage a') ? 'a' : 'b';
    const second = first === 'a' ? 'b' : 'a';
    expect(screen.getByText(first === 'a' ? 'Wissen' : 'Fall')).toBeInTheDocument();
    expect(screen.queryByText(`Antwort ${first}`)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Aufdecken' }));
    expect(screen.getByText(`Antwort ${first}`)).toBeInTheDocument();
    expect(screen.getByText(`§ ${first}`)).toBeInTheDocument();
    expect(screen.getByText(`Erklärung ${first}`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Gewusst' }));
    await screen.findByText(`Frage ${second}`);
    expect(recordAnswer).toHaveBeenCalledWith(first, true);
    expect(screen.getByText('Lernhilfe – maßgeblich ist der Gesetzestext.')).toBeInTheDocument();
  });

  it('tapping the card turns it over to the back', async () => {
    await seed([card('a')]);
    renderSession({ config });
    const flashcard = await screen.findByRole('group', { name: 'Karteikarte' });
    expect(flashcard).toHaveAttribute('data-flipped', 'false');
    expect(screen.queryByText('Antwort a')).toBeNull();
    fireEvent.click(screen.getByText('Frage a'));
    expect(screen.getByText('Antwort a')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Karteikarte' })).toHaveAttribute('data-flipped', 'true');
    expect(screen.getByRole('button', { name: 'Gewusst' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nicht gewusst' })).toBeInTheDocument();
  });

  it('the card can be turned over with Enter or Space', async () => {
    await seed([card('a'), card('b')]);
    renderSession({ config });
    const flashcard = await screen.findByRole('group', { name: 'Karteikarte' });
    expect(flashcard).toHaveAttribute('tabindex', '0');
    flashcard.focus();
    fireEvent.keyDown(flashcard, { key: 'Enter' });
    const first = screen.queryByText('Antwort a') ? 'a' : 'b';
    expect(screen.getByText(`Antwort ${first}`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Gewusst' }));
    const second = first === 'a' ? 'b' : 'a';
    await screen.findByText(`Frage ${second}`);
    const next = screen.getByRole('group', { name: 'Karteikarte' });
    expect(next).toHaveAttribute('data-flipped', 'false');
    fireEvent.keyDown(next, { key: ' ' });
    expect(screen.getByText(`Antwort ${second}`)).toBeInTheDocument();
  });

  it('other keys do not turn the card and the report button does not turn it either', async () => {
    await seed([card('a')]);
    renderSession({ config });
    const flashcard = await screen.findByRole('group', { name: 'Karteikarte' });
    fireEvent.keyDown(flashcard, { key: 'a' });
    expect(screen.queryByText('Antwort a')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Fehler melden' }));
    expect(screen.queryByText('Antwort a')).toBeNull();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('marks case cards with the Fall accent', async () => {
    await seed([card('f', { kind: 'fall' })]);
    renderSession({ config });
    const flashcard = await screen.findByRole('group', { name: 'Karteikarte' });
    expect(flashcard).toHaveAttribute('data-kind', 'fall');
    expect(screen.getByText('Fall')).toBeInTheDocument();
  });

  it('registers a guard while running; ending through it shows the summary and syncs', async () => {
    await seed([card('a'), card('b')]);
    const { unmount } = renderSession({ config });
    await screen.findByRole('button', { name: 'Aufdecken' });
    fireEvent.click(screen.getByRole('button', { name: 'Aufdecken' }));
    fireEvent.click(screen.getByRole('button', { name: 'Gewusst' }));
    await screen.findByRole('button', { name: 'Aufdecken' });
    const end = getSessionGuard();
    expect(end).toBeTypeOf('function');
    await act(async () => { end!(); });
    expect(await screen.findByTestId('summary')).toHaveTextContent('reviews:1');
    expect(syncAll).toHaveBeenCalled();
    expect(getSessionGuard()).toBeNull();
    unmount();
  });

  it('after revealing, focus moves to the rating area and the answer is announced', async () => {
    await seed([card('a')]);
    const { container } = renderSession({ config });
    await screen.findByRole('button', { name: 'Aufdecken' });
    const live = container.querySelector('[aria-live="polite"]')!;
    expect(live).toBeInTheDocument();
    expect(live).toHaveTextContent('');
    fireEvent.click(screen.getByRole('button', { name: 'Aufdecken' }));
    expect(document.activeElement).toBe(screen.getByRole('group', { name: 'Bewertung' }));
    expect(live).toHaveTextContent('Antwort a');
    expect(live).toHaveTextContent('§ a');
  });

  it('moving focus on reveal and on the next card never scrolls the page', async () => {
    await seed([card('a'), card('b')]);
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    renderSession({ config });
    await screen.findByRole('button', { name: 'Aufdecken' });
    fireEvent.click(screen.getByRole('button', { name: 'Aufdecken' }));
    expect(focus).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Gewusst' }));
    await waitFor(() => expect(screen.getByRole('group', { name: 'Karteikarte' })).toHaveAttribute('data-flipped', 'false'));
    await waitFor(() => expect(focus.mock.calls.length).toBeGreaterThanOrEqual(2));
    for (const call of focus.mock.calls) expect(call[0]).toEqual({ preventScroll: true });
    focus.mockRestore();
  });

  it('after answering, focus moves to the next card', async () => {
    await seed([card('a'), card('b')]);
    const { container } = renderSession({ config });
    const first = await screen.findByRole('group', { name: 'Karteikarte' });
    first.focus();
    fireEvent.keyDown(first, { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: 'Gewusst' }));
    await waitFor(() => expect(screen.getByRole('group', { name: 'Karteikarte' })).toHaveAttribute('data-flipped', 'false'));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('group', { name: 'Karteikarte' })));
    expect(container.querySelector('[aria-live="polite"]')).toHaveTextContent('');
  });

  it('filters by lawIds before building the queue', async () => {
    await seed([card('a'), card('x', { law_id: 'other' })]);
    renderSession({ config });
    await screen.findByText('Frage a');
    fireEvent.click(screen.getByRole('button', { name: 'Aufdecken' }));
    fireEvent.click(screen.getByRole('button', { name: 'Nicht gewusst' }));
    expect(await screen.findByTestId('summary')).toHaveTextContent('reviews:1');
  });

  it('empty queue goes straight to summary and syncs', async () => {
    await seed([]);
    renderSession({ config });
    expect(await screen.findByTestId('summary')).toHaveTextContent('reviews:0');
    expect(syncAll).toHaveBeenCalled();
    expect(JSON.parse(sessionStorage.getItem('lastSessionResult')!).reviews).toEqual([]);
  });

  it('cardIds: exactly those cards in that order, only existing active ones', async () => {
    await seed([card('a'), card('b'), card('c', { status: 'hidden_report' }), card('d')]);
    renderSession({ config, cardIds: ['d', 'c', 'zzz', 'a'] });
    await screen.findByText('Frage d');
    fireEvent.click(screen.getByRole('button', { name: 'Aufdecken' }));
    fireEvent.click(screen.getByRole('button', { name: 'Gewusst' }));
    await screen.findByText('Frage a');
    fireEvent.click(screen.getByRole('button', { name: 'Aufdecken' }));
    fireEvent.click(screen.getByRole('button', { name: 'Gewusst' }));
    expect(await screen.findByTestId('summary')).toHaveTextContent('reviews:2');
  });

  it('timer counts down mm:ss; expiry with covered card shows banner, then summary after rating', async () => {
    await seed([card('a'), card('b')]);
    await db.progress.clear();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    renderSession({ config: { ...config, minutes: 1 } });
    await screen.findByRole('button', { name: 'Aufdecken' });
    expect(screen.getByLabelText('Restzeit')).toHaveTextContent('01:00');
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(screen.getByLabelText('Restzeit')).toHaveTextContent('00:59');
    await act(async () => { vi.advanceTimersByTime(59_000); });
    expect(screen.getByLabelText('Restzeit')).toHaveTextContent('00:00');
    expect(screen.getByText('Zeit abgelaufen – Karte noch beenden')).toBeInTheDocument();
    // card still usable
    fireEvent.click(screen.getByRole('button', { name: 'Aufdecken' }));
    fireEvent.click(screen.getByRole('button', { name: 'Gewusst' }));
    await waitFor(() => expect(screen.getByTestId('summary')).toHaveTextContent('reviews:1'));
  });

  it('report: required text, queues report, thanks, skips card without counting', async () => {
    await seed([card('a'), card('b')]);
    renderSession({ config });
    await screen.findByRole('button', { name: 'Aufdecken' });
    const first = screen.queryByText('Frage a') ? 'a' : 'b';
    const second = first === 'a' ? 'b' : 'a';
    fireEvent.click(screen.getByRole('button', { name: 'Fehler melden' }));
    const send = screen.getByRole('button', { name: 'Senden' });
    expect(send).toBeDisabled();
    const ta = screen.getByRole('textbox');
    expect(ta).toHaveAttribute('maxlength', '1000');
    fireEvent.change(ta, { target: { value: 'Tippfehler' } });
    fireEvent.click(send);
    await screen.findByText(`Frage ${second}`);
    expect(queueReport).toHaveBeenCalledWith(first, 'Tippfehler');
    expect(screen.getByText('Danke, die Karte wird geprüft.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Aufdecken' }));
    fireEvent.click(screen.getByRole('button', { name: 'Gewusst' }));
    expect(await screen.findByTestId('summary')).toHaveTextContent('reviews:1');
  });

  it('double tap on Gewusst records exactly one review and does not skip a card', async () => {
    await seed([card('a'), card('b'), card('c')]);
    let release!: () => void;
    vi.mocked(recordAnswer).mockImplementation(async (cardId, known) => {
      await new Promise<void>(r => { release = r; });
      return { client_id: `r-${cardId}`, card_id: cardId, known, reviewed_at: 'x', box: 1, due_on: 'y' };
    });
    renderSession({ config });
    await screen.findByRole('button', { name: 'Aufdecken' });
    fireEvent.click(screen.getByRole('button', { name: 'Aufdecken' }));
    const btn = screen.getByRole('button', { name: 'Gewusst' });
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(recordAnswer).toHaveBeenCalledTimes(1);
    await act(async () => { release(); });
    await screen.findByRole('button', { name: 'Aufdecken' });
    fireEvent.click(screen.getByRole('button', { name: 'Aufdecken' }));
    fireEvent.click(screen.getByRole('button', { name: 'Gewusst' }));
    await act(async () => { release(); });
    await screen.findByRole('button', { name: 'Aufdecken' }); // third card still reached
  });

  it('recordAnswer failure shows error, keeps card usable', async () => {
    await seed([card('a')]);
    vi.mocked(recordAnswer).mockRejectedValueOnce(new Error('db'));
    renderSession({ config });
    await screen.findByRole('button', { name: 'Aufdecken' });
    fireEvent.click(screen.getByRole('button', { name: 'Aufdecken' }));
    fireEvent.click(screen.getByRole('button', { name: 'Gewusst' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Speichern fehlgeschlagen, bitte nochmal versuchen.');
    // still on the same card (turned over: the back repeats the question above the answer)
    expect(screen.getAllByText('Frage a').length).toBeGreaterThan(0);
    expect(screen.getByText('Antwort a')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Gewusst' }));
    expect(await screen.findByTestId('summary')).toHaveTextContent('reviews:1');
  });

  it('queueReport failure keeps dialog open with error', async () => {
    await seed([card('a')]);
    vi.mocked(queueReport).mockRejectedValueOnce(new Error('db'));
    renderSession({ config });
    await screen.findByRole('button', { name: 'Aufdecken' });
    fireEvent.click(screen.getByRole('button', { name: 'Fehler melden' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Senden' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Speichern fehlgeschlagen, bitte nochmal versuchen.');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Senden' })).toBeEnabled();
  });

  it('report cannot be sent while an answer is still being saved', async () => {
    await seed([card('a'), card('b')]);
    let release!: () => void;
    vi.mocked(recordAnswer).mockImplementation(async (cardId, known) => {
      await new Promise<void>(r => { release = r; });
      return { client_id: `r-${cardId}`, card_id: cardId, known, reviewed_at: 'x', box: 1, due_on: 'y' };
    });
    renderSession({ config });
    await screen.findByRole('button', { name: 'Aufdecken' });
    fireEvent.click(screen.getByRole('button', { name: 'Aufdecken' }));
    fireEvent.click(screen.getByRole('button', { name: 'Gewusst' }));
    fireEvent.click(screen.getByRole('button', { name: 'Fehler melden' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'x' } });
    const send = screen.getByRole('button', { name: 'Senden' });
    expect(send).toBeDisabled();
    fireEvent.click(send);
    expect(queueReport).not.toHaveBeenCalled();
    await act(async () => { release(); });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Senden' })).toBeEnabled());
  });
});
