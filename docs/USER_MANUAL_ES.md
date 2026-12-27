# Manual de Usuario — SAA2-DipStick Web VNA (v1.2.0)

**Guía práctica de banco de trabajo para radioaficionados y técnicos RF**  
Compatible con **NanoVNA-SAA2 (2,8")** y **NanoVNA-SAA-2N (4,0")** con firmware **SAA2-DipStick** (`50 kHz – 3000 MHz`). *(Si tu equipo aún tiene el firmware de fábrica, puedes instalar SAA2-DipStick desde el botón **`Flash FW`** de esta misma aplicación).*

> **Cómo leer este manual:**  
> Está organizado en dos niveles. Si acabas de abrir la aplicación, lee las secciones **1** y **2** para estar midiendo en dos minutos. Después, consulta directamente en la sección **3** la pestaña que necesites en tu banco de trabajo (`VNA`, `Tune`, `Filter`, `Cable`, `Choke` o `Multi-Band`).  
> En todo el texto se muestran los nombres de los botones en **español** y, entre paréntesis, su etiqueta en **inglés** para facilitar el uso en cualquiera de los dos idiomas.

---

## Índice

1. [Inicio Rápido (2 minutos)](#1-inicio-rápido-2-minutos)
2. [Calibración SOLT sin tropiezos](#2-calibración-solt-sin-tropiezos)
3. [Guía de Taller por Pestaña](#3-guía-de-taller-por-pestaña)
   - [3.1 Pestaña `VNA` — Analizador Dual (Cartesiano + Carta de Smith)](#31-pestaña-vna--analizador-dual-cartesiano--carta-de-smith)
   - [3.2 Pestaña `Tune` — Ajuste de Antenas en Vivo](#32-pestaña-tune--ajuste-de-antenas-en-vivo)
   - [3.3 Pestaña `Filter` — Analizador de Filtros de 2 Puertos (S21)](#33-pestaña-filter--analizador-de-filtros-de-2-puertos-s21)
   - [3.4 Pestaña `Cable` — Longitud, Pérdidas, Calibración de VF y Z₀](#34-pestaña-cable--longitud-pérdidas-calibración-de-vf-y-z₀)
   - [3.5 Pestaña `Choke` — Evaluador de Choques de Modo Común y Baluns](#35-pestaña-choke--evaluador-de-choques-de-modo-común-y-baluns)
   - [3.6 Pestaña `Multi-Band` — Escáner Secuencial de Antenas Multibanda](#36-pestaña-multi-band--escáner-secuencial-de-antenas-multibanda)
4. [Controles Globales, Capturas, Atajos y Firmware](#4-controles-globales-capturas-atajos-y-firmware)
5. [Solución Rápida de Problemas](#5-solución-rápida-de-problemas)

---

## 1. Inicio Rápido (2 minutos)

### Qué necesitas

- **Analizador:** **NanoVNA-SAA2 (2,8")** o **NanoVNA-SAA-2N (4,0")** con firmware **SAA2-DipStick**. Si tu equipo todavía conserva el firmware de fábrica, primero actualízalo usando el botón **`Flash FW`** (consulta la [sección 4](#actualización-de-firmware-desde-el-navegador-flash-fw)).
- **Cable USB de datos:** asegúrate de usar un cable USB que transmita datos (muchos cables de cargador solo llevan alimentación y el PC no detectará el equipo).
- **Navegador compatible:** **Google Chrome**, **Microsoft Edge**, **Brave** u **Opera** en Windows, macOS o Linux. *(Firefox y Safari no incluyen actualmente acceso directo a puertos serie USB).*
- **Sin programas que instalar:** abre la aplicación web en tu navegador (por ejemplo en `https://juanvelo.github.io/SAA2-DipStick/` o en tu copia local). Arriba a la derecha, **`EN / ES`** cambia entre inglés y español en cualquier momento y **`?`** abre la **Guía Rápida** integrada.

### Probar sin analizador: Modo `Demo`

Si quieres explorar todas las pestañas antes de conectar tu SAA2 o SAA-2N:

1. Pulsa el botón **`Demo`** en la barra superior (solo aparece cuando no hay un equipo USB conectado).
2. Verás una etiqueta naranja **`DEMO`** y un desplegable para elegir entre **5 dispositivos RF simulados**:
   - **`Antena (Multibanda)` (`Antenna (Multiband)`):** resonancias en 40 m (7,10 MHz), 20 m (14,20 MHz), 2 m (146,0 MHz) y 70 cm (435,0 MHz).
   - **`Filtro (14.2 MHz)` (`Filter (14.2 MHz)`):** filtro pasa-banda de 20 m (~400 kHz de ancho, ~1,2 dB de pérdida de inserción y >50 dB de rechazo).
   - **`Coax (12m Abierto)` (`Coax (12m Open)`):** cable coaxial abierto de 12 m con factor de velocidad `0.66`.
   - **`Choque (FT240-43)` (`Choke (FT240-43)`):** choque de modo común sobre ferrita FT240-43 (~33 dB / ~4,5 kΩ en HF).
   - **`EFHW (40/20/15/10m)`:** antena multibanda alimentada por extremo resonante en 40 m, 20 m, 15 m y 10 m.
3. Si abres una pestaña especializada (`Filter`, `Cable`, `Choke` o `Multi-Band`) mientras usas otro perfil Demo, verás un aviso discreto con un botón rápido para cambiar al perfil adecuado sin sobreescribir tu elección a la fuerza.
4. En cuanto pulses **`Conectar USB` (`Connect USB`)**, el Modo `Demo` se desactiva automáticamente antes de abrir el puerto real.

### Conectar tu NanoVNA-SAA2 / SAA-2N

1. Enciende el analizador y conéctalo al PC con el cable USB de datos.
2. Pulsa **`Conectar USB` (`Connect USB`)** en la barra superior.
3. En la ventana emergente del navegador, selecciona el puerto serie del analizador (suele aparecer como *STMicroelectronics Virtual COM Port* o similar) y pulsa **Conectar**.
4. La barra superior mostrará el modelo detectado (**`SAA-2 2.8"`** o **`SAA-2N 4.0"`**), la versión de firmware (`FW vX.Y`) y el estado **`Conectado` (`Connected`)**; el botón principal pasará a **`Desconectar` (`Disconnect`)** y la pantalla del equipo entrará en modo USB.

### Elegir modo de medición: `Flash 0x88` vs. `PC Raw 0x30`

En la barra superior encontrarás el conmutador entre los dos modos de trabajo:

| Característica | **`Flash 0x88`** (Calibración del equipo) | **`PC Raw 0x30`** (Calibración en el PC) |
|---|---|---|
| **Dónde se calibra** | Usa directamente las calibraciones guardadas en la memoria interna del SAA2 / SAA-2N. | Captura datos crudos del analizador y calcula la calibración SOLT de alta precisión en el navegador. |
| **Rapidez para empezar** | Inmediata: conectas y mides al instante si tu equipo ya está calibrado. | Requiere calibrar una vez y pulsar **`Aplicar SOLT` (`Apply SOLT`)**, o cargar un perfil guardado. |
| **Perfiles ilimitados** | Limitado a los bancos de memoria del equipo. | Puedes guardar múltiples perfiles con nombre en el navegador y exportarlos/importarlos en `.json`. |
| **Indicadores en barra superior** | Muestra en verde los estados internos: **`OSL`**, **`S21`** e **`ISOLN`**. | Muestra el estado de tu calibración PC: **`CAL: RAW`**, **`CAL: EXACT`** o **`CAL: INTERP`**. |
| **Cuándo elegirlo** | Comprobaciones rápidas de campo o cuando ya calibraste en el propio equipo. | Mediciones exigentes de laboratorio, uso de distintos latiguillos/plantillas o barridos de 401–1024 puntos. |

### Tu primer barrido

1. Conecta tu antena o latiguillo al **Puerto 1 (S11)** de tu **NanoVNA-SAA2 / SAA-2N** *(si estás en Modo `Demo`, salta este paso)*.
2. En la pestaña **`VNA`**, elige una banda rápida en **`Control de Barrido` (`Sweep Control`)** — por ejemplo **`2m`** (`140–150 MHz`) o **`HF`** (`1–30 MHz`) — o escribe tus frecuencias **`Start (MHz)`** y **`Stop (MHz)`**.
3. Deja **`Points`** en **`101`** (equilibrio ideal entre velocidad y detalle).
4. Pulsa **`Single Scan`** para una lectura única, o **`Live Sweep`** (el botón cambiará a **`Live ON`**) para actualización continua mientras ajustas tu antena o circuito.
5. **Lectura instantánea:** la línea amarilla muestra el **VSWR** (cuanto más cerca de `1.00:1`, mejor adaptada está tu antena) y la tarjeta **`Resonancia (Mín. VSWR)` (`Resonance (Min VSWR)`)** a la izquierda te señala automáticamente la frecuencia exacta del mejor punto.
6. Si un barrido largo (`401`, `801` o `1024` puntos) tarda más de lo que necesitas, pulsa **`■ Stop`** para detenerlo de forma limpia conservando los puntos ya medidos.

### Uso 100 % sin conexión (instalar como aplicación)

Una vez que hayas abierto la página una vez con internet, la aplicación queda almacenada en el navegador y funciona **totalmente sin conexión** en el campo, en portátil o en el cuarto de radio.

- **Cómo instalarla como app independiente:** en Chrome o Edge, haz clic en el pequeño icono de **Instalar aplicación** (monitor con flecha o `+`) en el extremo derecho de la barra de direcciones. Aparecerá como un programa propio en tu escritorio o menú de aplicaciones, sin barras innecesarias del navegador.

---

## 2. Calibración SOLT sin tropiezos

Esta sección aplica cuando trabajas en modo **`PC Raw 0x30`**. Al seleccionarlo, en la columna izquierda de la pestaña `VNA` se despliega el panel **`Calibración PC (SOLT)` (`PC Calibration (SOLT)`)**.

### ¿Qué es el "plano de calibración"? (Ejemplo del latiguillo)

Un VNA no sabe dónde termina su conector y dónde empieza tu antena o filtro. Todo cable, adaptador SMA-UHF o plantilla que pongas en medio añade retardo de fase y atenuación.

- **Regla de oro:** conecta tus estándares de calibración (**Open**, **Short**, **Load**) **exactamente en el punto donde luego vas a conectar la antena, el cable o el filtro**.
- **Ejemplo práctico:** si vas a medir un filtro VHF usando un latiguillo SMA de 30 cm con un adaptador BNC en la punta, **deja puesto ese latiguillo y ese adaptador durante la calibración** y enrosca los patrones `Open`, `Short` y `Load` en el extremo libre del latiguillo. Así el analizador "borra" matemáticamente el efecto del latiguillo y mide únicamente tu circuito.

### Paso a paso: Calibración de 1 puerto (`OSL`)

Úsala para medir antenas, cables coaxiales (`S11`), impedancia y VSWR:

1. Cambia el conmutador superior a **`PC Raw 0x30`**.
2. Ajusta **`Start (MHz)`**, **`Stop (MHz)`** y **`Points`** al rango que vas a usar (p. ej. `140–150 MHz`, `101` puntos, o un barrido más amplio si vas a consultar varias bandas).
3. Enrosca el patrón **Open** (circuito abierto) en el Puerto 1 (o al final de tu latiguillo) y pulsa **`Open`**. Espera a que el círculo `○` cambie a `✓`.
4. Cambia al patrón **Short** (cortocircuito) y pulsa **`Short`** hasta ver `✓`.
5. Cambia a la carga patrón **Load de 50 Ω** y pulsa **`Load (50 Ω)`** hasta ver `✓`.
6. **⚠️ PASO OBLIGATORIO — Pulsa `Aplicar SOLT` (`Apply SOLT`):**  
   Capturar los pasos `Open`, `Short` y `Load` **no activa la calibración por sí solo**. Debes pulsar **`Aplicar SOLT` (`Apply SOLT`)** para calcular y aplicar la corrección.
7. **Verificación inmediata:** comprueba en la barra superior que el distintivo cambie de **`CAL: RAW`** a **`CAL: EXACT`** en **verde**. Con la carga de `50 Ω` aún conectada, haz un `Single Scan`: deberías ver un punto clavado en el centro de la Carta de Smith y un VSWR cercano a `1.00:1`.

> **Importante:** si cambias `Start`, `Stop` o `Points` a mitad de una captura de estándares, los pasos previos sin aplicar se limpian automáticamente para evitar mezclar frecuencias distintas.

### Paso a paso: Calibración de 2 puertos (`S21 THRU` + `ISOLN` opcional)

Añádela cuando vayas a medir filtros (`Filter`) o choques de modo común (`Choke`):

1. Realiza primero los pasos **`Open`**, **`Short`** y **`Load (50 Ω)`** con el mismo rango y número de puntos (o calibra solo `Thru` si únicamente necesitas transmisión `S21`).
2. **Paso opcional — `Isoln (opc.)` (`Isoln (opt.)`):** deja desconectado el puente entre Puerto 1 y Puerto 2 (idealmente con una carga de `50 Ω` en el Puerto 2 y otra en el Puerto 1) y pulsa **`Isoln (opc.)`**. Esto mejora el piso de ruido al medir rechazos profundos (>50–60 dB). Si no lo necesitas, puedes saltarlo.
3. **Paso `Thru`:** une el Puerto 1 con el Puerto 2 usando exactamente los mismos cables/adaptadores con los que luego insertarás el filtro o el choque, y pulsa **`Thru`** hasta ver `✓`.
4. **⚠️ PASO OBLIGATORIO — Pulsa `Aplicar SOLT` (`Apply SOLT`):**  
   Al hacerlo, la calibración de 1 y 2 puertos queda activa y el indicador superior pasará a **`CAL: EXACT`** en verde. Con el puente `Thru` aún conectado, haz un barrido: la traza `S21` debe quedar plana en **`0.00 dB`**.

### Validación automática de estándares (detector de errores de banco)

Para evitar perder tiempo con un conector flojo o una pieza equivocada, la aplicación revisa cada estándar al capturarlo y muestra un **aviso amarillo no bloqueante** si detecta algo sospechoso:

- **`Load` con reflexión demasiado alta:** puede que hayas dejado puesto el `Open`, el `Short` o que el conector esté flojo.
- **`Open` o `Short` con señal muy débil:** revisa que el latiguillo del Puerto 1 no esté cortado ni mal conectado.
- **`Open` y `Short` con fase casi idéntica (< 35°):** posible pieza repetida por descuido.
- **`Thru` con atenuación severa (< −35 dB):** el cable puente entre Puerto 1 y Puerto 2 está desconectado o defectuoso.
- **`Isoln` con fuga alta (> −25 dB):** olvidaste desconectar el cable `Thru` antes de medir aislamiento.

El paso se conserva por si estás haciendo una prueba especial, pero puedes corregirlo y pulsar de nuevo ese mismo botón antes de pulsar **`Aplicar SOLT` (`Apply SOLT`)**.

### Perfiles guardados y frontera de 140 MHz

- **Guardar y reutilizar perfiles:** una vez aplicada la calibración, escribe un nombre descriptivo (por ejemplo `SMA Directo 140-150` o `Latiguillo 1m HF`) y pulsa **`Guardar` (`Save`)** *(si dejas el nombre vacío, la aplicación crea uno automático con el rango y los puntos)*. El perfil quedará disponible en el desplegable **`— Seleccionar perfil —` (`— Select profile —`)** aunque cierres el navegador.
- **Respaldo entre equipos:** usa **`Exportar .json` (`Export .json`)** para descargar tu perfil a un archivo e **`Importar .json` (`Import .json`)** para cargarlo en otro ordenador (al importarlo se guarda y se aplica automáticamente). **`Eliminar` (`Delete`)** borra el perfil seleccionado, y **`Reset`** limpia la calibración activa volviendo a `CAL: RAW`.
- **Interpolación segura (`CAL: INTERP`) y frontera de 140 MHz:** si después de calibrar acercas el zoom o cambias el rango dentro de la misma zona de frecuencias, la app interpola automáticamente los términos de error y muestra **`CAL: INTERP`**. Por precisión de hardware, el SAA2 / SAA-2N usa dos generadores distintos (uno por debajo de `140 MHz` y otro desde `140 MHz` en adelante), por lo que la calibración **nunca mezcla ni interpola datos cruzando la frontera de 140 MHz**: si calibraste solo en HF (`< 140 MHz`) y luego barres `2m` (`≥ 140 MHz`), el estado volverá a **`CAL: RAW`** hasta que cargues o realices una calibración que incluya esa banda.

---

## 3. Guía de Taller por Pestaña

Las 6 pestañas se encuentran en la barra horizontal debajo del encabezado. Al cambiar de una a otra, cualquier barrido continuo o grabación en curso se detiene de forma segura.

---

### 3.1 Pestaña `VNA` — Analizador Dual (Cartesiano + Carta de Smith)

Es el modo principal de análisis completo: a la izquierda tienes el gráfico cartesiano (`VSWR`, `S11 dB` y `S21 dB`) y a la derecha la **Carta de Smith** interactiva.

#### Controles de barrido y bandas rápidas

- **Frecuencias y Span:** escribe **`Start (MHz)`** y **`Stop (MHz)`** (entre `0.05` y `3000 MHz`; pulsar `Enter` lanza un barrido). Usa **`Span ÷2`** para acercarte a una resonancia o **`Span ×2`** para abrir la vista manteniendo el centro.
- **Presets rápidos:** `HF` (`1–30`), `6m` (`48–56`), `2m` (`140–150`), `2m+` (`130–165`), `70cm` (`420–450`), `70cm+` (`400–470`), `V/U` (`100–500`) y `Wide` (`50–1500 MHz`). El botón activo queda resaltado y se desmarca al instante si editas manualmente las frecuencias.
- **Puntos (`Points`):** `11`, `21`, `51`, `101`, `201`, `401`, `801` y `1024`.
- **Promediado (`Avg`):** `Off`, `2×`, `4×` u `8×`. Promedia la señal vectorial completa (amplitud y fase, no un simple promedio de dB), reduciendo eficazmente el ruido en señales débiles. En `Single Scan` hace N pasadas consecutivas; en `Live Sweep` (que pasa a **`Live ON`**) mantiene una media móvil de las últimas N pasadas.
- **Trazas visibles (`Visible Traces`):** activa o desactiva **`VSWR`**, **`S11 dB`** y **`S21 dB`**. El eje de dB incluye un margen superior hasta **`+5 dB`** para que una línea `S21` en `0.00 dB` se distinga claramente del borde superior.

#### Lectura de gráficas, Carta de Smith y marcadores

- **Carta de Smith (`Z₀ = 50 Ω`):** incluye los círculos de resistencia constante, arcos de reactancia, el círculo punteado de **VSWR 2:1** y cuatro etiquetas de orientación en el borde exterior: **`short`** (cortocircuito, izquierda), **`open`** (circuito abierto, derecha), **`inductive`** (mitad superior) y **`capacitive`** (mitad inferior).
- **Cursor y fijado (`Fijado ×` / `Pinned ×`):** al pasar el ratón sobre cualquiera de las dos gráficas aparece un cuadro flotante compacto y se actualiza la tarjeta **`Cursor del Mouse` (`Mouse Cursor`)**. Haz **clic** sobre un punto para fijarlo (aparece el botón **`Fijado ×` (`Pinned ×`)**): si retiras el ratón fuera de la gráfica el punto fijado se mantiene visible; hacer clic en otro punto mueve la marca, y hacer clic en el **mismo** punto, pulsar **`Fijado ×`**, hacer **doble clic** o pulsar **`Esc`** lo suelta. Con las flechas **`←` / `→`** puedes fijar y recorrer punto por punto (`Shift + flechas` salta 10 puntos).
- **Zoom y desplazamiento con ratón:** gira la rueda sobre la gráfica cartesiana para acercar o alejar manteniendo centrada la frecuencia bajo el cursor; usa **`Shift + rueda`** para desplazar el rango a izquierda o derecha. Tras una breve pausa el equipo relanza el barrido automáticamente.

#### Herramientas de análisis en `VNA`

- **Tarjeta `Resonancia (Mín. VSWR)` (`Resonance (Min VSWR)`):** localiza automáticamente el mínimo de VSWR y refina la frecuencia exacta entre puntos muestreados. Muestra `Frecuencia`, `VSWR`, `Return Loss`, `S21`, `Impedancia Z` (`R ± jX Ω`), magnitud `|Z|`, equivalente **`Serie L / C` (`Series L / C`)** (en `nH`/`µH`, `pF`/`nF` o `Resonante` si `|X| < 0,5 Ω`), factor **`Q`** y los anchos de banda útiles **`BW 1.5:1`** y **`BW 2.0:1`** con sus límites de frecuencia (o `Todo el rango` / `Full span` si toda la pantalla está por debajo del umbral).
- **Sugerencia de Recorte (*Trim Hint*):** dentro de la tarjeta de resonancia, introduce tu frecuencia deseada en **`Objetivo (MHz)` (`Target (MHz)`)** (por ejemplo `146.52`). La aplicación compara la resonancia medida con tu objetivo y te indica:
  - **`EN OBJETIVO` (`ON TARGET`)**: desviación menor al `0,25 %`.
  - **`ACORTAR X%` (`SHORTEN X%`)**: la antena resuena por debajo de tu objetivo (está eléctricamente larga), con la diferencia en kHz.
  - **`ALARGAR X%` (`LENGTHEN X%`)**: resuena por encima de tu objetivo (está eléctricamente corta).
  - **`PLANA (¿carga 50 Ω?)` (`FLAT (50 Ω load?)`)** o **`SIN CARGA / VSWR ALTO` (`NO LOAD / HIGH VSWR`)**: avisos automáticos si no hay un dip real de antena.
- **Traza de referencia (`Hold Ref` / `Clear Ref`):** pulsa **`Hold Ref`** en la barra sobre las gráficas para congelar el barrido actual como una línea punteada semitransparente (tanto en el gráfico cartesiano como en la Carta de Smith). El botón cambiará a **`Ref Activa` (`Ref Held`)** junto al distintivo `REF:` con el rango congelado (puedes volver a pulsarlo para actualizar la referencia). Ideal para comparar "antes y después" al recortar un radial, mover una bobina o ajustar un adaptador. Pulsa **`Clear Ref`** para quitarla.
- **Sombreado de bandas amateur y Región ITU:** el botón **`Bandas` (`Bands`)** activa franjas verticales suaves con los límites oficiales de radioafición (de `160m` a `23cm`), ajustables en el selector contiguo entre **`ITU R1`** (Europa/África), **`ITU R2`** (América, por defecto) e **`ITU R3`** (Asia/Oceanía). *(El selector ITU está disponible cuando **`Bandas`** está activo y su elección se recuerda y aplica automáticamente también en `Choke` y `Multi-Band`).*
- **Exportación de datos:**
  - **`Exportar .s1p` (`Export .s1p`)**: formato estándar Touchstone v1.1 de 1 puerto (`S11`).
  - **`Exportar .s2p` (`Export .s2p`)**: formato estándar Touchstone v1.1 de 2 puertos (`S11` y `S21`), listo para SimSmith, QUCS, NanoVNA-Saver o MATLAB.
  - **`Exportar .csv` (`Export .csv`)**: tabla para hoja de cálculo con frecuencia, VSWR, S11 dB, S21 dB, R, X, |Z| y Q.

---

### 3.2 Pestaña `Tune` — Ajuste de Antenas en Vivo

Pensada para cuando tienes las manos ocupadas ajustando un látigo telescópico, una bobina deslizante o un acoplador de antena y necesitas ver el VSWR a distancia en pantalla grande. Conecta la antena al **Puerto 1 (S11)** del analizador.

- **Elegir la frecuencia de ajuste:**
  - Escribe la frecuencia en **`Frecuencia` (`Frequency`)** y pulsa `Enter`, o muévete con **`−`** y **`+`** (o las flechas **`↓` / `↑`**) según el **`Paso` (`Step`)** elegido (`10 kHz`, `50 kHz`, `100 kHz`, `500 kHz` o `1 MHz`). Si el modo está en pausa, cada cambio toma automáticamente una lectura puntual.
  - Pulsa **`Usar Dip VNA` (`Use VNA Dip`)** para traer automáticamente la frecuencia de mínimo VSWR del último barrido en `VNA` (o tu frecuencia `Objetivo` si aún no has hecho un barrido en `VNA`).
- **Monitoreo continuo:** pulsa **`Iniciar` (`Start`)** (o la barra espaciadora) para empezar a medir en vivo y **`Pausar` (`Pause`)** para detenerte.
- **Lectura gigante y barra de SWR:**
  - Semáforo de lectura instantánea: **`BUENO` (`GOOD`)** en verde (`VSWR ≤ 1,5:1`), **`OK`** en amarillo (`1,5 < VSWR ≤ 2,0:1`) y **`ALTO` (`HIGH`)** en rojo (`> 2,0:1`).
  - La barra horizontal (`1,0` a `5,0+`) muestra la lectura actual y deja fija una marca contrastada (`Best`) con el **`Mejor SWR` (`Best SWR`)** conseguido en esa frecuencia. Así sabes de un vistazo si tu último ajuste mejoró o empeoró el mejor punto logrado.
- **Botones de reinicio:**
  - **`Reiniciar Best` (`Reset Best`)**: reinicia únicamente la marca `Best SWR` al valor actual, sin borrar el historial de la gráfica.
  - **`Limpiar` (`Clear`)**: borra por completo la gráfica de historial y el `Best SWR`. *(Cambiar de frecuencia también reinicia ambos automáticamente).*
- **Historial y tarjetas en vivo:** debajo tienes las lecturas en tiempo real de `Impedancia Z`, `|Z|`, `Return Loss`, `Serie L / C` y `Q`, más una gráfica en desplazamiento continuo con las últimas **120 muestras**, línea guía en `VSWR 2.0:1` y escala automática (`1,0–5,0`, ampliándose a `10,0` si el VSWR supera `4,8`).
- **Consejo en exteriores:** activa **`☀ Daylight`** en la barra de pestañas para maximizar el contraste bajo luz solar directa.

---

### 3.3 Pestaña `Filter` — Analizador de Filtros de 2 Puertos (S21)

Herramienta dedicada para caracterizar filtros pasa-banda, pasa-bajos, pasa-altos, trampas *notch* / rechaza-banda (por ejemplo filtros de FM comercial) y atenuadores.

- **Montaje en banco:** conecta **Puerto 1 (S11 / TX) → Entrada del filtro → Salida del filtro → Puerto 2 (S21 / RX)**. Asegúrate de tener calibración **`S21 THRU`** activa (si no lo está, verás un aviso discreto en el panel izquierdo recordándotelo).
- **Presets y controles:** dispone de rangos rápidos para filtros — `HF` (`1–30`), `20m` (`13–15,4`), `6m` (`48–56`), `2m` (`140–150`), `70cm` (`420–450`) y `Wide` (`1–500 MHz`) —, `Points` (`51`–`801`), `Avg` (`Off`–`8×`), `Single Scan`, `Live Sweep` (`Live ON`) y `■ Stop`.
- **Casilla `Mostrar S11` (`Show S11`):** superpone la curva de pérdida de retorno (`S11 dB`) sobre la de transmisión (`S21 dB`) para comprobar al mismo tiempo qué tan bien adaptado está el filtro a `50 Ω` en su banda pasante.
- **Clasificación automática y métricas clave:**
  - Detecta automáticamente si el dispositivo bajo prueba es **`PASA-BANDA` (`BAND-PASS`)**, **`PASA-BAJOS` (`LOW-PASS`)**, **`PASA-ALTOS` (`HIGH-PASS`)**, **`RECHAZA-BANDA` (`BAND-STOP`)** o **`PLANO` (`FLAT`)** (variación total menor a `3 dB`, típico de un atenuador o puente directo).
  - **`Pérdida de Inserción` (`Insertion Loss`):** atenuación mínima en la banda pasante y **rizado (*ripple*)** interior en dB.
  - **`Corte −3 dB / BW` (`Cutoff −3 dB / BW`):** calcula por interpolación las frecuencias exactas **`fL`** y **`fH`** donde la señal cae `3,01 dB` respecto al pico, más el ancho de banda resultante (`BW`).
  - **`Frec. Central / Q` (`Center Freq / Q`):** muestra la frecuencia central y el factor de selectividad **`Q`**. En filtros **`RECHAZA-BANDA` (`BAND-STOP`)**, la aplicación calcula la frecuencia central geométrica (`fc = √(fL × fH)`) para el cálculo de `Q` y muestra de forma separada **`fN` / `fNotch`**, que es el punto exacto de máxima profundidad del rechazo.
  - **`Rechazo / S11` (`Stopband / S11`):** atenuación alcanzada fuera de banda (o profundidad total del *notch*) y peor `S11` medido dentro de la banda pasante.
- **Gráfica limpia e interactiva:** resalta la banda pasante, dibuja la línea horizontal de **`−3 dB`** y coloca las etiquetas `fL`, `fH` y `fNotch` siempre encima de las curvas (separándolas automáticamente a izquierda y derecha en filtros muy estrechos para que nunca se monten). Haz **clic** para bloquear el cuadro flotante en un punto (insignia **`PINNED`** que ignora el movimiento del ratón para leer o capturar con comodidad); haz clic en el mismo punto, **doble clic** o pulsa **`Esc`** para soltarlo.
- **Exportación:** **`Exportar .s2p` (`Export .s2p`)** y **`Exportar .csv` (`Export .csv`)**.

---

### 3.4 Pestaña `Cable` — Longitud, Pérdidas, Calibración de VF y Z₀

Mide la longitud física de un cable coaxial, detecta si el extremo lejano está abierto, en corto o conectado a una carga, estima su atenuación real en un sentido y determina la impedancia característica (`50 Ω` vs. `75 Ω`) de cables sin marcar.

- **Montaje en banco:** conecta un extremo del coaxial al **Puerto 1 (S11)** y deja el extremo lejano **ABIERTO** (al aire) o en **CORTO**. *(No hace falta usar el Puerto 2).*
- **Elegir rango de frecuencias:** usa los presets **`Corto 1–30` (`Short 1–30`)**, **`VHF 1–150` (`VHF 1–150`)** o **`UHF 1–500` (`UHF 1–500`)** (o un rango manual). Como guía práctica: para cables largos (>20 m) usa rangos más bajos (p. ej. `1–30 MHz`) y suficientes puntos (`201`–`401`) para que la fase no dé saltos mayores a medio giro entre puntos; para latiguillos cortos (1–5 m) funcionan muy bien `1–150 MHz` o `1–500 MHz`.
- **Tipo de cable y Factor de Velocidad (`Tipo de Cable / VF`):** elige entre 8 presets habituales — `RG-58` (`0.66`), `RG-174` (`0.66`), `RG-213` (`0.66`), `RG-316 PTFE` (`0.70`), `RG-8X` (`0.82`), `RG-6 75Ω` (`0.82`), `LMR-240 / KMR-240` (`0.84`), `LMR-400 / KMR-400` (`0.85`) — o **`VF Personalizado...` (`Custom VF...`)** (`0.30`–`0.99`). Al cambiar el VF, la longitud y la pérdida por cada 100 m se recalculan al instante sin repetir el barrido.
- **Herramienta `Longitud conocida (Calibrar VF)` (`Known length (Calibrate VF)`):**
  ¿Tienes un carrete o cable sin serigrafía y quieres conocer su VF exacto?
  1. Mide físicamente un tramo con cinta métrica (por ejemplo `1.82 m` o `6.0 ft`).
  2. Realiza un barrido del cable con el extremo **ABIERTO** o en **CORTO**.
  3. Escribe esa medida en el campo **`Longitud conocida (Calibrar VF)`**, selecciona **`m`** o **`ft`**, y pulsa **`Calc VF`**.
  4. La aplicación calcula el factor de velocidad real, cambia automáticamente a **`VF Personalizado...` (`Custom VF...`)**, lo recuerda para futuras mediciones y actualiza la longitud y las pérdidas `dB / 100 m`.
- **Tarjetas de resultado y vistas de gráfica:**
  - **`Longitud / Distancia` (`Length / Distance`):** muestra la longitud física en metros y pies, junto con la longitud eléctrica y el VF aplicado.
  - **`Extremo Lejano` (`Far End`):** clasifica automáticamente **`ABIERTO` (`OPEN`)**, **`CORTO` (`SHORT`)** o **`CON CARGA` (`LOADED`)**, acompañado del coeficiente de ajuste **`R²`**. Un `R²` cercano a `0.99–1.00` confirma una medición limpia; si baja de `0.92`, el aviso `(ruido)` / `(noisy)` indica posibles empalmes defectuosos, agua en el cable o demasiada distancia para ese rango/puntos.
  - **`Pérdida (1 Sentido)` (`One-Way Loss`):** muestra la atenuación de ida (la mitad de la pérdida de retorno) en dB y normalizada en **`dB / 100 m`** (y **`dB / 100 ft`**). Sobre la gráfica aparece además una tira resumen con la pérdida interpolada en **`10`, `30`, `50`, `145` y `435 MHz`** (las que entren en tu barrido).
  - **Conmutador de vista:** alterna entre **`Pérdida 1 Sentido (dB)` (`One-Way Loss (dB)`)** y **`Fase Desenrollada (°)` (`Unwrapped Phase (°)`)** (donde la línea punteada muestra la recta de ajuste sobre la fase continua). Haz **clic** sobre la curva para bloquear el cuadro flotante (**`PINNED`**) y **clic en el mismo punto**, **doble clic** o **`Esc`** para soltarlo.
- **Medir impedancia desconocida — `Z₀ Desconocido (Open + Short)` (`Unknown Z₀ (Open + Short)`):**
  1. Con el extremo lejano del cable **abierto**, pulsa **`Capturar Open` (`Capture Open`)** hasta ver `✓`.
  2. Sin cambiar el rango de frecuencias, pon un cortocircuito en el extremo lejano y pulsa **`Capturar Short` (`Capture Short`)** hasta ver `✓`.
  3. La tarjeta **`Z₀ Característica` (`Characteristic Z₀`)** mostrará la impedancia medida en ohmios junto a su clasificación orientativa (`~50 Ω`, `~75 Ω`, `~93 Ω` o valor exacto), filtrando automáticamente las resonancias de cuarto de onda. Usa **`Reiniciar Z₀` (`Reset Z₀`)** para empezar una nueva medición.
- **Exportación:** **`Exportar .s1p` (`Export .s1p`)** y **`Exportar .csv` (`Export .csv`)**.

---

### 3.5 Pestaña `Choke` — Evaluador de Choques de Modo Común y Baluns

Evalúa de forma directa la eficacia de baluns de corriente 1:1, choques de ferrita en coaxial o núcleos toroidales (FT240-43, FT240-31, etc.) mediante el método estándar de 2 puertos en serie (**G3TXQ / K9YC**).

- **Montaje en banco (método serie de 2 puertos):**
  1. Utiliza una pequeña plantilla con dos conectores (SMA o SO-239) cuyas **masas (carcasas)** estén unidas directamente entre sí con un puente corto.
  2. Calibra **`S21 THRU`** enlazando temporalmente entre sí los dos pines centrales (vivos) del Puerto 1 y del Puerto 2 (sin tocar masa).
  3. Retira el puente entre los vivos y conecta ahí **en serie** el choque bajo prueba: **vivo del Puerto 1 → extremo 1 de la malla del choque → extremo 2 de la malla del choque → vivo del Puerto 2**. *(Si el choque es un coaxial enrollado en ferrita, une el vivo con la malla en cada extremo del choque para medir el camino de modo común. Si falta calibración **`S21 THRU`**, verás un aviso discreto en el panel izquierdo recordándotelo).*
- **Presets y controles:** **`HF 1–30`**, **`HF+6m`** (`1–55 MHz`) y **`VHF 30–180`** (`30–180 MHz`), `Points` (`51`–`401`), `Avg` (`Off`–`8×`), `Single Scan`, `Live Sweep` (`Live ON`) y `■ Stop`.
- **Dos vistas del gráfico (con bandas ITU sombreadas):**
  - **`Atenuación (dB)` (`Attenuation (dB)`):** muestra cuánta corriente de modo común bloquea el choque en dB, con líneas guía en **`20 dB`** y **`30 dB`**.
  - **`|Zcm| / R / X (Ω)`:** descompone la impedancia de modo común calculada (`Zcm = 2 × Z₀ × (1 − S21) / S21`) en tres curvas: magnitud total **`|Zcm|`**, resistencia **`R`** y reactancia **`|X|`**, con líneas guía en **`1 kΩ`** y **`3 kΩ`**.
- **Por qué importa `Resistivo` vs. `Reactivo`:**
  - Un choque **`Resistivo` (`Resistive`)** (donde `R ≥ |X|`) convierte la RF parásita en calor dentro de la ferrita y ofrece una supresión fiable independientemente de la longitud del coaxial.
  - Un choque **`Reactivo` (`Reactive`)** (donde `|X| > R`) se comporta sobre todo como inductancia o capacitancia; en una instalación real puede resonar con la reactancia del cable bajando su atenuación efectiva.
- **Tabla de evaluación por banda amateur (`160m` a `2m`):**
  Para cada banda dentro de tu barrido (según la **Región ITU** seleccionada junto a **`Bandas`** en la pestaña `VNA`) muestra atenuación mínima (`Mín dB`), atenuación media (`Med dB`), `|Zcm|` medio, carácter (`Tipo`: `Resistivo`/`Reactivo`) y calificación rápida (`Estado`):
  - **`BUENO` (`GOOD`)**: atenuación mínima **`≥ 25 dB`**.
  - **`REGULAR` (`MARGINAL`)**: entre **`15` y `25 dB`**.
  - **`DÉBIL` (`WEAK`)**: menor a **`15 dB`**.
- **Tarjetas resumen, marcador y exportación:** resumen de `Supresión Pico`, `Pico |Zcm|`, `Carácter Dominante` y conteo de `Bandas Aptas (≥ 25 dB)`. Haz **clic** sobre la curva para bloquear el cuadro flotante (**`PINNED`**) y **clic en el mismo punto**, **doble clic** o **`Esc`** para soltarlo. Exporta en **`Exportar .s2p` (`Export .s2p`)** y **`Exportar .csv` (`Export .csv`)**.

---

### 3.6 Pestaña `Multi-Band` — Escáner Secuencial de Antenas Multibanda

Diseñada para revisar de una sola vez antenas multibanda (EFHW, dipolos abanico, verticales con trampas o antenas bibanda/tribanda VHF/UHF) sin tener que escribir rangos a mano banda por banda. Conecta tu antena al **Puerto 1 (S11)**.

- **Seleccionar bandas:**
  - **Grupos rápidos:** **`HF Todas (80–10m)` (`HF All (80–10m)`)**, **`EFHW (40/20/15/10m)`** (activo por defecto), **`HF + 6m`** y **`V/U (6m/2m/70cm)`**. El botón del grupo activo queda resaltado; si vuelves a pulsar el grupo ya activo, desmarca sus bandas.
  - **Selección individual y `Limpiar` (`Clear`):** marca o desmarca libremente cualquier banda desde `160m` hasta `70cm` (los límites de frecuencia siguen la **Región ITU** seleccionada junto a **`Bandas`** en la pestaña `VNA`). El botón **`Limpiar` (`Clear`)** junto a los grupos desmarca todas las bandas de un clic (si quedan `0` bandas marcadas, el botón de escaneo se deshabilita con aviso hasta que elijas al menos una).
- **Ejecutar el escaneo:** elige **`Puntos / banda` (`Points / band`)** (`51`, `101` o `201`) y pulsa **`Escanear Bandas` (`Scan Selected Bands`)**. La barra de progreso indica qué banda está barriendo el equipo en cada instante; puedes detenerte en cualquier momento con **`■ Stop`**.
- **Gráfico de barras y tabla de resultados:**
  - Cada banda recibe un código de color y estado según su mínimo VSWR:
    - **`EXCELENTE` (`EXCELLENT`)**: `VSWR ≤ 1,5:1` (verde)
    - **`BUENO` (`GOOD`)**: `1,5 < VSWR ≤ 2,0:1` (azul)
    - **`SINTONIZADOR` (`TUNER`)**: `2,0 < VSWR ≤ 3,0:1` (ámbar — utilizable con acoplador)
    - **`ALTO` (`HIGH`)**: `VSWR > 3,0:1` (rojo)
  - La gráfica muestra las barras con líneas guía en `1.5:1` y `2.0:1` y resumen flotante al pasar el cursor. La tabla detalla `Mín VSWR`, `Frec. Res.`, `RL (dB)`, `Z (R ± jX)`, `BW 1.5:1`, `BW 2.0:1` y `Estado`. El botón **`Limpiar` (`Clear`)** en la cabecera de la tabla borra los resultados anteriores.
- **Abrir en detalle en `VNA`:** haz clic sobre **cualquier fila de la tabla o cualquier barra del gráfico** para saltar automáticamente a la pestaña **`VNA`** con el rango exacto de esa banda cargado y lanzar un barrido completo con Carta de Smith.
- **Exportación:** pulsa **`Exportar .csv` (`Export .csv`)** para guardar el informe resumido de todas las bandas escaneadas.

---

## 4. Controles Globales, Capturas, Atajos y Firmware

### Herramientas globales (siempre visibles)

A la derecha de la barra de pestañas tienes tres herramientas disponibles en los 6 modos:

- **`☀ Daylight` / `☾ Dark`:** alterna entre el tema oscuro de laboratorio y el tema claro de alto contraste pensado para trabajar al aire libre bajo el sol. Tu preferencia se recuerda automáticamente y las capturas PNG/video adoptan el tema activo.
- **`📷 PNG` (Pantallazo técnico + portapapeles):** genera una imagen compuesta en alta definición (`1600×900`) que incluye las gráficas de la pestaña activa junto a un **encabezado técnico de telemetría** (modelo, modo, calibración activa, fecha y hora local, rango y resumen numérico del barrido). La descarga automáticamente con nombre descriptivo (p. ej. `SAA2_140-150MHz_...png` o `SAA2_filter_...png`) e intenta copiarla al portapapeles (**`Guardado y Copiado`** / `Saved & Copied`, o **`PNG Guardado`** / `PNG Saved` si el navegador bloquea el acceso al portapapeles) para que puedas pegarla directamente con `Ctrl+V`.
- **`REC` (Grabación de clip de video):** graba un clip compuesto (`1280×720`, 15 cuadros por segundo, en formato `.webm` o `.mp4` según tu navegador) con barra de telemetría en vivo — muy útil para documentar el ajuste de una antena o filtro en movimiento. Muestra un contador en rojo (`REC 00:12 / 01:00`) con un límite de seguridad de **1 minuto** y se descarga automáticamente al pulsar `REC` de nuevo, al llegar a `01:00` o si cambias de pestaña.
- **`EN / ES` y `?` (en la barra superior):** **`EN / ES`** cambia inmediatamente toda la interfaz y las gráficas entre inglés y español sin desconectar el equipo ni perder el barrido en pantalla; **`?`** abre la **`Guía Rápida`** (`Quick Guide`) integrada (resumen en 4 pasos, mapa de las 6 pestañas, atajos clave y enlace **`Abrir Manual Completo (ES) ↗`** / `Open Full User Manual (EN) ↗`).

### Actualización de Firmware desde el navegador (`Flash FW`)

Puedes actualizar el firmware de tu **NanoVNA-SAA2 (2,8")** o **NanoVNA-SAA-2N (4,0")** directamente desde la aplicación web, sin instalar herramientas externas:

> **⚠️ Elige el archivo `.bin` correcto para tu pantalla:**  
> - **NanoVNA-SAA2 (2,8"):** usa `firmware.bin` (o `SAA2-DipStick-*.bin`).  
> - **NanoVNA-SAA-2N (4,0"):** usa `firmware_saa2n.bin` (o `SAA2N-DipStick-*.bin`).  
> Si flasheas por error el de la otra pantalla no se daña el equipo, pero la pantalla quedará en blanco hasta que repitas el proceso con el archivo correcto.

**Pasos para flashear:**

1. Apaga el analizador (**OFF**).
2. Mantén presionado el **botón más cercano al interruptor de encendido** y pasa el interruptor a **ON**. La pantalla quedará completamente **en blanco** (modo **Bootloader DFU**).
3. Conecta el equipo al PC por USB y pulsa **`Flash FW`** en la barra superior de la aplicación web.
4. Pulsa **`Conectar puerto DFU` (`Connect DFU Port`)** y selecciona el puerto serie del analizador *(si tenías una sesión VNA abierta, la aplicación la desconecta automáticamente antes de abrir el puerto DFU)*.
   - *Nota en Windows / Chrome:* en modo DFU el puerto suele mostrarse con la palabra **`"Demo"`** en el nombre (por ejemplo *STMicroelectronics Virtual COM Port / Demo*). Selecciónalo; la aplicación confirmará automáticamente el modo DFU y mostrará **`DFU Ready`** en verde. *(Si el equipo encendió en modo normal por descuido, mostrará **`No está en modo DFU` (`Not in DFU mode`)** y cerrará el puerto sin tocar nada).*
5. Arrastra y suelta tu archivo **`.bin`** (o haz clic en el recuadro para buscarlo). La aplicación comprueba automáticamente que sea un archivo válido (`4 KB – 240 KB` y compatible con SAA2 / SAA-2N) y muestra **`OK`** junto a su huella **SHA-256**.
6. Pulsa **`Flashear Firmware` (`Flash Firmware`)** y **no desconectes el cable USB** hasta llegar al **`100%`** *(mientras escribe, la ventana bloquea el cierre accidental para proteger el equipo)*.
7. Al terminar, verás **`Flasheado · Reiniciando` (`Flashed · Rebooting`)** y el equipo arrancará automáticamente en modo normal conservando tus calibraciones y ajustes internos. Cierra la ventana y pulsa **`Conectar USB` (`Connect USB`)** para volver a medir.

### Tabla completa de atajos de teclado y ratón

*(Los atajos de teclado funcionan siempre que no estés escribiendo dentro de una casilla numérica o de texto).*

| Atajo / Acción | Dónde funciona | Qué hace |
|---|---|---|
| **`Espacio`** | `VNA`, `Filter`, `Cable`, `Choke` | Inicia `Live Sweep` o detiene el barrido activo. |
| **`Espacio`** | `Tune` | Inicia o pausa el monitoreo continuo en vivo. |
| **`Espacio`** | `Multi-Band` | Inicia o detiene el escaneo secuencial de bandas. |
| **`←`** / **`→`** | `VNA` | Fija y mueve el marcador 1 punto a izquierda o derecha (desde el punto fijado o la resonancia). |
| **`Shift + ←`** / **`Shift + →`** | `VNA` | Salta el marcador fijado 10 puntos a izquierda o derecha. |
| **`↑`** / **`↓`** | `Tune` | Sube o baja la frecuencia un paso (`10 kHz` a `1 MHz`). |
| **`Esc`** | Global (`VNA`, `Filter`, `Cable`, `Choke`, `Flash FW`, `Guía Rápida`) | Cierra ventanas abiertas (`Flash FW` salvo durante el flasheo, o `Guía Rápida`), o suelta el marcador fijado (`Fijado ×` / `PINNED`). |
| **`Enter`** | Casillas `Start`/`Stop` (`VNA`, `Filter`, `Cable`, `Choke`) | Ejecuta inmediatamente un `Single Scan` con el nuevo rango. |
| **`Enter`** | `Frecuencia` (`Tune`), `VF Personalizado` o `Longitud conocida` (`Cable`) | Aplica la frecuencia en `Tune`, aplica el VF personalizado o ejecuta `Calc VF` en `Cable`. |
| **Clic en gráfica** | `VNA`, `Filter`, `Cable`, `Choke` | Fija el marcador en ese punto (`Fijado ×` en `VNA`; cuadro bloqueado `PINNED` en `Filter`/`Cable`/`Choke`). Clic en el mismo punto lo suelta. |
| **Doble clic en gráfica** | `VNA`, `Filter`, `Cable`, `Choke` | Suelta el marcador fijado. |
| **Rueda del ratón** | Gráfica cartesiana (`VNA`) | Acerca o aleja el span centrado en la frecuencia bajo el cursor. |
| **`Shift + rueda`** | Gráfica cartesiana (`VNA`) | Desplaza el rango de frecuencias hacia izquierda o derecha. |
| **Clic en barra o fila** | `Multi-Band` | Abre esa banda directamente en `VNA` y realiza un barrido de detalle. |

---

## 5. Solución Rápida de Problemas

| Síntoma | Causa más probable | Solución práctica |
|---|---|---|
| **No aparece ningún puerto USB al pulsar `Conectar USB`** | Cable USB solo de carga, navegador sin soporte USB o el equipo está en modo DFU (pantalla en blanco). | Prueba otro cable USB de datos; usa Chrome, Edge, Brave u Opera; verifica que el analizador muestre su pantalla normal. En Linux, asegúrate de que tu usuario pertenezca al grupo `dialout`. |
| **El puerto aparece pero no conecta o falla al abrir** | Otro programa (`NanoVNA-App`, `NanoVNA-Saver`, terminal serie u otra pestaña del navegador) tiene el puerto ocupado. | Cierra cualquier otra aplicación o pestaña que esté usando ese puerto COM y vuelve a pulsar **`Conectar USB` (`Connect USB`)**. |
| **Al pulsar `Conectar USB` aparece un error de firmware no reconocido** | El NanoVNA-SAA2 / SAA-2N tiene instalado el firmware de fábrica en lugar de **SAA2-DipStick**. | Instala el firmware **SAA2-DipStick** directamente desde el botón **`Flash FW`** siguiendo los pasos de la sección 4 (elige el `.bin` de `2,8"` o `4,0"` según tu modelo). |
| **En `PC Raw 0x30` capturé Open, Short y Load, pero las lecturas siguen mal y dice `CAL: RAW`** | Faltó pulsar el botón de cálculo y activación tras capturar los pasos. | Pulsa **`Aplicar SOLT` (`Apply SOLT`)** dentro del panel `Calibración PC (SOLT)` y confirma que la barra superior muestre **`CAL: EXACT`** en verde. |
| **En `Cable` la longitud sale desplazada respecto a la medida real con cinta** | El **Factor de Velocidad (VF)** elegido no coincide con el dieléctrico real de tu coaxial, o el barrido incluye muy pocos puntos para un cable largo. | Selecciona el tipo de cable exacto o usa la herramienta **`Longitud conocida (Calibrar VF)`** con un tramo medido para obtener el VF real. Si `R²` es bajo, reduce el rango (p. ej. `1–30 MHz`) o sube `Points` a `201`/`401`. |
| **En `Cable` aparece la etiqueta `CON CARGA` (`LOADED`) y no muestra longitud** | El extremo lejano del cable está conectado a una antena adaptada o a una carga de `50 Ω`, por lo que casi no regresa señal reflejada. | Desconecta la antena o carga y deja el extremo lejano **totalmente abierto** (al aire) o en **cortocircuito**; vuelve a ejecutar `Single Scan`. |
| **Aparece un pequeño escalón o aguja cerca de `140 MHz`** | Transición interna de hardware entre los dos sintetizadores del SAA2 / SAA-2N (`Si5351` por debajo de `140 MHz` y `ADF4350` a partir de `140 MHz`). | Es un comportamiento normal del hardware. Evita centrar un filtro crítico justo en `140,0 MHz` sin calibrar sobre el mismo rango; el motor SOLT nunca interpola cruzando `140 MHz`, por lo que conviene calibrar incluyendo puntos a ambos lados si barres bandas que cruzan esa frecuencia. |
| **En `Filter` o `Choke` la línea `S21` no llega a `0 dB` o marca pérdida extraña** | Falta calibración `S21 THRU` para el cableado/plantilla actual, o los puertos están intercambiados. | Comprueba que la señal sale del **Puerto 1** y entra al **Puerto 2**, y realiza la calibración **`Thru`** (en el equipo si usas `Flash 0x88`, o en `PC Raw 0x30` + **`Aplicar SOLT`**). |
| **Tras una actualización de la web app, no veo botones nuevos o el diseño sale antiguo** | El navegador sigue cargando una copia anterior guardada para uso sin conexión. | Con conexión a internet, haz una recarga forzada con **`Ctrl + Shift + R`** (en macOS: **`Cmd + Shift + R`**). Si usas la app instalada, ciérrala por completo y vuelve a abrirla; si persiste, borra los datos del sitio en el icono del candado/ajustes de la barra de direcciones y recarga. |
| **Al flashear firmware con `Flash FW`, el equipo enciende con la pantalla en blanco** | Se flasheó el archivo correspondiente al otro tamaño de pantalla (`2,8"` vs. `4,0"`). | El modo Bootloader DFU sigue intacto: apaga el equipo, entra de nuevo en DFU (botón junto al interruptor + encender), abre **`Flash FW`** y flashea el `.bin` correcto para tu modelo (`SAA2` 2,8" o `SAA2N` 4,0"). |

---

## Agradecimientos

- Un reconocimiento especial a **`myqrplife`** y a su proyecto de escritorio **[DipDesk](https://github.com/myqrplife/DipDesk)**, que sirvió de inspiración para el **Modo Demo** y el enfoque práctico de herramientas RF especializadas por pestaña en esta interfaz web.
- Gracias también a toda la comunidad radioaficionada y de código abierto alrededor del ecosistema **NanoVNA** y **DipStick**, cuyo trabajo continuo hace posible disfrutar de instrumentación RF accesible en el banco de trabajo y en el campo. 73!
