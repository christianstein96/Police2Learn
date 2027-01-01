/**
 * A running learning session registers how to end it properly (summary + sync). Navigation that would
 * leave the session (top bar) asks first and then uses this instead of dropping the session.
 */
let guard: (() => void) | null = null;

export function setSessionGuard(end: (() => void) | null): void { guard = end; }
export function getSessionGuard(): (() => void) | null { return guard; }

export const LEAVE_SESSION_QUESTION = 'Sitzung beenden?';

/** onClick for links that leave the page: true if the navigation may go ahead. */
export function confirmLeaveSession(): boolean {
  const end = guard;
  if (!end) return true;
  if (window.confirm(LEAVE_SESSION_QUESTION)) end();
  return false;
}
