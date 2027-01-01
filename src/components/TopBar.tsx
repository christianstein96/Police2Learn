import type { MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import { confirmLeaveSession } from '../lib/sessionGuard';
import { useAdmin } from '../lib/useAdmin';
import { BrandMark, GearIcon, ToolsIcon } from './Icons';

export default function TopBar() {
  const { isAdmin, openReports } = useAdmin();
  // while a session runs: ask first, then end it properly (summary + sync) instead of navigating away
  const guard = (e: MouseEvent) => { if (!confirmLeaveSession()) e.preventDefault(); };
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Link to="/" className="brand" onClick={guard}>
          <BrandMark size={26} />
          <span>Recht lernen</span>
        </Link>
        <nav className="topbar-actions" aria-label="Hauptmenü">
          {isAdmin && (
            <Link to="/admin" className="icon-btn" onClick={guard} aria-label={openReports ? `Verwaltung, ${openReports} offene Meldungen` : 'Verwaltung'}>
              <ToolsIcon />
              <span className="icon-btn-label">Verwaltung</span>
              {openReports ? <span className="badge" aria-hidden="true">{openReports}</span> : null}
            </Link>
          )}
          <Link to="/einstellungen" className="icon-btn" onClick={guard} aria-label="Einstellungen" title="Einstellungen">
            <GearIcon />
          </Link>
        </nav>
      </div>
    </header>
  );
}
