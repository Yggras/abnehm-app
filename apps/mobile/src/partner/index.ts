// Partnerbereich (Spezifikation 5): „Wir“, die Partner-Karte auf „Heute“ (#121), Anfeuern (#123) und erhaltene
// Anfeuerungen samt „Danke“ und Hinweis auf „Heute“ (#126) sowie Entkoppeln (#130). Bildschirme und
// Komponenten (TSX) importieren Routen und Shell direkt, etwa `WirScreen` oder `PartnerAvatar`; die
// Node-Tests des Backends laden diesen Index über die App-Sitzung und kennen kein JSX.
export { appPartner } from './app-partner';
export { encouragementEntity, sendEncouragementCommand } from './encouragement';
export { createPartner, type EncourageView, type Partner, type PartnerDependencies, type ReceivedView } from './partner';
export { createHttpPartnerPhotos, type PartnerPhotos } from './partner-photos';
export { dataAgeOf } from './partner-view';
export { thankEncouragementsCommand } from './received-encouragements';
export { requestUncouplingCommand } from './uncoupling';
export { partnerHeadline, partnerTexts, standText } from './texts';
