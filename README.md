# Human Track · Encoder

Informe en vivo para el encoder de velocidad Vitruve: velocidad por repetición, fatiga, ejercicios guardados, calendario de series y predicción de 1RM por velocidad.

Tiene dos partes:

- **Puente para Mac** (`bridge.py`): se conecta al encoder por Bluetooth y sirve la página en `http://127.0.0.1:8765`. Se abre con doble clic en `Abrir encoder.command`.
- **App Android** (`android/`): la misma página dentro de una app que habla directo con el encoder. Se arma con `python3 -I android/build.py` (o `--limpia` para una versión sin datos, para compartir).

## Curva fuerza-tiempo

Tras cada repetición la página estima la fuerza: masa × (aceleración + 9,81). La aceleración sale de la lista de velocidades que manda el encoder (canal `TEETH`), filtrada a 10 Hz. El encoder no dice si esa lista va a tiempos o a distancias iguales; la página lo deduce comparándola con la velocidad media que él informa, y si no calza no muestra la curva. Falta validarla con una plataforma de fuerza.

## Lo que no está en el repositorio

- `datos/`: atletas, series, fotos y grabaciones de voz.
- Las apps armadas (`*.apk`) y la llave de firma (`android/encoder-app.keystore`). Guarda la llave aparte: sin ella, las actualizaciones de la app no se instalan encima de la versión anterior.
- Los clips de video de las animaciones (`media/soyotro.mp4`, `media/nau.mp4`).

## Para armar la app

Hace falta el Android SDK (build-tools 34, plataforma android-30) y Java 17.
