import { Link } from 'react-router-dom';
import { useAdmin } from '../lib/useAdmin';
import { BrandMark, GearIcon, ToolsIcon } from './Icons';

export default function TopBar() {
  const { isAdmin, openReports } = useAdmin();
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Link to="/" className="brand">
          <BrandMark size={26} />
          <span>Recht lernen</span>
        </Link>
        <nav className="topbar-actions" aria-label="Hauptmenü">
          {isAdmin && (
            <Link to="/admin" className="icon-btn" aria-label={openReports ? `Verwaltung, ${openReports} offene Meldungen` : 'Verwaltung'}>
              <ToolsIcon />
              <span className="icon-btn-label">Verwaltung</span>
              {openReports ? <span className="badge" aria-hidden="true">{openReports}</span> : null}
            </Link>
          )}
          <Link to="/einstellungen" className="icon-btn" aria-label="Einstellungen" title="Einstellungen">
            <GearIcon />
          </Link>
        </nav>
      </div>
    </header>
  );
}
