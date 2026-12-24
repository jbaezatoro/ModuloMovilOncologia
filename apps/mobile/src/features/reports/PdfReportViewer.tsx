import { AppIcon as Feather } from '../../components/AppIcon';
import { File } from 'expo-file-system';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { WebView } from 'react-native-webview';
import { PDF_VIEWER_ORIGINS, isAllowedViewerUrl } from './pdf-viewer-security';
import { captureShareContext, confirmIdentifiedShare } from './share-notice';

import { DocumentScreen } from '../../components/DocumentScreen';
import { BodyText, VisualButton } from '../../components/Visual';
import * as reportStorage from '../../data/local/files/report-storage';
import { clinicalFileLease, readClinicalFile } from '../../data/sync/file-protection';
import { useLocalData } from '../../providers/LocalDataProvider';
import { useAppTheme } from '../../providers/ThemeProvider';
import { theme } from '../../theme';

import { buildPdfJsHtml } from './pdf-viewer-html';
import { getPdfJob } from './pdf-generation-jobs';
import { takeRenderedPdf } from './rendered-pdf-cache';
export { buildPdfJsHtml } from './pdf-viewer-html';

export function PdfReportViewer() {
  const { uri, filename, jobId } = useLocalSearchParams<{
    uri?: string;
    filename?: string;
    periodDays?: string;
    /** Reporte que se está creando, pedido desde «Mis reportes» (ver pdf-generation-jobs). */
    jobId?: string;
  }>();

  const { theme: appTheme } = useAppTheme();
  const styles = createStyles(appTheme.colors);
  const { patientId, manager } = useLocalData();
  const { fontScale } = useWindowDimensions();

  const webViewRef = useRef<WebView<object>>(null);
  const [pdfBase64, setPdfBase64] = useState<string | null>(null);
  const [loading, setLoading] = useState(!jobId);
  // Archivo a leer: el reporte guardado que se abrió, o el recién generado si no quedó en memoria.
  const [sourceUri, setSourceUri] = useState<string | null>(uri ?? null);
  const [jobState, setJobState] = useState<'none' | 'generating' | 'ready' | 'failed'>(
    jobId ? 'generating' : 'none',
  );
  const [viewerFailed, setViewerFailed] = useState(false);
  const [docRendered, setDocRendered] = useState(false);
  // Si el PDF todavía se está creando, pdf.js se carga antes y el PDF se le pasa cuando esté listo.
  const [shellHtml] = useState(() => (jobId ? buildPdfJsHtml() : null));
  const shellReadyRef = useRef(false);
  const pendingPdfRef = useRef<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [zoomPct, setZoomPct] = useState(100);
  const [sharing, setSharing] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [resolvedUri, setResolvedUri] = useState<string | null>(uri ?? null);

  function flushPendingPdf() {
    const pending = pendingPdfRef.current;
    if (!pending || !shellReadyRef.current || !webViewRef.current) return;
    pendingPdfRef.current = null;
    // El base64 solo tiene letras, números y + / =, así que puede ir entre comillas simples sin problema.
    webViewRef.current.injectJavaScript(`window.qcLoadPdf('${pending}'); true;`);
  }

  // El PDF se está creando, se espera y se le pasa al visor, que ya está cargado.
  useEffect(() => {
    if (!jobId) return;
    let active = true;
    const startPatient = manager?.getPatientId?.() ?? patientId;
    const startEpoch = manager?.getContextEpoch?.() ?? 0;
    const job = getPdfJob(jobId, startPatient);
    if (!job) {
      setJobState('failed');
      setFileError('Este reporte ya no está disponible. Vuelve a generarlo desde Mis reportes.');
      return;
    }
    job.then(
      (res) => {
        const samePatient = (manager?.getPatientId?.() ?? patientId) === startPatient;
        const sameEpoch = (manager?.getContextEpoch?.() ?? 0) === startEpoch;
        if (!active || !samePatient || !sameEpoch) return;
        setResolvedUri(res.persistentUri);
        setJobState('ready');
        const rendered = takeRenderedPdf(res.persistentUri, startPatient);
        if (rendered) {
          pendingPdfRef.current = rendered;
          flushPendingPdf();
        } else {
          setSourceUri(res.persistentUri);
        }
      },
      () => {
        if (!active) return;
        setJobState('failed');
        setFileError(
          'No se pudo generar el reporte PDF en este dispositivo. Vuelve a Mis reportes e inténtalo de nuevo.',
        );
      },
    );
    return () => {
      active = false;
    };
    // Se espera el PDF una sola vez cada vez que se abre el visor.
  }, [jobId]);

  useEffect(() => {
    // Si el PDF se acaba de crear, el archivo solo se lee cuando no quedó guardado en memoria.
    if (jobId && !sourceUri) return;
    let active = true;
    const startPatient = manager?.getPatientId?.() ?? patientId;
    const startEpoch = manager?.getContextEpoch?.() ?? 0;
    const uri = sourceUri ?? undefined;

    async function loadPdf() {
      setLoading(true);
      setFileError(null);
      setPdfBase64(null);
      try {
        // 1. Se carga el PDF guardado, revisando que sea de este paciente
        if (uri || filename) {
          try {
            let targetFile: File;
            let canonicalUri = uri ?? '';
            if (startPatient && typeof reportStorage.resolvePatientReportFile === 'function') {
              const resolved = reportStorage.resolvePatientReportFile(startPatient, {
                filename,
                uri,
              });
              targetFile = resolved.file;
              canonicalUri = resolved.canonicalUri;
            } else {
              if (uri && startPatient && uri.includes('/reportes_locales/')) {
                const match = uri.match(
                  /[/\\]reportes_locales[/\\](?:[0-9a-f]{24}[/\\])?([^/\\]+)[/\\]/,
                );
                if (match && match[1] !== startPatient) {
                  throw new Error('El reporte solicitado pertenece a otro paciente.');
                }
              }
              canonicalUri =
                uri || (filename && startPatient ? `/reports/${startPatient}/${filename}` : '');
              targetFile = new File(canonicalUri);
            }
            if (active) {
              setResolvedUri(canonicalUri);
            }

            const assertCurrent = clinicalFileLease(canonicalUri);
            assertCurrent();
            // Reporte recién creado: se usa la copia en memoria y no hace falta leer ni descifrar el archivo.
            const justRendered = takeRenderedPdf(uri, startPatient);
            if (justRendered) {
              if (active) setPdfBase64(justRendered);
              return;
            }
            const encryptedBytes = await targetFile.bytes();
            const midPatient = manager?.getPatientId?.() ?? patientId;
            const midEpoch = manager?.getContextEpoch?.() ?? 0;
            if (!active || midPatient !== startPatient || midEpoch !== startEpoch) {
              return;
            }
            const decryptedBytes = await readClinicalFile(canonicalUri, encryptedBytes);
            const endPatient = manager?.getPatientId?.() ?? patientId;
            const endEpoch = manager?.getContextEpoch?.() ?? 0;
            if (!active || endPatient !== startPatient || endEpoch !== startEpoch) {
              return;
            }

            // Se convierte por bloques, que es mucho más rápido que unir el PDF byte por byte.
            let binary = '';
            const len = decryptedBytes.byteLength;
            for (let i = 0; i < len; i += 0x8000) {
              binary += String.fromCharCode.apply(
                null,
                Array.from(decryptedBytes.subarray(i, Math.min(i + 0x8000, len))),
              );
            }
            const b64 =
              typeof btoa === 'function'
                ? btoa(binary)
                : Buffer.from(decryptedBytes).toString('base64');
            if (active) {
              setPdfBase64(b64);
            }
          } catch (fileErr) {
            if (active) {
              setFileError(
                fileErr instanceof Error
                  ? fileErr.message
                  : 'No se pudo leer el archivo binario PDF en este dispositivo.',
              );
            }
          }
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadPdf();
    return () => {
      active = false;
    };
  }, [patientId, manager, filename, sourceUri, jobId, retryCount]);

  const handleShare = async () => {
    const shareTargetUri = resolvedUri ?? uri;
    if (!shareTargetUri || sharing) return;
    if (!(await confirmIdentifiedShare(captureShareContext(manager, patientId)))) return;
    setSharing(true);
    setShareFeedback(null);
    try {
      const res = await reportStorage.shareReportFile(shareTargetUri, 'pdf');
      if (res === 'shared_sheet_opened') {
        AccessibilityInfo.announceForAccessibility('Menú para compartir reporte abierto.');
      }
    } catch (e) {
      setShareFeedback(e instanceof Error ? e.message : 'No se pudo compartir el reporte.');
    } finally {
      setSharing(false);
    }
  };

  const handlePrevPage = () => {
    webViewRef.current?.injectJavaScript('window.prevPage(); true;');
  };

  const handleNextPage = () => {
    webViewRef.current?.injectJavaScript('window.nextPage(); true;');
  };

  const handleZoomIn = () => {
    webViewRef.current?.injectJavaScript('window.zoomIn(); true;');
  };

  const handleZoomOut = () => {
    webViewRef.current?.injectJavaScript('window.zoomOut(); true;');
  };

  const handleResetZoom = () => {
    webViewRef.current?.injectJavaScript('window.resetZoom(); true;');
  };

  const handleWebViewMessage = (event: { nativeEvent: { data: string } }) => {
    try {
      const data = JSON.parse(event.nativeEvent.data);
      if (data.type === 'READY') {
        shellReadyRef.current = true;
        flushPendingPdf();
      } else if (data.type === 'PAGE_UPDATE') {
        if (data.rendered) setDocRendered(true);
        if (typeof data.current === 'number') setCurrentPage(data.current);
        if (typeof data.total === 'number') setTotalPages(data.total);
        if (typeof data.zoom === 'number') setZoomPct(Math.round(data.zoom * 100));
      } else if (data.type === 'ERROR') {
        setFileError('No se pudo mostrar el PDF. Vuelve a intentarlo.');
        setViewerFailed(true);
        setPdfBase64(null);
      }
    } catch {
      // Mensaje con formato desconocido: se ignora
    }
  };

  // HTML del visor de PDF que corre en el WebView (si falla, se avisa y no se muestra otra cosa)
  const usingShell = !pdfBase64 && !!shellHtml && jobState !== 'failed' && !sourceUri;
  const pdfJsHtml = viewerFailed
    ? null
    : pdfBase64
      ? buildPdfJsHtml(pdfBase64)
      : usingShell
        ? shellHtml
        : null;
  // La barra aparece desde el principio para que el visor no cambie de tamaño al abrir el
  // documento (y no tenga que redibujar la página). Sus botones se activan cuando está listo.
  const showControls = !loading && !!pdfJsHtml;
  const controlsReady = !!pdfBase64 || docRendered;
  const shareUri = resolvedUri ?? uri ?? null;

  return (
    <DocumentScreen>
      {/* Barra superior */}
      <View style={styles.toolbar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Volver a la lista de reportes"
          onPress={() => router.back()}
          style={({ pressed }) => [styles.toolbarBtn, pressed && styles.pressed]}
        >
          <Feather name="arrow-left" size={20} color={appTheme.colors.text} />
          {fontScale < 1.3 ? <Text style={styles.toolbarBtnText}>Volver</Text> : null}
        </Pressable>

        {/* Botón de compartir */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Compartir reporte PDF con tu médico"
          disabled={sharing || !shareUri}
          onPress={handleShare}
          style={({ pressed }) => [
            styles.toolbarBtn,
            styles.shareBtn,
            pressed && styles.pressed,
            (sharing || !shareUri) && styles.disabled,
          ]}
        >
          <Feather name="share-2" size={18} color={appTheme.colors.primary} />
          <Text style={styles.shareBtnText}>Compartir</Text>
        </Pressable>
      </View>

      {/* Botones de página y zoom */}
      {showControls ? (
        <View style={styles.viewerControls}>
          <View style={styles.controlGroup}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Página anterior"
              disabled={!controlsReady || currentPage <= 1}
              onPress={handlePrevPage}
              style={({ pressed }) => [
                styles.navBtn,
                pressed && styles.pressed,
                (!controlsReady || currentPage <= 1) && styles.disabled,
              ]}
            >
              <Feather name="chevron-left" size={18} color={appTheme.colors.text} />
            </Pressable>

            <Text style={styles.pageIndicator}>
              Página {currentPage} de {totalPages}
            </Text>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Página siguiente"
              disabled={!controlsReady || currentPage >= totalPages}
              onPress={handleNextPage}
              style={({ pressed }) => [
                styles.navBtn,
                pressed && styles.pressed,
                (!controlsReady || currentPage >= totalPages) && styles.disabled,
              ]}
            >
              <Feather name="chevron-right" size={18} color={appTheme.colors.text} />
            </Pressable>
          </View>

          <View style={styles.controlGroup}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Reducir zoom"
              disabled={!controlsReady}
              onPress={handleZoomOut}
              style={({ pressed }) => [
                styles.navBtn,
                pressed && styles.pressed,
                !controlsReady && styles.disabled,
              ]}
            >
              <Feather name="minus" size={16} color={appTheme.colors.text} />
            </Pressable>

            <Text style={styles.zoomIndicator}>{zoomPct}%</Text>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Aumentar zoom"
              disabled={!controlsReady}
              onPress={handleZoomIn}
              style={({ pressed }) => [
                styles.navBtn,
                pressed && styles.pressed,
                !controlsReady && styles.disabled,
              ]}
            >
              <Feather name="plus" size={16} color={appTheme.colors.text} />
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Ajustar zoom al 100%"
              disabled={!controlsReady}
              onPress={handleResetZoom}
              style={({ pressed }) => [
                styles.resetBtn,
                pressed && styles.pressed,
                !controlsReady && styles.disabled,
              ]}
            >
              <Text style={styles.resetBtnText}>Ajustar</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {shareFeedback ? (
        <View style={styles.feedbackBanner}>
          <Feather name="alert-circle" size={18} color={appTheme.colors.error} />
          <Text style={styles.feedbackText}>{shareFeedback}</Text>
        </View>
      ) : null}

      {loading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color={appTheme.colors.primary} />
          <BodyText style={{ marginTop: 12 }}>Cargando informe médico…</BodyText>
        </View>
      ) : (
        /* Visor de PDF dentro de un WebView */
        <View style={styles.webViewContainer}>
          {pdfJsHtml ? (
            <WebView
              ref={webViewRef}
              originWhitelist={PDF_VIEWER_ORIGINS}
              onShouldStartLoadWithRequest={(request) => isAllowedViewerUrl(request.url)}
              source={{ html: pdfJsHtml, baseUrl: 'file:///android_asset/' }}
              style={styles.webView}
              scalesPageToFit
              javaScriptEnabled
              domStorageEnabled
              allowFileAccess={false}
              // Solo sirve para que pdf.js cargue su worker desde los archivos de la app. No da acceso a nada más.
              allowFileAccessFromFileURLs
              allowUniversalAccessFromFileURLs={false}
              onMessage={handleWebViewMessage}
            />
          ) : null}
          {pdfJsHtml && usingShell && !docRendered ? (
            <View style={styles.generatingOverlay} accessibilityLiveRegion="polite">
              <ActivityIndicator size="large" color={appTheme.colors.primary} />
              <BodyText style={{ marginTop: 12, textAlign: 'center' }}>
                {jobState === 'ready' ? 'Abriendo el reporte PDF…' : 'Generando el reporte PDF…'}
              </BodyText>
            </View>
          ) : null}
          {pdfJsHtml ? null : (
            <ScrollView
              contentContainerStyle={[styles.centerContainer, { flexGrow: 1, flex: undefined }]}
            >
              <Feather name="alert-triangle" size={48} color={appTheme.colors.warning} />
              <Text style={styles.errorTitle}>
                {jobState === 'failed'
                  ? 'No se pudo generar el reporte PDF'
                  : 'No se pudo abrir el archivo PDF original en el visor integrado'}
              </Text>
              <BodyText style={{ marginTop: 8, textAlign: 'center' }}>
                {fileError ??
                  'No fue posible leer o descifrar el documento PDF guardado en este dispositivo.'}
              </BodyText>
              <View style={{ marginTop: 16, width: '100%', gap: theme.spacing.sm }}>
                {jobState === 'failed' ? (
                  <VisualButton label="Volver a Mis reportes" onPress={() => router.back()} />
                ) : (
                  <VisualButton
                    label="Reintentar lectura"
                    onPress={() => {
                      setViewerFailed(false);
                      // Si el visor falla, el reporte recién creado se vuelve a leer desde el archivo.
                      if (jobId && resolvedUri) setSourceUri(resolvedUri);
                      setRetryCount((c) => c + 1);
                    }}
                  />
                )}
              </View>
            </ScrollView>
          )}
        </View>
      )}
    </DocumentScreen>
  );
}

function createStyles(colors: ReturnType<typeof useAppTheme>['theme']['colors']) {
  return StyleSheet.create({
    toolbar: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: theme.spacing.sm,
      paddingVertical: theme.spacing.xs,
      backgroundColor: colors.surface,
      borderBottomWidth: 1,
      borderColor: colors.border,
      gap: theme.spacing.xs,
    },
    viewerControls: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: theme.spacing.sm,
      paddingVertical: 6,
      backgroundColor: colors.mutedSurface,
      borderRadius: theme.radius.sm,
      borderWidth: 1,
      borderColor: colors.border,
      marginBottom: theme.spacing.xs,
    },
    controlGroup: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 6,
    },
    navBtn: {
      minWidth: 48,
      minHeight: 48,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      alignItems: 'center',
      justifyContent: 'center',
    },
    resetBtn: {
      paddingHorizontal: 8,
      minHeight: 48,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      alignItems: 'center',
      justifyContent: 'center',
    },
    resetBtnText: {
      fontFamily: 'NunitoSans-Bold',
      fontSize: 12,
      color: colors.primary,
      fontWeight: '700',
    },
    pageIndicator: {
      fontFamily: 'NunitoSans-SemiBold',
      fontSize: 13,
      color: colors.text,
      fontWeight: '600',
      minWidth: 80,
      textAlign: 'center',
    },
    zoomIndicator: {
      fontFamily: 'NunitoSans-SemiBold',
      fontSize: 12,
      color: colors.secondary,
      fontWeight: '600',
      minWidth: 40,
      textAlign: 'center',
    },
    toolbarBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      minHeight: 48,
      paddingHorizontal: 10,
      borderRadius: theme.radius.sm,
    },
    toolbarBtnText: {
      fontFamily: 'NunitoSans-SemiBold',
      fontSize: 14,
      color: colors.text,
      fontWeight: '600',
    },
    shareBtn: {
      backgroundColor: colors.primaryContainer,
    },
    shareBtnText: {
      fontFamily: 'NunitoSans-Bold',
      fontSize: 13,
      color: colors.primary,
      fontWeight: '700',
    },
    feedbackBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: colors.errorContainer,
      padding: theme.spacing.sm,
      borderRadius: theme.radius.sm,
      marginBottom: theme.spacing.sm,
    },
    feedbackText: {
      fontFamily: 'NunitoSans-Regular',
      fontSize: 13,
      color: colors.error,
      flex: 1,
    },
    centerContainer: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      padding: theme.spacing.xl,
    },
    errorTitle: {
      fontFamily: 'NunitoSans-Bold',
      fontSize: 16,
      fontWeight: '700',
      color: colors.text,
      textAlign: 'center',
      marginTop: 12,
    },
    generatingOverlay: {
      position: 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      alignItems: 'center',
      justifyContent: 'center',
      padding: theme.spacing.lg,
      backgroundColor: colors.surface,
    },
    webViewContainer: {
      flex: 1,
      borderRadius: theme.radius.sm,
      overflow: 'hidden',
      borderWidth: 1.5,
      borderColor: colors.border,
      backgroundColor: '#FFFFFF',
    },
    webView: {
      flex: 1,
      backgroundColor: '#FFFFFF',
    },
    pressed: {
      opacity: 0.7,
    },
    disabled: {
      opacity: 0.4,
    },
  });
}
