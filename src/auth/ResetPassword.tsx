import { useNavigate, useParams } from 'react-router-dom';
import { GENERIC_ERROR, invokeFunction } from './invoke';
import AuthPage from './AuthPage';
import PasswordForm from './PasswordForm';
import './auth.css';

const INVALID = 'Dieser Link ist nicht mehr gültig. Bitte beim Admin einen neuen anfordern.';
const MESSAGES: Record<string, string> = {
  reset_invalid: INVALID,
  reset_used: INVALID,
  reset_expired: INVALID,
  password_too_short: 'Das Passwort muss mindestens 8 Zeichen lang sein.',
};

export default function ResetPassword() {
  const { token = '' } = useParams();
  const navigate = useNavigate();

  async function save(password: string): Promise<string | null> {
    const code = await invokeFunction('redeem-reset', { token, password });
    return code ? (MESSAGES[code] ?? GENERIC_ERROR) : null;
  }

  return (
    <AuthPage title="Passwort zurücksetzen">
      <PasswordForm
        onSave={save}
        successText="Passwort geändert. Bitte neu anmelden."
        onDone={() => navigate('/login', { replace: true, state: { notice: 'Passwort geändert – bitte anmelden.' } })}
      />
    </AuthPage>
  );
}
