import { Text } from '../design';
import { AccountFields, useAccountForm } from './account-form';
import { useOnboarding } from './OnboardingContext';
import { OnboardingFrame } from './OnboardingFrame';
import { onboardingTexts } from './texts';

export type SignInProps =
  /** `ohne_sitzung` auf einem Gerät, auf dem schon ein Konto angemeldet war, etwa nach dem Abmelden. */
  | { reason: 'abgemeldet'; onNewAccount: () => void }
  /** `gesperrt`: Der Server hat die Sitzung abgelehnt (`401`); die Kontodatenbank ist zu, aber erhalten. */
  | { reason: 'gesperrt' };

/**
 * Anmeldung außerhalb des Onboardings (Route `sitzung`, #140): E-Mail und Passwort, ohne Fortschritt und
 * ohne Bestätigung aus Schritt 1. Fehlt sie an der Person, beginnt die Route `onboarding` danach bei
 * Schritt 1. Den Weg danach übernimmt die Sitzungs-Weiche: Meldet sich nach `401` dasselbe Konto an,
 * öffnet das Auth-Modul seine erhaltene Kontodatenbank; ein anderes Konto bekommt seine eigene.
 */
export function SignIn(props: SignInProps) {
  const onboarding = useOnboarding();
  const form = useAccountForm('anmelden', ({ email, password }) => onboarding.signIn({ email, password }));
  const locked = props.reason === 'gesperrt';
  return (
    <OnboardingFrame
      title={locked ? onboardingTexts.lockedHeadline : onboardingTexts.signInHeadline}
      primary={{ label: onboardingTexts.signIn, onPress: form.submit, loading: form.pending }}
      secondary={locked ? undefined : { label: onboardingTexts.newAccount, onPress: props.onNewAccount, disabled: form.pending }}
    >
      <Text>{locked ? onboardingTexts.lockedIntro : onboardingTexts.signInAgainIntro}</Text>
      <AccountFields form={form} />
    </OnboardingFrame>
  );
}
