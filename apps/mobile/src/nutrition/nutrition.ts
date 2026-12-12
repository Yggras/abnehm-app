import type { Clock } from '@abnehm/clock';
import { EntityId, type LocalDate, type MealKey } from '@abnehm/contracts/base';
import {
  type FoodRef,
  type FoodValues,
  type NutritionEntryAddedOutcome,
  type NutritionEntryAddedValues,
  type NutritionEntryDeletedOutcome,
  type NutritionEntryUpdatedOutcome,
  type NutritionSnapshot,
  type MealPhotoVariant,
} from '@abnehm/contracts/nutrition';

import type { DailyGoalPersistence } from '../daily-goals';
import type { CatalogDatabase, LocalDatabase, ReadContext } from '../local-db';
import { readOwnPerson, requireOwnPerson } from '../local-db/person-header';
import type { OnlineResult } from '../online/online-result';
import type { Refresh } from '../shell/followed-source';
import type { TodaySource } from '../shell/today-registry';
import { createUndoTokens, type UndoOutcome } from '../shell/undo-tokens';
import type { SyncWriter } from '../sync';
import { amountPrefill, type AmountPrefill } from './amount-prefill';
import { createBarcodeResolver, type BarcodeResolution } from './barcode';
import { createBlsCatalog } from './bls-catalog';
import { createCurrentFoods, type CurrentFoods } from './current-foods';
import { readDayLog, readEntryDetail, type DayLog, type EntryDetail } from './day-log';
import { addEntry, deleteEntry, undoEntry, updateEntry, type EntryChange, type EntryUndo, type NewEntry } from './entries';
import { latestAmountOf } from './entry-repository';
import { favoriteFoods, isFoodFavorite, markFoodFavorite, refreshFoodFavorites, unmarkFoodFavorite, type FavoriteFood, type FavoriteTarget } from './food-favorites';
import type { FoodProductSource } from './food-product-source';
import { createFoodSearch, type FoodSearch } from './food-search';
import {
  deleteMealFavorite,
  mealFavoriteChoices,
  mealFavoritesOf,
  renameMealFavorite,
  restoreMealFavorite,
  saveMealFavorite,
  applyMealFavorite,
  type MealFavoriteChoice,
  type MealFavoriteSave,
  type MealFavoriteApplication,
  type MealFavoriteView,
} from './meal-favorites';
import { confirmPhotoDraft, deletePhoto, readMealPhotoDetail, setPhotoSharing, type MealPhotoDetail, type PhotoDraftConfirmation } from './meal-photos';
import type { CapturedPhoto, MealPhotoAnalysis, PhotoAnalysisOutcome } from './photo-analysis';
import type { MealPhotoImage, MealPhotoImages } from './photo-images';
import { overlaidOrigins, searchOwnFoods, type OwnFoodChoice } from './own-food-repository';
import { searchCachedProducts } from './off-cache-repository';
import { nutritionTodaySource } from './nutrition-today';
import { deleteOwnFood, isOwnFoodDeletable, saveOwnFood, type OwnFoodBase } from './own-foods';
import { recentFoods, type QuickFoods } from './quick-foods';

export type NutritionDependencies = Readonly<{
  /** Die geöffnete Kontodatenbank; jeder Befehl ist genau eine Transaktion darin. */
  database: LocalDatabase;
  /** Erfassungszeitpunkt, Zone und Offset neuer Einträge sowie „heute“. */
  clock: Clock;
  /** Schreibt die Outbox-Operation in der Transaktion des Befehls. */
  writer: SyncWriter;
  /** Persistenzdienst der Tagesziele; jeder Befehl meldet seine Tage in derselben Transaktion. */
  persistence: Pick<DailyGoalPersistence, 'reevaluateDailyGoals'>;
  newId: () => EntityId;
  /** Bildabruf eigener Mahlzeitenfotos über den Server (`createHttpMealPhotoImages`); Tests geben einen Fake. */
  photoImages: MealPhotoImages;
  /**
   * Ob das Gerät Internet hat: zuerst der bekannte Stand, danach jede Änderung; ohne bekannten Stand meldet
   * es nichts. Offline zeigt das Protokoll nur das Foto-/KI-Symbol (Spezifikation 2, Abschnitt 9).
   */
  observeOnline: (listener: (online: boolean) => void) => () => void;
  /**
   * Naht `FoodProductSource` (Spezifikation 2, Abschnitt 1): Open Food Facts direkt aus der App, in Test- und
   * Development-Artefakten umschaltbar auf den Fake.
   */
  foodProducts: FoodProductSource;
  /**
   * Naht der KI-Fotoanalyse (Spezifikation 2, Abschnitt 8; #163): verkleinern, hochladen, lokal löschen und
   * „Verwerfen“ über den Server (`createHttpPhotoAnalysis`); Bildschirmtests geben einen Fake.
   */
  photoAnalysis: MealPhotoAnalysis;
}>;


export type Nutrition = Readonly<{
  /**
   * Legt einen Eintrag an, in einer eigenen lokalen Transaktion. Das Ergebnis enthält Meldung, Werte
   * und einen flüchtigen Undo-Token für „Rückgängig“. Wirft `InvalidNutritionInputError` bei einer
   * ungültigen Menge, einem künftigen Tag oder einem inkonsistenten Eintrag, ohne etwas zu schreiben.
   */
  addEntry(input: NewEntry): NutritionEntryAddedOutcome;
  /**
   * „Mahlzeit hinzufügen“ im Fotoentwurf (Spezifikation 2, Abschnitt 8): legt in einer eigenen lokalen
   * Transaktion die Einträge (Erfassungsart `foto`), das Mahlzeitenfoto und genau eine Operation
   * `confirmPhotoDraft` an. Liefert Mahlzeit und gerundete kcal für die Meldung. Wirft
   * `InvalidNutritionInputError` bei einer ungültigen Menge, einem künftigen Tag oder einer
   * inkonsistenten Mahlzeit, ohne etwas zu schreiben.
   */
  confirmPhotoDraft(input: PhotoDraftConfirmation): NutritionEntryAddedValues;
  /**
   * „Foto aufnehmen“ (Spezifikation 2, Abschnitt 8): verkleinert das Kamerafoto auf eine lange Kante von 1.280 px
   * (JPEG, `compress` 0,8), lädt es zur Analyse hoch und löscht danach beide lokalen Dateien. Ein flüchtiger
   * Online-Ablauf mit 60 s Zeitüberschreitung; nichts davon landet in SQLite.
   */
  analyzePhoto(photo: CapturedPhoto): Promise<PhotoAnalysisOutcome>;
  /** „Verwerfen“ im Fotoentwurf: Der Server löscht den Entwurf samt Bild (Best Effort); es bleibt kein Eintrag. */
  discardPhotoDraft(draftId: EntityId): Promise<void>;
  /**
   * Ändert Menge, Einheit und Mahlzeit eines Eintrags in einer eigenen lokalen Transaktion; die Summen
   * entstehen aus demselben Snapshot neu, der Tag bleibt. Das Ergebnis enthält Meldung und Undo-Token.
   * Wirft `InvalidNutritionInputError` bei einer ungültigen Menge oder einem unbekannten oder gelöschten
   * Eintrag, ohne etwas zu schreiben.
   */
  updateEntry(entryId: EntityId, change: EntryChange): NutritionEntryUpdatedOutcome;
  /**
   * Löscht einen Eintrag ohne Bestätigungsdialog in einer eigenen lokalen Transaktion. „Rückgängig“ legt
   * einen neuen Eintrag mit neuer ID und identischem Inhalt an. Wirft `InvalidNutritionInputError` für
   * einen unbekannten oder schon gelöschten Eintrag.
   */
  deleteEntry(entryId: EntityId): NutritionEntryDeletedOutcome;
  /**
   * „Rückgängig“ zu einem Token aus `addEntry`, `updateEntry` oder `deleteEntry`: höchstens einmal, in einer
   * eigenen Transaktion.
   */
  undo(undoToken: string): UndoOutcome;
  /** Beendet einen Token, sobald seine Meldung kein „Rückgängig“ mehr anbietet. */
  expire(undoToken: string): void;
  /**
   * Beobachtet das Tagesprotokoll samt Tagesaufnahme eines lokalen Tags: sofort und nach jedem Commit
   * der Kontodatenbank. `null`, bis die eigene Person mit dem ersten Pull angekommen ist.
   */
  observeDayLog(localDate: LocalDate, listener: (log: DayLog | null) => void): () => void;
  /**
   * Beitrag `nutrition.log` für „Heute“ (Spezifikation 2, Abschnitt 10): `loading`, bis die eigene Person
   * mit dem ersten Pull angekommen ist, danach `ready` mit der heutigen Tagesaufnahme in kcal (auch 0) und
   * der Aktion zum Tagesprotokoll. Liest nach jedem Commit neu und auf Anstoß von `refresh`, etwa am
   * Tageswechsel.
   */
  logToday(refresh: Refresh): TodaySource<'nutrition.log'>;
  /** Ein nicht gelöschter eigener Eintrag für die Mengenansicht; sonst `null`. */
  entryDetail(entryId: EntityId): EntryDetail | null;
  /**
   * Beobachtet die Fotoansicht eines eigenen Mahlzeitenfotos (Spezifikation 2, Abschnitt 9): Freigabeschalter
   * und ob eine Kopplung besteht; `null`, sobald das Foto gelöscht, fremd oder unbekannt ist.
   */
  observeMealPhoto(photoId: EntityId, listener: (photo: MealPhotoDetail | null) => void): () => void;
  /**
   * Ruft ein eigenes Mahlzeitenfoto online als Vorschau oder vergrößert ab. Das Bild bleibt nur im
   * Speicher; ohne Netz ist das Ergebnis `offline`.
   */
  mealPhotoImage(photoId: EntityId, variant: MealPhotoVariant): Promise<OnlineResult<MealPhotoImage>>;
  /** Ob das Gerät Internet hat: zuerst der bekannte Stand, danach jede Änderung. */
  observeOnline(listener: (online: boolean) => void): () => void;
  /**
   * „Mit Partner teilen“ eines eigenen Mahlzeitenfotos in einer eigenen lokalen Transaktion samt Outbox-
   * Operation. Wirft `InvalidNutritionInputError` für ein fremdes, unbekanntes oder gelöschtes Foto.
   */
  setPhotoSharing(photoId: EntityId, sharedWithPartner: boolean): void;
  /**
   * „Foto löschen“ (Tombstone) in einer eigenen lokalen Transaktion; die Einträge bleiben. Endgültig, ohne
   * „Rückgängig“. Wirft `InvalidNutritionInputError` für ein fremdes, unbekanntes oder gelöschtes Foto.
   */
  deletePhoto(photoId: EntityId): void;
  /**
   * Vorbelegung der Mengenprüfung (Spezifikation 2, Abschnitt 6): die letzte Menge und Einheit dieses
   * Lebensmittels aus den eigenen Einträgen, sonst eine bekannte Portion, sonst 100 g bzw. 100 ml.
   */
  prefillAmount(foodRef: FoodRef, snapshot: NutritionSnapshot): AmountPrefill;
  /**
   * Speichert ein eigenes Lebensmittel (Spezifikation 2, Abschnitt 3) in einer eigenen lokalen
   * Transaktion samt Outbox-Operation. `base` ist `null` für ein neues, ein eigenes Lebensmittel für
   * genau dieses oder ein BLS- bzw. Barcode-Produkt, aus dem ein eigenes mit dieser Herkunftsreferenz wird; die
   * externen Daten bleiben unverändert. Ein Barcode-Produkt erhält die deterministische ID aus Person und
   * Barcode, ein zweites Korrigieren ändert dasselbe eigene Lebensmittel. Liefert Referenz und neue Fassung für künftige Einträge; gespeicherte
   * Einträge behalten ihren Snapshot. Wirft `InvalidNutritionInputError`, ohne etwas zu schreiben.
   */
  saveOwnFood(base: OwnFoodBase, values: FoodValues): OwnFoodChoice;
  /**
   * Löscht ein eigenes Lebensmittel (Tombstone); Einträge bleiben über ihren Snapshot nutzbar. Wirft
   * `InvalidNutritionInputError` für eines mit Barcode-Herkunft (`isOwnFoodDeletable`).
   */
  deleteOwnFood(id: EntityId): void;
  /**
   * Ob „Löschen“ für dieses eigene Lebensmittel gilt: nicht gelöscht und ohne Barcode-Herkunft. Ein Produkt
   * mit deterministischer ID ließe sich nach einem Tombstone nie wieder korrigieren (#160).
   */
  isOwnFoodDeletable(id: EntityId): boolean;
  /**
   * Barcode-Auflösung (Spezifikation 2, Abschnitt 5) in der Reihenfolge eigenes Lebensmittel mit diesem
   * Barcode, OFF-Cache, OFF-API mit 8 s Zeitüberschreitung. Persistiert wird nur der Cache-Eintrag; ein Eintrag
   * älter als 30 Tage wird im Hintergrund aktualisiert. Wirft `InvalidNutritionInputError` für einen Barcode,
   * den die Lebensmittelreferenz nicht nimmt.
   */
  resolveBarcode(barcode: string): Promise<BarcodeResolution>;
  /**
   * Die lokale Lebensmittelsuche (Spezifikation 2, Abschnitt 4) über den geöffneten BLS-Katalog und
   * die Lebensmittel dieses Kontos; „Zuletzt verwendet“ gilt für die gewählte Mahlzeit. Jede Suche liest
   * den aktuellen Stand.
   */
  foodSearch(catalog: CatalogDatabase, meal: MealKey): FoodSearch;
  /**
   * Beobachtet „Zuletzt verwendet“ der Mahlzeit und die Lebensmittelfavoriten (Spezifikation 2, Abschnitt
   * 7), je vollständig und in Rangfolge, mit vorbelegter Menge: sofort und nach jedem Commit der
   * Kontodatenbank. `null`, bis die eigene Person mit dem ersten Pull angekommen ist.
   */
  observeQuickFoods(catalog: CatalogDatabase, meal: MealKey, listener: (foods: QuickFoods | null) => void): () => void;
  /**
   * „Verwenden“ eines Lebensmittels, für das ein Favorit steht, in einer eigenen lokalen Transaktion: Ist
   * die Referenz des Favoriten verfügbar, wird seine gespeicherte Fassung auf ihre aktuellen Werte gebracht.
   */
  recordFavoriteUse(catalog: CatalogDatabase, ref: FoodRef): void;
  /**
   * Beobachtet, ob ein Lebensmittelfavorit für dieses Lebensmittel steht, auch über eine Überdeckung. Eine
   * KI-Schätzung ohne Referenz steht für das eigene Lebensmittel, das ein früheres Markieren aus ihr angelegt hat.
   */
  observeFoodFavorite(food: FavoriteTarget, listener: (marked: boolean) => void): () => void;
  /**
   * Markiert ein Lebensmittel als Lebensmittelfavorit in einer eigenen lokalen Transaktion samt
   * Outbox-Operation und liefert die Referenz des Favoriten. Eine KI-Schätzung ohne Referenz wird zuerst
   * zu einem eigenen Lebensmittel aus ihrem Snapshot. Wirft `InvalidNutritionInputError`, ohne zu schreiben.
   */
  markFoodFavorite(food: FavoriteFood): FoodRef;
  /** Entfernt die Markierung in einer eigenen lokalen Transaktion; ein erneutes Markieren bleibt möglich. */
  unmarkFoodFavorite(food: FavoriteTarget): void;
  /**
   * Beobachtet die Mahlzeitenfavoriten (Spezifikation 2, Abschnitt 7) nach Namen geordnet, je Bestandteil mit
   * aktuellen Werten oder der letzten Fassung und der üblichen Menge: sofort und nach jedem Commit der
   * Kontodatenbank. `null`, bis die eigene Person mit dem ersten Pull angekommen ist.
   */
  observeMealFavorites(catalog: CatalogDatabase, listener: (favorites: readonly MealFavoriteView[] | null) => void): () => void;
  /** Beobachtet die Favoriten, die „Favorit aktualisieren“ anbietet, nach Namen geordnet; `null` ohne eigene Person. */
  observeMealFavoriteChoices(listener: (favorites: readonly MealFavoriteChoice[] | null) => void): () => void;
  /**
   * „Als Mahlzeitenfavorit speichern“ bzw. „Favorit aktualisieren“ aus ausgewählten Einträgen einer Mahlzeit, in
   * einer eigenen lokalen Transaktion samt genau einer Operation `saveMealFavorite`. Eine KI-Schätzung wird zuerst
   * ein eigenes Lebensmittel. Liefert ID und Namen. Wirft `InvalidNutritionInputError`, ohne etwas zu schreiben.
   */
  saveMealFavorite(input: MealFavoriteSave): MealFavoriteChoice;
  /** Benennt einen Favoriten um (eine Operation `saveMealFavorite`). Wirft `InvalidNutritionInputError`, ohne zu schreiben. */
  renameMealFavorite(id: EntityId, name: string): void;
  /**
   * Löscht einen Favoriten (Tombstone) ohne Bestätigungsdialog. „Rückgängig“ legt einen neuen mit identischem
   * Inhalt an. Wirft `InvalidNutritionInputError` für einen unbekannten, fremden oder schon gelöschten Favoriten.
   */
  deleteMealFavorite(id: EntityId): MealFavoriteDeletedOutcome;
  /**
   * Übernimmt einen Mahlzeitenfavoriten aus der Prüfliste: unabhängige Einträge (Erfassungsart `mahlzeitenfavorit`)
   * in einer eigenen lokalen Transaktion samt Outbox und Tagesmeldung. Der Favorit folgt nur geänderten Fassungen
   * verfügbarer Referenzen, nie Mengen oder Abwahl. Liefert Meldung, Werte und Undo-Token; „Rückgängig“ entfernt
   * alle entstandenen Einträge. Wirft `InvalidNutritionInputError`, ohne etwas zu schreiben.
   */
  applyMealFavorite(catalog: CatalogDatabase, input: MealFavoriteApplication): NutritionEntryAddedOutcome;
}>;

/** Ergebnis von „Löschen“ eines Mahlzeitenfavoriten: „Mahlzeitenfavorit gelöscht · Rückgängig“. */
export type MealFavoriteDeletedOutcome = Readonly<{ messageKey: 'ernaehrung.mahlzeitenfavorit_geloescht'; values: Record<string, never>; undoToken: string }>;

/**
 * App-Modul „Ernährung“ (Spezifikation 2, Abschnitt 1) über der Datenbank eines Kontos. Bildschirme
 * sprechen nur mit dieser Schnittstelle, nie direkt mit Drizzle, SQLite oder Netzwerk.
 */
export function createNutrition(dependencies: NutritionDependencies): Nutrition {
  const { database } = dependencies;
  const tokens = createUndoTokens();
  const currentFoods = new WeakMap<CatalogDatabase, CurrentFoods>();
  const barcodes = createBarcodeResolver({ database, clock: dependencies.clock, source: dependencies.foodProducts });
  /** Meldung und Werte eines Befehls nach seiner Transaktion, samt Undo-Token. */
  const outcome = <K extends string, V>({ messageKey, values, undo }: Readonly<{ messageKey: K; values: V; undo: EntryUndo }>) => ({
    messageKey,
    values,
    undoToken: tokens.issue(database, (tx) => undoEntry(tx, dependencies, undo)),
  });

  return {
    addEntry: (input) => outcome(database.transaction((tx) => addEntry(tx, dependencies, input))),
    updateEntry: (entryId, change) => outcome(database.transaction((tx) => updateEntry(tx, dependencies, entryId, change))),
    deleteEntry: (entryId) => outcome(database.transaction((tx) => deleteEntry(tx, dependencies, entryId))),
    confirmPhotoDraft: (input) => database.transaction((tx) => confirmPhotoDraft(tx, dependencies, input)),
    analyzePhoto: (photo) => dependencies.photoAnalysis.analyze(photo),
    discardPhotoDraft: (draftId) => dependencies.photoAnalysis.discard(draftId),
    undo: (undoToken) => tokens.undo(undoToken),
    expire: (undoToken) => tokens.expire(undoToken),
    observeDayLog: (localDate, listener) => database.observe((tx) => readDayLog(tx, localDate), listener),
    logToday: (refresh) => nutritionTodaySource(dependencies, refresh),
    entryDetail: (entryId) => database.read((tx) => readEntryDetail(tx, entryId)),
    observeMealPhoto: (photoId, listener) => database.observe((tx) => readMealPhotoDetail(tx, photoId), listener),
    mealPhotoImage: (photoId, variant) => dependencies.photoImages(photoId, variant),
    observeOnline: (listener) => dependencies.observeOnline(listener),
    setPhotoSharing: (photoId, sharedWithPartner) => database.transaction((tx) => setPhotoSharing(tx, dependencies, photoId, sharedWithPartner)),
    deletePhoto: (photoId) => database.transaction((tx) => deletePhoto(tx, dependencies, photoId)),
    prefillAmount: (foodRef, snapshot) =>
      amountPrefill(snapshot, database.read((tx) => latestAmountOf(tx, EntityId.parse(requireOwnPerson(tx).id), foodRef))),
    saveOwnFood: (base, values) => database.transaction((tx) => saveOwnFood(tx, dependencies, base, values)),
    deleteOwnFood: (id) => database.transaction((tx) => deleteOwnFood(tx, dependencies, id)),
    isOwnFoodDeletable: (id) => database.read((tx) => isOwnFoodDeletable(tx, id)),
    resolveBarcode: (barcode) => barcodes.resolve(barcode),
    foodSearch: (catalog, meal) =>
      createFoodSearch({
        catalog,
        account: {
          search: (query, limit) => database.read((tx) => searchOwnFoods(tx, query, limit)),
          searchProducts: (query, limit) => database.read((tx) => searchCachedProducts(tx, query, limit)),
          overlaidOrigins: () => database.read(overlaidOrigins),
          quickFoods: () => database.read((tx) => quickFoodsOf(tx, catalog, meal)) ?? { recent: [], favorites: [] },
        },
      }),
    observeQuickFoods: (catalog, meal, listener) => database.observe((tx) => quickFoodsOf(tx, catalog, meal), listener),
    recordFavoriteUse: (catalog, ref) =>
      database.transaction((tx) => refreshFoodFavorites(tx, dependencies, currentFoodsOf(catalog), ref)),
    observeFoodFavorite: (food, listener) => database.observe((tx) => readOwnPerson(tx) !== undefined && isFoodFavorite(tx, food), listener),
    markFoodFavorite: (food) => database.transaction((tx) => markFoodFavorite(tx, dependencies, food)),
    unmarkFoodFavorite: (food) => database.transaction((tx) => unmarkFoodFavorite(tx, dependencies, food)),
    observeMealFavorites: (catalog, listener) =>
      database.observe((tx) => {
        const person = readOwnPerson(tx);
        return person === undefined ? null : mealFavoritesOf(tx, currentFoodsOf(catalog), EntityId.parse(person.id));
      }, listener),
    observeMealFavoriteChoices: (listener) =>
      database.observe((tx) => {
        const person = readOwnPerson(tx);
        return person === undefined ? null : mealFavoriteChoices(tx, EntityId.parse(person.id));
      }, listener),
    saveMealFavorite: (input) => database.transaction((tx) => saveMealFavorite(tx, dependencies, input)),
    renameMealFavorite: (id, name) => database.transaction((tx) => renameMealFavorite(tx, dependencies, id, name)),
    deleteMealFavorite: (id) => {
      const content = database.transaction((tx) => deleteMealFavorite(tx, dependencies, id));
      return {
        messageKey: 'ernaehrung.mahlzeitenfavorit_geloescht',
        values: {},
        undoToken: tokens.issue(database, (tx) => restoreMealFavorite(tx, dependencies, content)),
      };
    },
    applyMealFavorite: (catalog, input) => outcome(database.transaction((tx) => applyMealFavorite(tx, dependencies, currentFoodsOf(catalog), input))),
  };

  /** Auflösung der Referenzen über diesem Katalog; je Katalog einmal gebaut. */
  function currentFoodsOf(catalog: CatalogDatabase): CurrentFoods {
    let foods = currentFoods.get(catalog);
    if (foods === undefined) currentFoods.set(catalog, (foods = createCurrentFoods(createBlsCatalog(catalog))));
    return foods;
  }

  /** Beide Listen des Hinzufügen-Bildschirms; `null` ohne eigene Person. „Zuletzt verwendet“ endet heute. */
  function quickFoodsOf(tx: ReadContext, catalog: CatalogDatabase, meal: MealKey): QuickFoods | null {
    const person = readOwnPerson(tx);
    if (person === undefined) return null;
    const personId = EntityId.parse(person.id);
    const foods = currentFoodsOf(catalog);
    return { recent: recentFoods(tx, foods, personId, meal, dependencies.clock.read().localDate), favorites: favoriteFoods(tx, foods, personId) };
  }
}
