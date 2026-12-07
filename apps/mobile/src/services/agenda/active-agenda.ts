interface ActiveAgenda<T> {
  reconcile(): Promise<T>;
}

/**
 * Si la agenda se reemplazó mientras se registraba el push o se recuperaba la app, se sigue
 * con la nueva. Los errores de una agenda estable y los cambios de cuenta siguen siendo errores.
 */
export async function reconcileActiveAgenda<T>(
  current: () => ActiveAgenda<T> | null,
  assertContext: () => void,
): Promise<T | undefined> {
  for (let attempt = 0; attempt < 3; attempt++) {
    assertContext();
    const active = current();
    if (!active) return undefined;
    try {
      const coverage = await active.reconcile();
      assertContext();
      if (current() === active) return coverage;
    } catch (error) {
      assertContext();
      if (current() === active) throw error;
    }
  }
  throw new Error('La agenda cambió durante la actualización. Vuelve a intentarlo.');
}
