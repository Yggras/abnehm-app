import type { Instant } from '@abnehm/contracts/base';

import { Text } from '../design';
import { AccountFields, useAccountForm, type AccountMode } from './account-form';
import { useOnboarding } from './OnboardingContext';
import { OnboardingFrame } from './OnboardingFrame';
import { onboardingTexts } from './texts';

export type { AccountMode } from './account-form';

export type AccountStepProps = {
  mode: AccountMode;
  onModeChange: (mode: AccountMode) => void;
  /** Zurück zu Schritt 1. */
  onBack: () => void;
  /** Zeitpunkt der Bestätigung aus Schritt 1; das Onboarding setzt ihn an der Person des Kontos. */
  disclaimerAcceptedAt: Instant;
};

/**
 * Schritt 2 „Konto“: Registrieren mit E-Mail, Passwort und Anzeigename oder, über „Ich habe schon ein
 * Konto“, Anmelden. Sichtbare Fehler kommen aus dem Auth-Modul und verraten nicht, ob eine E-Mail
 * registriert ist. Ohne Netz erscheint „Für dein Konto brauchst du kurz Internet“. Nach dem Erfolg führt
 * die Sitzungs-Weiche weiter zur Einrichtung des Kontos.
 */
export function AccountStep({ mode, onModeChange, onBack, disclaimerAcceptedAt }: AccountStepProps) {
  const onboarding = useOnboarding();
  const registering = mode === 'registrieren';
  const form = useAccountForm(mode, (input) =>
    input.mode === 'registrieren'
      ? onboarding.register({ email: input.email, password: input.password, displayName: input.displayName, disclaimerAcceptedAt })
      : onboarding.signIn({ email: input.email, password: input.password, disclaimerAcceptedAt }),
  );

  function switchMode() {
    form.reset();
    onModeChange(registering ? 'anmelden' : 'registrieren');
  }

  return (
    <OnboardingFrame
      step="konto"
      title={registering ? onboardingTexts.registerHeadline : onboardingTexts.signInHeadline}
      onBack={form.pending ? undefined : onBack}
      primary={{ label: registering ? onboardingTexts.register : onboardingTexts.signIn, onPress: form.submit, loading: form.pending }}
      secondary={{ label: registering ? onboardingTexts.haveAccount : onboardingTexts.newAccount, onPress: switchMode, disabled: form.pending }}
    >
      <Text>{registering ? onboardingTexts.registerIntro : onboardingTexts.signInIntro}</Text>
      <AccountFields form={form} />
    </OnboardingFrame>
  );
}
