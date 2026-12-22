#!/usr/bin/env bash
# Cierre del entorno: apaga QuimioCare en este servidor y borra los datos personales.
# Sin argumentos solo muestra qué borraría. NO se puede deshacer y no lo llama ningún flujo del CI.
#
#   bash cierre-datos.sh
#   QC_CIERRE_AUTORIZADO=BORRAR-DATOS-QUIMIOCARE bash cierre-datos.sh --ejecutar
#
# Se borran los volúmenes completos (bases, réplica de PowerSync y sus registros internos), los
# respaldos, las subidas a medias y los archivos de entorno, que tienen claves y correos. Se
# conservan las versiones instaladas y el material educativo. Lo que no reconoce no lo toca: lo
# informa y termina con error. Si algo falla se puede volver a ejecutar.
set -euo pipefail
umask 077
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
export DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-unix:path=$XDG_RUNTIME_DIR/bus}"
# Primer día después del plazo informado en los términos (hora de Chile continental).
readonly FIRST_DAY=2027-01-01
readonly PHRASE=BORRAR-DATOS-QUIMIOCARE
ROOT="$HOME/quimiocare"
UNITS="$HOME/.config/containers/systemd"
# Primero lo que recibe datos; la base al final.
SERVICES=(qc-proxy-simulator qc-proxy-backend qc-worker qc-gateway qc-clinical qc-ai qc-powersync qc-jwks qc-postgres)
VOLUMES=(qc-postgres-data qc-powersync-data)
fail() { echo "$1" >&2; exit 1; }

[[ "$#" == 0 || ( "$#" == 1 && "$1" == --ejecutar ) ]] || fail 'Uso: cierre-datos.sh [--ejecutar]'
[[ -d "$ROOT" && ! -L "$ROOT" ]] || fail 'No se encontró la instalación de QuimioCare'
for path in shared backups media media/temp shared/env; do
 [[ ! -L "$ROOT/$path" ]] || fail "Enlace inesperado: $path"
done
exec 9>"$ROOT/deploy.lock"
flock -n 9 || fail 'Hay un despliegue en curso'

snapshots=()
unknown=()
for path in "$ROOT"/backups/* "$ROOT"/backups/.[!.]*; do
 [[ -e "$path" || -L "$path" ]] || continue
 name=${path##*/}
 if [[ "$name" =~ ^[0-9]{8}T[0-9]{6}Z-[0-9]+$ && -d "$path" && ! -L "$path" ]]; then snapshots+=("$name")
 else unknown+=("backups/$name"); fi
done
for path in "$ROOT"/* "$ROOT"/.[!.]*; do
 [[ -e "$path" || -L "$path" ]] || continue
 case "${path##*/}" in
  shared|releases|current|media|backups|deploy.lock) ;;
  *) unknown+=("${path##*/}") ;;
 esac
done
for path in "$ROOT"/shared/* "$ROOT"/shared/.[!.]*; do
 [[ -e "$path" || -L "$path" ]] || continue
 case "${path##*/}" in
  universidad.env|env|auth|quadlet-next|jwks.lock|successful-deployment.json|entorno-cerrado|acta-cierre.txt) ;;
  *) unknown+=("shared/${path##*/}") ;;
 esac
done

count() {
 podman exec qc-postgres psql -XAt -v ON_ERROR_STOP=1 -U postgres -d "$1" -c "SELECT count(*) FROM $2" 2>/dev/null || echo 'sin consultar'
}
# Solo cantidades: ni la pantalla ni el acta deben identificar a nadie.
summary="Cuentas de pacientes: $(count qc_demo qc_demo_paciente)
Signos vitales: $(count qc_demo qc_demo_signo)
Cuestionarios: $(count qc_demo qc_demo_epro)
Teléfonos registrados: $(count qc_gateway_demo gw_device)
Respaldos: ${#snapshots[@]}"
echo "$summary"
warn_unknown() {
 (( ${#unknown[@]} == 0 )) || { echo 'Archivos no reconocidos, revisar a mano:' >&2; printf ' - %s\n' "${unknown[@]}" >&2; }
}
if [[ "$#" == 0 ]]; then
 warn_unknown
 echo 'No se borró nada. Para cerrar el entorno se necesita --ejecutar y la autorización.'
 exit 0
fi

[[ "${QC_CIERRE_AUTORIZADO:-}" == "$PHRASE" ]] || fail 'Falta la autorización de cierre (QC_CIERRE_AUTORIZADO)'
if [[ "${QC_CIERRE_ANTICIPADO:-}" != yes ]]; then
 # Sin la zona instalada, date usaría UTC y el cierre se adelantaría tres horas.
 [[ -f /usr/share/zoneinfo/America/Santiago ]] || fail 'Falta la zona horaria America/Santiago'
 today=$(TZ=America/Santiago date +%F)
 [[ ! "$today" < "$FIRST_DAY" ]] || fail 'El plazo informado termina el 31 de diciembre de 2026'
fi

# Si no responden, sus errores parecerían «ya está detenido» o «ya no existe».
podman info >/dev/null || fail 'Podman no responde: no se borró nada'
systemctl --user list-units >/dev/null || fail 'systemd no responde: no se borró nada'

# Desde aquí ningún despliegue vuelve a levantar el entorno (lo revisa deploy.sh).
touch "$ROOT/shared/entorno-cerrado"
record() {
 printf 'Cierre de QuimioCare\nFecha: %s\n%s\nResultado: %s\n\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$summary" "$1" >> "$ROOT/shared/acta-cierre.txt"
}
result='interrumpido'
finish() { status=$?; trap - EXIT; record "$result"; exit "$status"; }
trap finish EXIT

if systemctl --user cat qc-jwks-expiry.timer >/dev/null 2>&1; then systemctl --user disable --now qc-jwks-expiry.timer; fi
for name in "${SERVICES[@]}"; do
 if systemctl --user cat "$name.service" >/dev/null 2>&1; then timeout 60s systemctl --user stop "$name.service"; fi
done
for name in "${SERVICES[@]}"; do
 if systemctl --user is-active --quiet "$name.service"; then fail "No se detuvo $name: no se borró nada"; fi
done
# Sin sus unidades, los servicios no arrancan al reiniciar el servidor.
for name in "${SERVICES[@]}"; do rm -f "$UNITS/$name.container"; done
for name in "${VOLUMES[@]}"; do rm -f "$UNITS/$name.volume"; done
rm -f "$UNITS/qc.network"
systemctl --user daemon-reload

errors=0
# Podman responde 1 cuando algo no existe; cualquier otro código es un error y no prueba nada.
is_gone() {
 local code=0
 podman "$1" exists "$2" || code=$?
 [[ "$code" == 1 ]]
}
for name in "${SERVICES[@]}"; do
 is_gone container "$name" || podman rm --force "$name" >/dev/null || true
 is_gone container "$name" || { echo "Contenedor sin borrar: $name" >&2; errors=1; }
done
for name in "${VOLUMES[@]}"; do
 is_gone volume "$name" || podman volume rm "$name" >/dev/null || true
 is_gone volume "$name" || { echo "Volumen sin borrar: $name" >&2; errors=1; }
done
for name in "${snapshots[@]}"; do
 podman unshare rm -rf -- "${ROOT:?}/backups/$name" || errors=1
 [[ ! -e "$ROOT/backups/$name" ]] || { echo "Respaldo sin borrar: $name" >&2; errors=1; }
done
if [[ -d "$ROOT/media/temp" ]]; then podman unshare find "$ROOT/media/temp" -mindepth 1 -delete || errors=1; fi
rm -rf -- "${ROOT:?}/shared/env" "${ROOT:?}/shared/universidad.env" || errors=1

if (( errors > 0 || ${#unknown[@]} > 0 )); then
 result='incompleto'
 warn_unknown
 fail 'El cierre quedó incompleto. Corrige lo indicado y vuelve a ejecutarlo.'
fi
result='completo'
echo 'Cierre completo. Acta en shared/acta-cierre.txt'
