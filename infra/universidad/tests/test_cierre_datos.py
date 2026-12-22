"""Cierre del entorno con comandos falsos. Corre en Linux; no toca servicios ni volúmenes reales."""
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1]/'scripts'
PHRASE = 'BORRAR-DATOS-QUIMIOCARE'
EMAIL = 'persona@example.com'

SYSTEMCTL = '''#!/usr/bin/env bash
set -eu
echo "systemctl $*" >> "$TEST_ROOT/log"
[[ "$DOWN" != systemctl ]] || exit 1
case "$2" in
 is-active) [[ "${!#}" == "$STUCK_UNIT" ]] ;;
 *) exit 0 ;;
esac
'''
PODMAN = '''#!/usr/bin/env bash
set -eu
echo "podman $*" >> "$TEST_ROOT/log"
[[ "$DOWN" != podman ]] || exit 125
[[ "$DOWN" != "$1" ]] || exit 125
case "$1 ${2:-}" in
 "info "*) ;;
 "unshare "*) shift; exec "$@" ;;
 "container exists") [[ -e "$TEST_ROOT/containers/$3" ]] ;;
 "rm --force") rm -f "$TEST_ROOT/containers/${!#}" ;;
 "volume exists") [[ -e "$TEST_ROOT/volumes/$3" ]] ;;
 "volume rm") [[ "$FAIL_VOLUME" != true ]] || exit 1; rm "$TEST_ROOT/volumes/$3" ;;
 "exec qc-postgres") printf '3\\n' ;;
 *) echo "comando inesperado: $*" >&2; exit 97 ;;
esac
'''
DATE = '''#!/usr/bin/env bash
if [[ "$*" == +%F ]]; then echo "$TEST_TODAY"; else exec /usr/bin/date "$@"; fi
'''


@unittest.skipIf(os.name == 'nt', 'Linux shell tests run in the isolated CI/container')
class ClosureTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix='qc-cierre-test-')
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name)
        self.root = self.base/'home/quimiocare'
        self.units = self.base/'home/.config/containers/systemd'
        (self.base/'bin').mkdir()
        for name, text in (('systemctl', SYSTEMCTL), ('podman', PODMAN), ('date', DATE)):
            path = self.base/'bin'/name
            path.write_text(text)
            path.chmod(0o700)
        for folder, names in (
            ('containers', ['qc-postgres', 'qc-clinical', 'ajeno']),
            ('volumes', ['qc-postgres-data', 'qc-powersync-data', 'ajeno-data']),
        ):
            (self.base/folder).mkdir()
            for name in names:
                (self.base/folder/name).touch()
        self.units.mkdir(parents=True)
        for name in ('qc-clinical.container', 'qc-postgres-data.volume', 'qc.network', 'ajeno.container'):
            (self.units/name).write_text('unidad')
        self.write('deploy.lock', '')  # lo deja el primer despliegue
        self.write('shared/universidad.env', 'EVALUATION_PATIENT_EMAILS='+EMAIL)
        self.write('shared/env/clinical.env', 'EVALUATION_PATIENT_EMAILS='+EMAIL)
        self.write('shared/successful-deployment.json', '{}')
        self.write('releases/abc-1-1/manifest.json', '{}')
        self.write('media/educacion/guia.png', 'material')
        self.write('media/temp/subida.part', 'parcial')
        self.write('backups/20261220T100000Z-10/source.dump', EMAIL)
        self.write('backups/20261220T100000Z-10/manifest.txt', 'version=2')
        # Un respaldo interrumpido no tiene manifiesto, pero sí puede tener datos.
        self.write('backups/20261221T100000Z-11/source.dump', EMAIL)

    def write(self, relative, text):
        path = self.root/relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)

    def files(self):
        return sorted(str(p.relative_to(self.base)) for p in self.base.rglob('*') if p.name != 'log')

    def run_script(self, *args, today='2027-02-01', phrase=PHRASE, early=None, stuck='', fail_volume=False, down=''):
        env = dict(os.environ, HOME=str(self.base/'home'), TEST_ROOT=str(self.base), TEST_TODAY=today,
                   PATH=str(self.base/'bin')+':'+os.environ['PATH'], STUCK_UNIT=stuck,
                   FAIL_VOLUME=str(fail_volume).lower(), DOWN=down)
        if phrase:
            env['QC_CIERRE_AUTORIZADO'] = phrase
        if early:
            env['QC_CIERRE_ANTICIPADO'] = early
        return subprocess.run(['bash', str(SCRIPTS/'cierre-datos.sh'), *args], env=env,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)

    def assert_refused(self, **options):
        before = self.files()
        result = self.run_script('--ejecutar', **options)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.files(), before)
        log = self.base/'log'
        self.assertNotIn(' stop ', log.read_text() if log.exists() else '')
        return result

    def test_sin_argumentos_solo_informa(self):
        before = self.files()
        result = self.run_script(phrase=None)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.files(), before)
        self.assertNotIn(' stop ', (self.base/'log').read_text())
        self.assertIn('No se borró nada', result.stdout)
        self.assertIn('Respaldos: 2', result.stdout)
        self.assertNotIn(EMAIL, result.stdout+result.stderr)

    def test_exige_la_autorizacion_exacta(self):
        self.assert_refused(phrase=None)
        self.assert_refused(phrase='yes')

    def test_no_se_adelanta_al_plazo_informado(self):
        self.assert_refused(today='2027-01-01')
        self.assertIn('31 de enero de 2027', self.assert_refused(today='2027-01-31').stderr)
        self.assertEqual(self.run_script('--ejecutar', today='2027-01-31', early='yes').returncode, 0)

    def test_borra_todos_los_datos_y_respeta_lo_ajeno(self):
        result = self.run_script('--ejecutar')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual([p.name for p in (self.base/'volumes').iterdir()], ['ajeno-data'])
        self.assertEqual([p.name for p in (self.base/'containers').iterdir()], ['ajeno'])
        self.assertEqual([p.name for p in self.units.iterdir()], ['ajeno.container'])
        self.assertEqual(list((self.root/'backups').iterdir()), [])
        self.assertEqual(list((self.root/'media/temp').iterdir()), [])
        self.assertTrue((self.root/'media/educacion/guia.png').exists())
        self.assertTrue((self.root/'releases/abc-1-1/manifest.json').exists())
        self.assertTrue((self.root/'shared/entorno-cerrado').exists())
        for path in self.root.rglob('*'):
            if path.is_file():
                self.assertNotIn(EMAIL, path.read_text())
        record = (self.root/'shared/acta-cierre.txt').read_text()
        self.assertIn('Resultado: completo', record)
        self.assertIn('Respaldos: 2', record)

    def test_un_servicio_que_no_se_detiene_impide_borrar(self):
        result = self.run_script('--ejecutar', stuck='qc-clinical.service')
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(len(list((self.base/'volumes').iterdir())), 3)
        self.assertEqual(len(list((self.root/'backups').iterdir())), 2)
        self.assertTrue((self.root/'shared/universidad.env').exists())

    def test_si_podman_o_systemd_no_responden_no_empieza(self):
        for down in ('podman', 'systemctl'):
            with self.subTest(down=down):
                self.assert_refused(down=down)

    def test_un_error_al_consultar_volumenes_no_cuenta_como_borrado(self):
        result = self.run_script('--ejecutar', down='volume')
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn('Resultado: completo', (self.root/'shared/acta-cierre.txt').read_text())

    def test_un_borrado_fallido_no_se_da_por_completo_y_se_puede_repetir(self):
        result = self.run_script('--ejecutar', fail_volume=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn('Resultado: completo', (self.root/'shared/acta-cierre.txt').read_text())
        again = self.run_script('--ejecutar')
        self.assertEqual(again.returncode, 0, again.stderr)
        self.assertIn('Resultado: completo', (self.root/'shared/acta-cierre.txt').read_text())

    def test_no_borra_archivos_desconocidos_pero_los_avisa(self):
        self.write('backups/copia-manual.dump', EMAIL)
        self.write('exportacion.csv', EMAIL)
        result = self.run_script('--ejecutar')
        self.assertNotEqual(result.returncode, 0)
        self.assertTrue((self.root/'backups/copia-manual.dump').exists())
        for name in ('copia-manual.dump', 'exportacion.csv'):
            self.assertIn(name, result.stderr)

    def test_no_sigue_enlaces(self):
        outside = self.base/'fuera'
        outside.mkdir()
        (outside/'dato').touch()
        (self.root/'backups/20261222T100000Z-12').symlink_to(outside)
        result = self.run_script('--ejecutar')
        self.assertNotEqual(result.returncode, 0)
        self.assertTrue((outside/'dato').exists())

    def test_un_despliegue_posterior_no_reabre_el_entorno(self):
        self.assertEqual(self.run_script('--ejecutar').returncode, 0)
        (self.base/'log').unlink()
        env = dict(os.environ, HOME=str(self.base/'home'), TEST_ROOT=str(self.base), STUCK_UNIT='', FAIL_VOLUME='false', DOWN='',
                   PATH=str(self.base/'bin')+':'+os.environ['PATH'], QC_INSTALL_AUTHORIZED='yes')
        result = subprocess.run(['bash', str(SCRIPTS/'deploy.sh'), str(self.root/'releases/abc-1-1')], env=env,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('entorno cerrado', result.stderr)
        self.assertFalse((self.base/'log').exists())


if __name__ == '__main__':
    unittest.main()
