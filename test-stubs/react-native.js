// Reemplazo mínimo de react-native para Vitest. El paquete real está escrito con Flow
// y Vite no sabe leerlo, así que las pruebas en Node usan esta versión vacía.
module.exports = {
  Platform: { OS: 'android', select: (objs) => objs.android || objs.default },
};
