import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ReportDialog from './ReportDialog';

describe('ReportDialog', () => {
  it('shows an error when sending is refused', async () => {
    const onSend = vi.fn().mockRejectedValue(new Error('busy'));
    render(<ReportDialog onSend={onSend} onCancel={() => undefined} />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Senden' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Speichern fehlgeschlagen');
  });

  it('disables Senden while blocked', () => {
    render(<ReportDialog onSend={vi.fn()} onCancel={() => undefined} blocked />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'x' } });
    expect(screen.getByRole('button', { name: 'Senden' })).toBeDisabled();
  });
});
