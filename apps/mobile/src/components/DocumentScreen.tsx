import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useAppTheme } from '../providers/ThemeProvider';

/** Pantalla para ver un documento, solo una barra de herramientas, sin el encabezado de la app ni tarjeta. */
export function DocumentScreen({ children }: { children: ReactNode }) {
  const {
    theme: { colors },
  } = useAppTheme();
  return (
    <SafeAreaView
      testID="document-fullscreen"
      style={[styles.screen, { backgroundColor: colors.surface }]}
    >
      <StatusBar hidden />
      {children}
    </SafeAreaView>
  );
}
const styles = StyleSheet.create({ screen: { flex: 1 } });
