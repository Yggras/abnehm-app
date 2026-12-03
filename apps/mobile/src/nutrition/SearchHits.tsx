import { foodRefKey } from '@abnehm/contracts/nutrition';

import { ListGroup, ListRow, Text } from '../design';
import type { FoodSearchHit } from './food-search';
import { markNames, nutritionTexts } from './texts';

// Treffer der lokalen Lebensmittelsuche (Spezifikation 2, Abschnitt 4): Name, kcal je 100 g bzw. 100 ml und
// Quellenmarke. Der Hinzufügen-Bildschirm und die Suche des Fotoentwurfs (#163) teilen sie.

export function SearchHits({
  hits,
  query,
  onSelect,
  onCreate,
}: {
  hits: readonly FoodSearchHit[];
  query: string;
  onSelect: (hit: FoodSearchHit) => void;
  /** Ohne Treffer „Eigenes Lebensmittel anlegen“ mit dem Suchtext als Namen; ohne Angabe nur der Satz. */
  onCreate?: (name: string) => void;
}) {
  if (hits.length === 0) {
    // Ohne Treffer: „Eigenes Lebensmittel anlegen“ mit dem Suchtext als Namen (Spezifikation 2, Abschnitt 4).
    return (
      <>
        <Text tone="inkMuted">{nutritionTexts.noHits(query)}</Text>
        {onCreate === undefined ? null : (
          <ListGroup>
            <ListRow icon="pencil" title={nutritionTexts.createNamed(query)} onPress={() => onCreate(query)} />
          </ListGroup>
        )}
      </>
    );
  }
  return (
    <ListGroup>
      {hits.map((hit) => {
        const per100 = nutritionTexts.per100(hit.kcalPer100, hit.snapshot.baseUnit);
        // Quellenmarke in derselben Zeile: So passen auf das iPhone SE mit Tastatur mehr Treffer.
        return (
          <ListRow
            key={foodRefKey(hit.ref)}
            title={hit.snapshot.name}
            subtitle={`${per100} · ${markNames[hit.mark]}`}
            onPress={() => onSelect(hit)}
            accessibilityLabel={`${hit.snapshot.name}, ${per100}, ${markNames[hit.mark]}`}
          />
        );
      })}
    </ListGroup>
  );
}
