import { useState } from 'react';

import { AccountSetup, FirstStart, SignIn, useOnboarding } from '../onboarding';
import { useSessionGate } from '../session/use-session-gate';

// Bildschirme der Sitzungs-Weiche ohne Fachoberfläche (#110), geliefert von Spezifikation 1: der erste
// Start mit den Onboarding-Schritten 1 und 2 und die Einrichtung des Kontos (#138), der Anmeldebildschirm
// und die erneute Anmeldung nach `401` (#140).
export default function SessionScreen() {
  const gate = useSessionGate();
  if (gate === 'ohne_sitzung') return <SignedOut />;
  if (gate === 'bootstrap_ausstehend') return <AccountSetup />;
  if (gate === 'gesperrt') return <SignIn reason="gesperrt" />;
  // Zwischen zwei Zuständen der Weiche gibt es hier nichts zu zeigen; der Router führt gleich weiter.
  return null;
}

/**
 * `ohne_sitzung`: Beim allerersten Start auf dem Gerät beginnt das Onboarding bei Schritt 1, damit eine
 * neue Person zuerst begrüßt wird (Spezifikation 1, User Story 1). War schon ein Konto angemeldet, etwa
 * vor dem Abmelden, erscheint der Anmeldebildschirm; „Neues Konto anlegen“ führt von dort zu Schritt 1.
 */
function SignedOut() {
  const onboarding = useOnboarding();
  // Einmal beim Öffnen: Erst eine Anmeldung ändert den Stand, und mit ihr verlässt die Weiche diesen Zustand.
  const [knowsAccount] = useState(() => onboarding.knowsAccount());
  const [newAccount, setNewAccount] = useState(false);
  if (!knowsAccount) return <FirstStart />;
  if (newAccount) return <FirstStart onBack={() => setNewAccount(false)} />;
  return <SignIn reason="abgemeldet" onNewAccount={() => setNewAccount(true)} />;
}
