import { useRef, useState } from 'react';
import { z } from 'zod';

import { Password, passwordPolicy } from '@abnehm/contracts/auth';
import { DisplayName } from '@abnehm/contracts/base';

import type { RegisterResult, SignInResult } from '../auth';
import { Notice, TextField, type TextFieldHandle } from '../design';
import { onboardingTexts, passwordRejectionTexts } from './texts';

// Formular für Registrieren und Anmelden: in Schritt 2 „Konto“ (#138), auf dem Anmeldebildschirm und bei
// der erneuten Anmeldung nach `401` (#140). Sichtbare Fehler kommen aus dem Auth-Modul (#97) und verraten
// nicht, ob eine E-Mail registriert ist; ohne Netz erscheint „Für dein Konto brauchst du kurz Internet“.

export type AccountMode = 'registrieren' | 'anmelden';

/** Was das Formular abschickt, je Modus; der Anzeigename gehört nur zum Registrieren. */
export type AccountInput = Readonly<
  { mode: 'anmelden'; email: string; password: string } | { mode: 'registrieren'; email: string; password: string; displayName: DisplayName }
>;

type Errors = Partial<Record<'email' | 'password' | 'displayName', string>>;
/** Hinweis über dem Formular, wenn der Auth-Ablauf scheitert, ohne dass ein Feld schuld ist. */
type Problem = 'offline' | 'invalid_credentials' | 'rate_limited';

const Email = z.email();

/**
 * Prüft die Eingaben, bevor etwas gesendet wird: Passwort und Anzeigename mit den Schemas des
 * Vertragsmoduls, die auch der Server nutzt. Die E-Mail prüft nur `z.email()` auf ihre Form; ob Better
 * Auth dieselben Adressen annimmt, ist nicht belegt, dessen Ablehnung zeigt `outcome`.
 */
function check(mode: AccountMode, email: string, password: string, displayName: string): Errors {
  const errors: Errors = {};
  if (!Email.safeParse(email).success) errors.email = onboardingTexts.invalidEmail;
  if (mode === 'anmelden') {
    if (password === '') errors.password = onboardingTexts.missingPassword;
    return errors;
  }
  if (!Password.safeParse(password).success) {
    errors.password = passwordRejectionTexts[password.length > passwordPolicy.maxLength ? 'password_too_long' : 'password_too_short'];
  }
  if (!DisplayName.safeParse(displayName).success) errors.displayName = onboardingTexts.invalidDisplayName;
  return errors;
}

/** Was die Antwort des Auth-Moduls sichtbar macht; Erfolg übernimmt die Sitzungs-Weiche. */
function outcome(result: RegisterResult | SignInResult): { errors: Errors; problem: Problem | null } | null {
  switch (result.type) {
    case 'registered':
    case 'person_pending':
    case 'signed_in':
      return null;
    case 'rejected':
      return result.reason === 'email_invalid' || result.reason === 'email_taken'
        ? { errors: { email: onboardingTexts.emailNotPossible }, problem: null }
        : { errors: { password: passwordRejectionTexts[result.reason] }, problem: null };
    case 'invalid_credentials':
      return { errors: {}, problem: 'invalid_credentials' };
    case 'rate_limited':
      return { errors: {}, problem: 'rate_limited' };
    case 'unreachable':
      return { errors: {}, problem: 'offline' };
  }
}

export type AccountForm = Readonly<{
  /** Prüft und sendet; nach dem Erfolg bleibt das Formular beschäftigt, bis die Weiche weiterführt. */
  submit: () => void;
  /** Vergisst Fehler und Hinweis, etwa beim Wechsel zwischen Registrieren und Anmelden. */
  reset: () => void;
  pending: boolean;
  mode: AccountMode;
  fields: AccountFieldsState;
}>;

type AccountFieldsState = Readonly<{
  email: string;
  setEmail: (email: string) => void;
  password: string;
  setPassword: (password: string) => void;
  displayName: string;
  setDisplayName: (displayName: string) => void;
  errors: Errors;
  problem: Problem | null;
}>;

/** Zustand und Absenden des Formulars; `send` ruft Registrieren bzw. Anmelden des Onboarding-Moduls. */
export function useAccountForm(mode: AccountMode, send: (input: AccountInput) => Promise<RegisterResult | SignInResult>): AccountForm {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [pending, setPending] = useState(false);

  async function submit() {
    const input = { email: email.trim(), password, displayName: displayName.trim() };
    const invalid = check(mode, input.email, input.password, input.displayName);
    setErrors(invalid);
    setProblem(null);
    if (Object.keys(invalid).length > 0) return;
    setPending(true);
    const credentials = { email: input.email, password: input.password };
    const result = await send(mode === 'registrieren' ? { mode, ...credentials, displayName: DisplayName.parse(input.displayName) } : { mode, ...credentials });
    const shown = outcome(result);
    // Nach dem Erfolg bleibt der Button beschäftigt, bis die Weiche den nächsten Bildschirm zeigt.
    if (shown === null) return;
    setErrors(shown.errors);
    setProblem(shown.problem);
    setPending(false);
  }

  return {
    submit: () => void submit(),
    reset() {
      setErrors({});
      setProblem(null);
    },
    pending,
    mode,
    fields: { email, setEmail, password, setPassword, displayName, setDisplayName, errors, problem },
  };
}

/**
 * Hinweis und Felder des Formulars: E-Mail und Passwort, beim Registrieren dazu der Anzeigename. „Weiter“
 * auf der Tastatur führt durch die Felder, im letzten sendet es ab.
 */
export function AccountFields({ form }: { form: AccountForm }) {
  const { mode, pending, submit, fields } = form;
  const { errors, problem } = fields;
  const registering = mode === 'registrieren';
  const passwordField = useRef<TextFieldHandle>(null);
  const displayNameField = useRef<TextFieldHandle>(null);
  return (
    <>
      {problem === 'offline' ? (
        <Notice tone="neutral" icon="offline" text={onboardingTexts.offline} />
      ) : problem === 'invalid_credentials' ? (
        <Notice tone="problem" cause="ungueltige_eingabe" text={onboardingTexts.invalidCredentials} />
      ) : problem === 'rate_limited' ? (
        <Notice tone="problem" cause="technik" text={onboardingTexts.rateLimited} />
      ) : null}
      <TextField
        label={onboardingTexts.email}
        value={fields.email}
        onChangeText={fields.setEmail}
        problem={errors.email}
        disabled={pending}
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="email"
        textContentType={registering ? 'emailAddress' : 'username'}
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => passwordField.current?.focus()}
      />
      <TextField
        ref={passwordField}
        label={onboardingTexts.password}
        value={fields.password}
        onChangeText={fields.setPassword}
        hint={registering ? onboardingTexts.passwordHint : undefined}
        problem={errors.password}
        disabled={pending}
        secure
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete={registering ? 'new-password' : 'current-password'}
        textContentType={registering ? 'newPassword' : 'password'}
        // Beim Registrieren weiter zum Anzeigenamen, beim Anmelden sendet das letzte Feld ab.
        returnKeyType={registering ? 'next' : 'go'}
        submitBehavior={registering ? 'submit' : 'blurAndSubmit'}
        onSubmitEditing={() => (registering ? displayNameField.current?.focus() : submit())}
      />
      {registering ? (
        <TextField
          ref={displayNameField}
          label={onboardingTexts.displayName}
          value={fields.displayName}
          onChangeText={fields.setDisplayName}
          hint={onboardingTexts.displayNameHint}
          problem={errors.displayName}
          disabled={pending}
          autoComplete="nickname"
          textContentType="nickname"
          returnKeyType="go"
          submitBehavior="blurAndSubmit"
          onSubmitEditing={submit}
        />
      ) : null}
    </>
  );
}
