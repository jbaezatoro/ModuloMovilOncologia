/// <reference types="jest" />

import { fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';

import { DateTimePickerField } from '../components/DateTimePickerField';
import { ThemeProvider } from '../providers/ThemeProvider';

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async () => null),
  setItem: jest.fn(async () => undefined),
}));
jest.mock('@react-native-community/datetimepicker', () => ({
  __esModule: true,
  default: () => null,
}));

const onChange = jest.fn();
function BirthField({ initial }: { initial: string | null }) {
  const [value, setValue] = useState(initial);
  return (
    <ThemeProvider>
      <DateTimePickerField
        mode="date"
        label="Fecha de nacimiento"
        value={value}
        onChange={(next) => {
          onChange(next);
          setValue(next);
        }}
      />
    </ThemeProvider>
  );
}
const toggle = 'Escribir fecha con teclado para Fecha de nacimiento';
const input = 'Campo de texto fecha para Fecha de nacimiento';

describe('DateTimePickerField, fechas en formato DD-MM-AAAA', () => {
  beforeEach(() => onChange.mockClear());

  it('muestra la fecha una sola vez, sin el formato interno', async () => {
    await render(<BirthField initial="2004-11-15" />);
    expect(screen.getByText('15-11-2004')).toBeTruthy();
    expect(screen.queryByText(/2004-11-15/)).toBeNull();
    expect(screen.getByLabelText('Fecha de nacimiento, 15-11-2004')).toBeTruthy();
  });

  it('se escribe con el teclado como se muestra y conserva el formato interno', async () => {
    await render(<BirthField initial="2004-11-15" />);
    await fireEvent.press(screen.getByRole('button', { name: toggle }));
    expect(screen.getByLabelText(input).props.value).toBe('15-11-2004');
    await fireEvent.changeText(screen.getByLabelText(input), '03-02-1960');
    expect(onChange).toHaveBeenLastCalledWith('1960-02-03');
    await fireEvent.press(screen.getByText('Aplicar fecha'));
    expect(onChange).toHaveBeenLastCalledWith('1960-02-03');
    expect(screen.getByText('03-02-1960')).toBeTruthy();
  });

  it.each(['31-02-2004', '2004-11-15', '15-11'])(
    'rechaza %s y explica el formato',
    async (text) => {
      await render(<BirthField initial={null} />);
      await fireEvent.press(screen.getByRole('button', { name: toggle }));
      await fireEvent.changeText(screen.getByLabelText(input), text);
      await fireEvent.press(screen.getByText('Aplicar fecha'));
      expect(onChange).not.toHaveBeenCalled();
      expect(screen.getByText(/formato DD-MM-AAAA/)).toBeTruthy();
    },
  );
});
