import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert } from 'react-native';

import { Screen } from '../../components/Screen';
import { BodyText, DetailRow, InfoCard, SectionTitle, VisualButton } from '../../components/Visual';
import {
  clearAllPatientReports,
  getPatientReportList,
} from '../../data/local/files/report-storage';
import { useFocusedValue } from '../../hooks/use-local-query';
import { useLocalData } from '../../providers/LocalDataProvider';
import { EducationStatusRevisionContext } from '../../providers/QueryRevision';
import {
  EDUCATION_MAX_COPIES,
  EDUCATION_MAX_MEGABYTES,
} from '../education/education-storage-limits';
import { formatBytes } from '../../utils/format-bytes';

export function StorageManagementScreen() {
  const { patientId, repository, trackOperation } = useLocalData();
  const [cleaningReports, setCleaningReports] = useState(false);

  const loadStorageInfo = useCallback(async () => {
    if (!patientId || !repository) {
      return {
        reportsCount: 0,
        reportsBytes: 0,
        copiesCount: 0,
        copiesBytes: 0,
      };
    }

    const reports = await getPatientReportList(patientId);
    const reportsBytes = reports.reduce((sum, r) => sum + (r.sizeBytes || 0), 0);

    const copies = await repository.education.listLocalCopies();
    const activeCopies = copies.filter((c) => c.estado === 'descargado' && !c.retiradoEn);
    const copiesBytes = activeCopies.reduce((sum, c) => sum + (c.tamanoBytes || 0), 0);

    return {
      reportsCount: reports.length,
      reportsBytes,
      copiesCount: activeCopies.length,
      copiesBytes,
    };
  }, [patientId, repository]);

  const { value: storageInfo, refresh } = useFocusedValue(
    loadStorageInfo,
    {
      reportsCount: 0,
      reportsBytes: 0,
      copiesCount: 0,
      copiesBytes: 0,
    },
    {
      queryKey: `${patientId ?? 'default'}:storage:info`,
      context: EducationStatusRevisionContext,
    },
  );

  const handleClearReports = () => {
    if (!patientId) return;

    Alert.alert(
      '¿Eliminar reportes generados?',
      'Esta acción eliminará los archivos de resumen clínico (PDF y Excel) guardados en este teléfono. No afecta tus registros médicos ni tus guías educativas.',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Eliminar reportes',
          style: 'destructive',
          onPress: async () => {
            setCleaningReports(true);
            try {
              await trackOperation(async () => {
                await clearAllPatientReports(patientId);
              });
              await refresh();
            } catch {
              Alert.alert('Error', 'No se pudieron eliminar todos los reportes.');
            } finally {
              setCleaningReports(false);
            }
          },
        },
      ],
    );
  };

  return (
    <Screen mascotPose="resumen" title="Almacenamiento">
      <SectionTitle>Espacio usado en este teléfono</SectionTitle>
      <InfoCard>
        <DetailRow
          label="Espacio total"
          value={formatBytes((storageInfo?.reportsBytes || 0) + (storageInfo?.copiesBytes || 0))}
        />
      </InfoCard>

      <SectionTitle>Reportes clínicos generados</SectionTitle>
      <InfoCard>
        <DetailRow
          label="Archivos generados"
          value={`${storageInfo?.reportsCount ?? 0} reportes (${formatBytes(storageInfo?.reportsBytes ?? 0)})`}
        />
        <BodyText>
          Los reportes PDF y Excel se guardan en este teléfono para que puedas verlos sin conexión.
          Puedes borrarlos en cualquier momento sin perder tus datos de salud.
        </BodyText>
        <VisualButton
          label={cleaningReports ? 'Eliminando…' : 'Eliminar reportes generados'}
          disabled={cleaningReports || (storageInfo?.reportsCount ?? 0) === 0}
          onPress={handleClearReports}
        />
      </InfoCard>

      <SectionTitle>Guías educativas descargadas</SectionTitle>
      <InfoCard>
        <DetailRow
          label="Guías guardadas"
          value={`${storageInfo?.copiesCount ?? 0} guías (${formatBytes(storageInfo?.copiesBytes ?? 0)})`}
        />
        <BodyText>
          Son las guías que la app guarda automáticamente y las que tú eliges conservar para verlas
          sin conexión.
        </BodyText>
        <VisualButton
          label="Administrar guías educativas"
          secondary
          onPress={() => router.push('/educacion/copias')}
        />
      </InfoCard>

      <SectionTitle>Espacio para guías</SectionTitle>
      <InfoCard>
        <BodyText>
          Para no llenar tu teléfono, QuimioCare guarda hasta {EDUCATION_MAX_COPIES} guías o{' '}
          {EDUCATION_MAX_MEGABYTES} MB. Al llegar al límite, se borran las que llevas más tiempo sin
          abrir, salvo las que elegiste conservar.
        </BodyText>
      </InfoCard>
    </Screen>
  );
}
