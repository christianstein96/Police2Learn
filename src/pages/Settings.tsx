import { supabase } from '../lib/supabase';
import { useSignOut } from '../lib/useSignOut';
import { GENERIC_ERROR } from '../auth/invoke';
import PasswordForm from '../auth/PasswordForm';
import { chooseTheme, MODES, PALETTES, useTheme, type ThemeChoice } from '../theme/theme';
import { syncTheme } from '../theme/themeSync';

const PW_SHORT = 'Das Passwort muss mindestens 8 Zeichen lang sein.';

/** German text for a rejected password change; only a real length rejection says "8 Zeichen". */
export function passwordErrorText(error: { status?: number; code?: string; reasons?: string[] }): string {
  const reasons = error.reasons ?? [];
  switch (error.code) {
    case 'same_password':
      return 'Das neue Passwort muss sich vom bisherigen unterscheiden.';
    case 'reauthentication_needed':
    case 'reauthentication_not_valid':
      return 'Aus Sicherheitsgründen ist eine frische Anmeldung nötig. Bitte abmelden, neu anmelden und das Passwort dann erneut ändern.';
    case 'weak_password':
      if (reasons.includes('length')) return PW_SHORT;
      if (reasons.includes('pwned')) return 'Dieses Passwort ist aus Datenlecks bekannt. Bitte ein anderes wählen.';
      if (reasons.includes('characters')) return 'Das Passwort braucht mehr Zeichenarten (Groß- und Kleinbuchstaben, Ziffern, Sonderzeichen).';
      return 'Das Passwort ist zu schwach. Bitte ein anderes wählen.';
  }
  if (error.status === 422) return 'Das neue Passwort wurde nicht angenommen. Bitte ein anderes wählen.';
  return GENERIC_ERROR;
}

async function changePassword(password: string): Promise<string | null> {
  const { error } = await supabase.auth.updateUser({ password });
  return error ? passwordErrorText(error as { status?: number; code?: string; reasons?: string[] }) : null;
}

export default function Settings() {
  const theme = useTheme();
  const signOut = useSignOut();

  function choose(choice: Partial<ThemeChoice>) {
    // owner: the bound user (setThemeUser in App); unknown yet -> claimed at the next sync
    chooseTheme(choice);
    void syncTheme(supabase);
  }

  return (
    <main className="page page-narrow">
      <h1>Einstellungen</h1>

      <section className="panel" aria-labelledby="s-farben">
        <h2 id="s-farben">Farbwelt</h2>
        <div className="swatches" role="radiogroup" aria-labelledby="s-farben">
          {PALETTES.map(p => (
            <label key={p.value} className="choice swatch-choice">
              <input type="radio" name="palette" value={p.value} checked={theme.palette === p.value}
                onChange={() => choose({ palette: p.value })} />
              <span className="swatch" style={{ background: p.swatch }} aria-hidden="true" />
              <span>{p.label}</span>
            </label>
          ))}
        </div>
      </section>

      <section className="panel" aria-labelledby="s-modus">
        <h2 id="s-modus">Darstellung</h2>
        <div className="segmented" role="radiogroup" aria-labelledby="s-modus">
          {MODES.map(m => (
            <label key={m.value} className="choice">
              <input type="radio" name="mode" value={m.value} checked={theme.mode === m.value}
                onChange={() => choose({ mode: m.value })} />
              <span>{m.label}</span>
            </label>
          ))}
        </div>
        <p className="muted small">„Automatisch“ folgt der Einstellung des Geräts. Die Wahl gilt auf allen Geräten.</p>
      </section>

      <section className="panel" aria-labelledby="s-konto">
        <h2 id="s-konto">Konto</h2>
        <h3>Passwort ändern</h3>
        <PasswordForm onSave={changePassword} successText="Passwort geändert." className="stack-form" />
        <hr className="divider" />
        {signOut.error && <p role="alert" className="form-error">{signOut.error}</p>}
        <button type="button" className="btn btn-danger-outline btn-block" onClick={() => { void signOut.signOut(); }} disabled={signOut.busy}>
          Abmelden
        </button>
      </section>
    </main>
  );
}
