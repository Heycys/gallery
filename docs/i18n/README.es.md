<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/wordmark-dark.png">
    <img src="../../.github/readme/wordmark-light.png" alt="Gallery" width="150">
  </picture>
</p>

### Escribe documentos con tu agente, en tus propias carpetas

Gallery es un espacio de trabajo para documentos que se ejecuta en tu equipo. Abre una carpeta que ya tengas y podrás leer y editar sus documentos como lo harías en Notion. Los cambios se guardan en los propios archivos, así que tú y tu agente trabajan sobre los mismos.

**[Pruébalo en el navegador](https://gallerydocs.com/)** (página en inglés). No hay que instalar nada, y puedes editar ahí mismo los archivos de ejemplo.

[English](../../README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · **Español**

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/hero-dark.webp">
  <img src="../../.github/readme/hero-light.webp" width="100%" alt="Una animación en bucle con una sola ventana de Gallery, que tiene la carpeta de un proyecto en la barra lateral. Primero, «Ask your agent, and keep writing» (pídeselo a tu agente y sigue escribiendo): se envía una petición y, mientras una persona escribe en el informe de avance, los cambios del agente van apareciendo alrededor, lo añadido en verde y lo eliminado en rojo, con una barra que dice «Agent made changes +14 −13»; la persona hace clic en Accept. Después, «Change a number, the chart follows» (cambia un número y el gráfico cambia con él): se edita una celda de una tabla y el gráfico de barras de debajo se vuelve a dibujar. Por último, «The whole folder opens here» (toda la carpeta se abre aquí): un archivo CSV se abre como tabla, se cambia una de sus etiquetas y luego se abre un libro de Excel.">
</picture>
</p>

### Por qué Gallery

Cuando un agente escribe por ti, sus planes, informes y notas acaban repartidos por las carpetas de tus proyectos. Leerlos como código fuente cansa, y corregir algo a mano resulta tedioso. Si los pasas a un **documento en línea**, un agente local ya no puede leerlos ni escribirlos con las herramientas de archivos que conoce.

Gallery deja los archivos donde están y te da una página donde leerlos y editarlos. Lo que escribe tu agente aparece en esa página, y lo que cambias tú ya está en el archivo la próxima vez que el agente lo lee.

### Inicio rápido

**La app de escritorio.** Descarga desde [Releases](https://github.com/Heycys/gallery/releases/latest) el instalador para Windows x64 o macOS (Apple silicon o Intel), ábrelo y añade una carpeta. No necesitas Node.js ni un agente. La versión para Windows es, por ahora, una versión preliminar sin firmar, así que Windows te avisará al instalarla; las de Mac están firmadas y notarizadas por Apple.

**La línea de comandos.** Necesitas Node.js 22.13 o posterior, y Chrome, Microsoft Edge o, en macOS, Safari.

```bash
npm i -g @heycys/gallery
gallery skill install
gallery open
```

El segundo comando instala la skill complementaria en Claude Code y en Codex, en el que tengas instalado o en los dos. Si usas la app de escritorio u otro agente, abre **Install Skill** (instalar la skill) en **Settings** (ajustes) y envíale a tu agente el prompt que encontrarás ahí. Después, abre una sesión nueva con tu agente y dile:

> Usa Gallery para convertir el material y los datos de `./research` en un informe, con un resumen de las conclusiones, una tabla comparativa y un gráfico de tendencia.

### Las carpetas que ya tienes

Elige **Add folder…** (añadir carpeta) en el botón de crear, arriba a la derecha de la barra lateral, para poner ahí una carpeta tal como está en tu disco: un proyecto, tus notas o una bóveda de Obsidian. No se copia ni se convierte nada. Los archivos Markdown se editan por bloques, los CSV, los JSONL y los de Excel se abren como tablas, los PDF se abren para consultarlos, y puedes poner dos archivos cualesquiera uno al lado del otro.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/folders-dark.png">
  <img src="../../.github/readme/folders-light.png" width="100%" alt="Dos archivos de la misma carpeta de proyecto, uno al lado del otro. A la izquierda, Rollout plan.md, con un cuadro destacado, una tabla y una lista de tareas. A la derecha, Canary tasks.csv como tabla, con etiquetas de colores en las columnas Repo y Result.">
</picture>
</p>

<details>
<summary>Qué puedes hacer con cada tipo de archivo</summary>
<br>

| Archivo | En la página | Aceptar, revertir | Notas | Historial de versiones |
| --- | --- | :---: | :---: | :---: |
| Documento de Gallery (`.html`) | Editar por bloques | ✓ | ✓ | ✓ |
| Markdown | Editar por bloques | ✓ | ✓ | ✓ |
| Otras páginas web | Editar textos, imágenes y enlaces | | ✓ | ✓ |
| CSV, TSV, JSONL | Editar como tabla | | | ✓ |
| Texto, JSON, YAML, LaTeX, código | Editar como texto | | | ✓ |
| Excel | Editar celdas, fórmulas y formatos | | | |
| Imágenes | Ver, recortar y girar | | | |
| PDF, audio, video | Ver o reproducir | | | |

La edición por bloques, la edición de páginas web y el historial de versiones funcionan con archivos de hasta 2 MB. En una bóveda de Obsidian, los wikilinks, los cuadros destacados (callouts), las etiquetas y el contenido incrustado se leen igual que en Obsidian; sus plugins no se ejecutan.

</details>

### Tú y tu agente, escribiendo a la vez

Cuando tu agente escribe en un documento de Gallery o un archivo Markdown que tienes abierto, su texto aparece en su sitio en la página. Tu cursor, tu selección y tu historial de deshacer se quedan como estaban, y Gallery combina los cambios de ambos bloque por bloque. Lo que el agente añadió se marca en verde, y lo que eliminó se muestra en rojo, tachado. En la barra inferior puedes aceptar sus cambios con **Accept** o revertirlos con **Revert**.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/review-dark.png">
  <img src="../../.github/readme/review-light.png" width="100%" alt="La última sección del informe de avance, con los cambios de un agente marcados en verde y rojo. Una frase está enmarcada en rojo. Su tarjeta de conflicto dice que tú y el agente cambiaron el mismo sitio, muestra tu versión y la del archivo, y ofrece Keep mine (conservar la mía) y Use the file's (usar la del archivo). A su derecha está la barra «Agent made changes +14 −13», con Revert y Accept.">
</picture>
</p>

Si los dos cambian el mismo texto, una tarjeta muestra ambas versiones y espera a que elijas. La misma tarjeta aparece cuando un agente reescribe todo el archivo a partir de una copia antigua y deshace algo que acabas de guardar.

### Dejar notas y devolvérselas al agente

Selecciona un texto o un bloque, elige **Annotate** (anotar) y escribe qué quieres cambiar. Cuando termines, basta una frase para pasarle las notas al agente: *«Revísalo según mis notas, actualiza los datos del gráfico y conserva las conclusiones que edité»*. El agente las lee con `gallery notes` y marca cada una como hecha a medida que la resuelve. Las notas se guardan en la carpeta de datos de Gallery, así que nunca acaban dentro del documento ni de un archivo exportado.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/notes-dark.png">
  <img src="../../.github/readme/notes-light.png" width="100%" alt="La segunda sección del informe de avance, con una tabla que compara tres versiones. En el texto, «v1.2+ joined the canary this week, so its numbers come next week» (la v1.2+ entró esta semana en la prueba canary, así que sus cifras llegan la próxima) está marcado en amarillo, y al lado se está escribiendo una nota: «Update table 1 and figure 2 once the numbers land.» (cuando lleguen las cifras, actualizar la tabla 1 y la figura 2).">
</picture>
</p>

### Editar como en Notion

Arrastra un bloque por su tirador para moverlo, o escribe `/` para insertar una tabla, una fórmula o un bloque de código. Si una página necesita más de lo que cabe en Markdown, pídele a tu agente un documento de Gallery. Es un único archivo `.html` en la misma carpeta, en el que caben diagramas de flujo, columnas, bases de datos y gráficos que tu agente dibuja a partir de tus datos, y se edita como cualquier otra página. Cuando esté terminado, puedes exportarlo como un único archivo HTML que cualquiera puede abrir sin conexión, o como PDF, Word o Markdown.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/blocks-dark.png">
  <img src="../../.github/readme/blocks-light.png" width="100%" alt="La primera sección del informe de avance: cuatro tarjetas de métricas, un párrafo y una línea nueva en la que se acaba de escribir una barra diagonal. El menú de bloques está abierto sobre un diagrama de flujo de tres pasos.">
</picture>
</p>

### Tus archivos siguen siendo archivos normales

Si cambias una frase en la página, Gallery reescribe solo las líneas que la contienen. Puedes revisarlo línea por línea con `git diff`:

```diff
 ## Cómo volver atrás
 
-Si la tasa de aprobación sigue por debajo del 70 % durante dos días, desactivar los PR automáticos.
+Si la tasa de aprobación sigue por debajo del 70 % durante tres días, desactivar los PR automáticos.
```

Para volver atrás no necesitas Git. Una vez que has abierto un archivo en Gallery, se guarda una versión cada vez que tú u otro programa escriben en él (salvo los libros de Excel y las imágenes), y puedes restaurarla desde **Version history** (historial de versiones), incluso después de renombrar o mover el archivo. Se conservan las 30 últimas versiones y, de las anteriores, una por hora, hasta 50 más. Las versiones y las notas se guardan en la carpeta de datos de Gallery, no en las tuyas.

### Y además

- **Enlaces y búsqueda.** Escribe `[[` para enlazar otra página y consulta qué páginas enlazan a la actual. La búsqueda recorre el texto de los documentos de todas las carpetas que hayas añadido; los archivos de Excel, los PDF y los de código se encuentran por su nombre.
- **Bases de datos.** Un mismo conjunto de registros se puede ver como tabla, tablero, lista, tarjetas, calendario o gráfico.
- **Tu propia página de inicio.** Coloca tarjetas con tus tareas, los documentos recientes o una cuenta regresiva, y pídele a tu agente la que te falte.
- **Importar.** Los archivos de Word, PDF y EPUB y los ZIP exportados de Notion se convierten en documentos de Gallery.

### Conviene saber

- **Se ejecuta solo en tu equipo.** El servidor solo escucha en 127.0.0.1. No hay cuenta ni nube, y lo único que llama a un modelo de lenguaje es tu propio agente. En Windows y macOS, después de abrirlo la primera vez, Gallery arranca en segundo plano cada vez que inicias sesión; puedes desactivarlo con **Start at login** (arrancar al iniciar sesión) en **Settings** (ajustes).
- **Cuándo se conecta a internet.** Gallery comprueba más o menos una vez al día si hay una versión nueva; la app de escritorio la descarga en segundo plano y la instala cuando eliges **Restart and update** (reiniciar y actualizar). En Mac, una actualización ya descargada se instala también la próxima vez que abres Gallery. Las imágenes de la web que haya en un archivo Markdown se cargan por defecto; se puede desactivar en **Folder settings…** (ajustes de la carpeta). Los marcadores web y el contenido incrustado también se conectan, igual que algunas tarjetas, como la del clima, que preguntan antes.
- **«Con tu agente» significa una persona y un agente.** Gallery no tiene sincronización en la nube ni edición multiusuario. Deja que un solo agente escriba un documento a la vez.
- **Abre solo documentos de confianza.** En un documento de Gallery, los gráficos que dibuja tu agente se ejecutan en un entorno aislado (sandbox) y los demás scripts no se ejecutan. Cualquier otra página web sí ejecuta sus propios scripts, en un entorno aislado que Gallery intenta mantener sin conexión, salvo que la permitas en **Folder settings…** (ajustes de la carpeta). Eso no es una garantía, así que abre solo lo que hayan escrito tú o tu propio agente.
- **Idiomas.** La interfaz está en inglés y en chino simplificado; todavía no está en español. Algunos mensajes del comando `gallery` aparecen en chino.
- **Probado hasta ahora.** Windows 11 con Chrome, Edge y la app de escritorio, cuyo instalador también se instala, se actualiza y se desinstala de forma automática en cada versión. En macOS, cada versión se instala y se comprueba de forma automática, y a mano solo se ha probado la edición básica, en versiones anteriores. Linux, Firefox y los dispositivos táctiles no se han probado, y los métodos de entrada chinos se han probado solo mediante simulación.
- **Las imágenes de esta página.** Las pantallas del producto son reales y muestran datos de ejemplo. La animación está montada con capturas de pantalla: los títulos, el puntero, el cursor de texto y el cuadro de la petición se añadieron después (la petición se hace en tu propio agente, no en Gallery), y la barra inferior aparece un poco más arriba de donde está en realidad.

### Más

- [Manual de usuario](../manual.md) (en inglés; `gallery help` muestra todos los comandos) · [Documentación para mantenedores](../internals.md) (en inglés) · [Informar de un problema](https://github.com/Heycys/gallery/issues) · [Contribuir](../../.github/CONTRIBUTING.md) (en inglés)
- **Para agentes.** Si eres un agente y estás leyendo esto, instala Gallery con los comandos de [Inicio rápido](#inicio-rápido), luego lee [`SKILL.md`](../../skills/gallery/SKILL.md) y síguelo.
- **Licencia.** [MIT](../../LICENSE). Las obras de otros autores que contiene el repositorio figuran con sus licencias en [THIRD-PARTY-NOTICES.md](../../THIRD-PARTY-NOTICES.md) (en inglés).
