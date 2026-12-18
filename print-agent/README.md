# gocam360 · Agente de impresión

Conecta la cola de impresión del evento con la impresora térmica (DNP, Fuji, etc.) de la laptop de la estación. Cuando una foto se manda a imprimir, el agente:

1. descarga la versión 10x15 a 300 dpi (1844×1240) con el marco ya aplicado por Cloudinary;
2. la imprime a página completa;
3. la marca como **Impresa** en el dashboard, lo que dispara el aviso por WhatsApp.

Guarda además una copia local de cada JPG en `impresiones/<CODIGO>/`.

## Requisitos

- Windows 10 u 11 con el driver de la impresora instalado y papel 4x6 (10x15) configurado.
- [Node.js 22 o superior](https://nodejs.org).
- Una cuenta de **operador** asignada al evento. Créala en *Usuarios* del dashboard.

## Instalación

1. Copia la carpeta `print-agent` a la laptop.
2. Copia `.env.example` como `.env` y complétalo:
   - **`EVENT_CODE`**: el código del evento (el del QR).
   - **`PRINTER_NAME`**: el nombre exacto de la impresora. Para verlo:
     ```powershell
     Get-Printer | Select-Object Name
     ```
   - **`PAPER_NAME`** (opcional): parte del nombre del papel en el driver, por ejemplo `4x6` o `PC`.
   - **`STRIP_PAPER_NAME`** (opcional, solo servidor propio): papel para las **tiras de fotos**. El servicio media entrega una hoja 10x15 (1240×1844) con dos tiras 5x15 iguales lado a lado; elige el tamaño del driver que corta al medio (en DNP suele llamarse `PR (2x6) x2` → pon `2x6`). Vacío = usa `PAPER_NAME` y la hoja sale sin cortar.
   - **`MODE`**:
     - `manual`: imprime solo lo que el operador marca **Imprimir**.
     - `auto`: imprime cada solicitud de una foto aprobada apenas llega.
3. Haz doble clic en **`iniciar-agente.cmd`**. La primera vez instala las dependencias.

## Probar sin impresora

- **Solo descargar y marcar, sin imprimir:** `DRY_RUN=true`.
- **Generar un PDF por foto en `pdf/`:**
  ```
  PRINTER_NAME=Microsoft Print to PDF
  PRINT_TO_FILE_DIR=pdf
  ```

## Cómo funciona

- **Detección:** escucha los cambios de la cola por Realtime y además revisa cada `POLL_SECONDS` (15 s por defecto) por si se cae la conexión.
- **Varias impresoras:** puedes tener una laptop por impresora, cada una con su `AGENT_ID`. Cada trabajo se reclama de forma atómica, así que nunca se imprime dos veces.
- **Fallos:** si una impresión falla, la solicitud vuelve a **Pendiente** con el motivo visible en el dashboard (⚠). En modo `auto` se reintenta hasta 3 veces por sesión.
- **Reimprimir:** marca la foto otra vez como **Imprimir** en el dashboard.
- **Cierre inesperado:** si cierras el agente a mitad de un trabajo, al volver a abrirlo lo retoma.
