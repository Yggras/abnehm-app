import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { StyleSheet, Text, type LayoutChangeEvent, type View, type ViewStyle } from 'react-native';

import { Sheet } from './Sheet';

// Sheet in voller Höhe (Gerätelauf #214): Im eigenen Fenster misst `RNHostView` den Inhalt an sich selbst, eine
// lange Liste wurde so hoch wie ihr Inhalt und scrollte nicht. Der Inhalt kommt deshalb erst dazu, wenn der Host
// die Höhe des nativen Containers gemeldet hat, und bekommt diese Höhe fest. Die nativen Teile von `@expo/ui`
// ersetzt der Test; der Host meldet seine Größe wie auf dem Gerät über `onLayout`.
jest.mock('@expo/ui', () => {
  const { View: MockView } = jest.requireActual<{ View: typeof View }>('react-native');
  return {
    BottomSheet: ({ isPresented, children }: { isPresented: boolean; children: ReactNode }) => (isPresented ? children : null),
    RNHostView: ({ children, onLayout }: { children: ReactNode; onLayout?: (event: LayoutChangeEvent) => void }) => (
      <MockView testID="host" onLayout={onLayout}>
        {children}
      </MockView>
    ),
  };
});

const hostLayout = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 371, height } } });

async function openFullSheet() {
  await render(
    <Sheet visible height="full" onClose={jest.fn()}>
      <Text>Baupläne</Text>
    </Sheet>,
  );
}

/** Stil der Inhaltsfläche: das einzige Kind des Hosts. */
const contentStyle = () => {
  const [content] = screen.getByTestId('host').children;
  return StyleSheet.flatten((content as { props: { style?: unknown } }).props.style as ViewStyle);
};

test('voll: Der Inhalt erscheint erst mit der Höhe, die der native Container meldet', async () => {
  await openFullSheet();
  expect(screen.queryByText('Baupläne')).toBeNull();

  await act(() => fireEvent(screen.getByTestId('host'), 'layout', hostLayout(607)));

  expect(screen.getByText('Baupläne')).toBeOnTheScreen();
  expect(contentStyle()).toMatchObject({ height: 607 });
});

test('voll: Der Inhalt folgt späteren Höhen des Containers', async () => {
  await openFullSheet();
  await act(() => fireEvent(screen.getByTestId('host'), 'layout', hostLayout(801.5)));
  await act(() => fireEvent(screen.getByTestId('host'), 'layout', hostLayout(777.5)));

  expect(contentStyle()).toMatchObject({ height: 777.5 });
});

test('nach Inhalt: Der Inhalt steht sofort da, ohne auf den Container zu warten', async () => {
  await render(
    <Sheet visible onClose={jest.fn()}>
      <Text>Momo</Text>
    </Sheet>,
  );

  expect(screen.getByText('Momo')).toBeOnTheScreen();
});
