// App-Modul „Ernährung“ (Spezifikation 2, Abschnitt 1): die lokale Lebensmittelsuche (#154), die
// Befehle „Eintrag hinzufügen“ und „Rückgängig“ sowie die Abfragen Tagesprotokoll und Vorbelegung
// (#155), die Fotomahlzeit (#162) samt KI-Fotoanalyse (#163), die eigenen Lebensmittel samt Suchindex (#157), Lebensmittelfavoriten
// und „Zuletzt verwendet“ (#158), Mahlzeitenfavoriten (#159), die Barcode-Auflösung samt OFF-Cache (#160) sowie die Beiträge
// zu Tagesziel-Registry und Tages-Check-in und der Lese-Port `IntakeReader` (#166) sowie der „Heute“-Beitrag
// `nutrition.log` (#168). Bildschirme sprechen
// nur mit dieser Schnittstelle, nie direkt mit Drizzle, SQLite oder Netzwerk. Kein anderer Bereich liest
// die Ernährungstabellen.
//
// Dieser Einstieg lädt weder React Native noch expo-sqlite, damit Node-Integrationstests das Modul
// laden. Den mitgelieferten BLS-Katalog öffnet `BlsCatalogProvider` mit eigenem Einstieg
// (`./BlsCatalogProvider`), wie `CatalogProvider` neben `local-db/index.ts`.
export { appNutrition, useNutrition } from './app-nutrition';
export { nutritionDailyGoals, readNutritionDayFacts, type NutritionDayFacts } from './daily-goal-evaluators';
export type { DayLog, DayLogEntry, DayLogMeal, EntryDetail } from './day-log';
export type { FoodChoice } from './current-foods';
export type { FavoriteFood, FavoriteTarget } from './food-favorites';
export { foodFavoriteEntity } from './food-favorite-entity';
export { intakeReaderOf } from './intake-reader';
export { InvalidNutritionInputError, type EntryChange, type NewEntry } from './entries';
export { nutritionEntryEntity } from './entry-entity';
export type { FoodSearch, FoodSearchHit, FoodSearchResult, SearchMark } from './food-search';
export { mealFavoriteEntity, saveMealFavoriteCommand } from './meal-favorite-entity';
export type { MealFavoriteChoice, MealFavoriteComponent, MealFavoriteSave, MealFavoriteTarget, MealFavoriteApplication, MealFavoriteView } from './meal-favorites';
export { mealPhotoEntity, confirmPhotoDraftCommand, type MealPhotoDetail, type PhotoDraftConfirmation, type PhotoMealComponent } from './meal-photos';
export { createHttpMealPhotoImages, type MealPhotoImage, type MealPhotoImages } from './photo-images';
export { createHttpPhotoAnalysis, type CapturedPhoto, type MealPhotoAnalysis, type PhotoAnalysisOutcome, type PhotoFiles } from './photo-analysis';
export { ownFoodEntity } from './own-food-entity';
export { rebuildOwnFoodIndex, type OwnFoodChoice } from './own-food-repository';
export type { OwnFoodBase } from './own-foods';
export type { QuickFood, QuickFoods } from './quick-foods';
export type { AmountPrefill } from './amount-prefill';
export type { BarcodeResolution } from './barcode';
export type { FoodProductSource } from './food-product-source';
export { rebuildOffCacheIndex } from './off-cache-repository';
export { createNutrition, type MealFavoriteDeletedOutcome, type Nutrition, type NutritionDependencies } from './nutrition';
