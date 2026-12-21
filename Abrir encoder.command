#!/bin/zsh
# Doble clic para arrancar el puente del encoder y abrir la página.
# Si el puente se cae, vuelve a arrancar solo. El Mac no se duerme mientras esta ventana esté abierta.
cd "$(dirname "$0")"
# cierra otra copia abierta antes, para que no se peleen por el puerto
for pid in $(pgrep -f "Abrir encoder.command"); do [ "$pid" != "$$" ] && kill $pid 2>/dev/null; done
sleep 0.5
lsof -ti tcp:8765 | xargs kill 2>/dev/null
(sleep 2; open -a "Google Chrome" http://127.0.0.1:8765) &
echo "El Mac no se dormirá mientras esta ventana esté abierta. Para salir, cierra esta ventana."
mkdir -p datos
while true; do
  caffeinate -is ./.venv/bin/python -I bridge.py 2>&1 | tee -a datos/puente.log
  echo "$(date '+%F %T') El puente se detuvo; lo reinicio en 2 s…" | tee -a datos/puente.log
  sleep 2
done
