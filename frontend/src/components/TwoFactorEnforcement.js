import MfaSetupFlow from './MfaSetupFlow';
import { useAuth } from '../context/AuthContext';

/** Two-factor authentication is mandatory: without it, this window stays up
 *  (sign out is the only way out). Also shown after Koodh Support reset 2FA. */
const TwoFactorEnforcement = ({ user, onComplete }) => {
  const { logout } = useAuth();
  if (!user || user.totp_enabled) return null;
  return (
    <MfaSetupFlow
      open
      mandatory
      resetInfo={user.mfa_reset || null}
      onDone={onComplete}
      onLogout={logout}
    />
  );
};

export default TwoFactorEnforcement;
