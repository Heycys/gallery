<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/wordmark-dark.png">
    <img src="../../.github/readme/wordmark-light.png" alt="Gallery" width="150">
  </picture>
</p>

### Escribe documentos con tu agente

Gallery es un editor de documentos que se ejecuta en tu equipo. Mientras tu agente escribe un documento, tú puedes editarlo directamente, como lo harías en Notion.

También puedes editar los archivos HTML, Markdown, CSV y Excel que ya tienes.

**[Pruébalo en el navegador](https://gallerydocs.com/)** (página en inglés). No hay que instalar nada, y ahí encontrarás algunos documentos de ejemplo.

[English](../../README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · **Español**

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/hero-dark.webp">
  <img src="../../.github/readme/hero-light.webp" width="100%" alt="Una animación en bucle con una sola ventana de Gallery, que tiene la carpeta de un proyecto en la barra lateral. Primero, «Write documents with your agent» (escribe documentos con tu agente): se envía una petición y, mientras una persona escribe en el informe de avance, los cambios del agente van apareciendo alrededor, lo añadido en verde y lo eliminado en rojo, con una barra que dice «Agent made changes +14 −13»; la persona hace clic en Accept. Después, «Open your local folders» (abre tus carpetas locales): un archivo CSV se abre como tabla, se cambia una de sus etiquetas y luego se abre un libro de Excel.">
</picture>
</p>

### Por qué Gallery

Cuando le pedimos a un agente que escriba un documento, siempre nos topamos con el mismo problema. En **Markdown** no cabe un gráfico interactivo. En **HTML** sí, pero corregirlo a mano es un fastidio. Un **documento en línea** es fácil de editar, pero un agente local no puede leerlo ni escribirlo con las herramientas de archivos que conoce.

Por eso, Gallery hace lo siguiente:

- Pone un editor al estilo de Notion sobre los archivos HTML y Markdown que escribe tu agente.
- Tu agente escribe directamente en el archivo, y tú puedes editar en la página al mismo tiempo, sin esperar a que termine.
- Combina los cambios de ambos, marca lo que cambió el agente y te pregunta cuando los dos han cambiado la misma parte.
- Cuando termines, puedes exportar un único archivo HTML que cualquiera podrá abrir.

### Inicio rápido

**App de escritorio.** Descarga desde [Releases](https://github.com/Heycys/gallery/releases/latest) el instalador para Windows o macOS, ejecútalo y listo. La versión para Windows todavía no está firmada, así que Windows te avisará al instalarla.

**Línea de comandos.** Necesitas Node.js 22.13 o posterior.

```bash
npm i -g @heycys/gallery
gallery skill install
```

El segundo comando instala la skill complementaria en Claude Code y en Codex, para que sepan usar Gallery. Si usas la app de escritorio u otro agente, abre **Install Skill** (instalar la skill) en **Settings** (ajustes) y envíale a tu agente el prompt que encontrarás ahí.

Después, abre una sesión nueva con tu agente y pídeselo sin más:

> Usa Gallery para convertir el material y los datos de `./research` en un informe, con un resumen de las conclusiones, una tabla comparativa y un gráfico de tendencia.

**Qué pasa después:**

1. Tu agente crea un documento y te envía su dirección.
2. Abres la página. Cada vez que el agente guarda, el contenido nuevo aparece ahí, y tú puedes escribir, mover cosas o dejar notas cuando quieras.
3. Cuando termina de escribir, el agente revisa su propio trabajo y te entrega el documento.

Si antes quieres echar un vistazo por tu cuenta, ejecuta `gallery open`.

### Las carpetas que ya tienes

Añade a la barra lateral una carpeta que ya tengas, como un proyecto, tus notas o una bóveda de Obsidian. Los archivos se quedan donde están, y no se copia ni se convierte nada.

Puedes editar Markdown directamente y cambiar los textos de las páginas web; los archivos CSV y de Excel se abren como tablas, y los PDF y las imágenes se pueden ver.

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

Cuando tu agente escribe en el archivo, su texto aparece en la página, justo donde va. Tu cursor, tu selección y tu historial de deshacer se quedan como estaban, y Gallery combina los cambios de ambos bloque por bloque.

Lo que el agente añadió se marca en verde, y lo que eliminó se muestra en rojo, tachado. En la barra inferior puedes aceptar sus cambios con **Accept** o revertirlos con **Revert**.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/review-dark.png">
  <img src="../../.github/readme/review-light.png" width="100%" alt="La última sección del informe de avance, con los cambios de un agente marcados en verde y rojo. Una frase está enmarcada en rojo. Su tarjeta de conflicto dice que tú y el agente cambiaron el mismo sitio, muestra tu versión y la del archivo, y ofrece Keep mine (conservar la mía) y Use the file's (usar la del archivo). A su derecha está la barra «Agent made changes +14 −13», con Revert y Accept.">
</picture>
</p>

Si los dos cambian la misma parte, una tarjeta muestra ambas versiones y te deja elegir.

### Notas para tu agente

Selecciona un texto o un bloque y escribe qué quieres cambiar. Luego dile a tu agente: *«Revísalo según mis notas, actualiza los datos del gráfico y conserva las conclusiones que edité»*.

El agente lee las notas por su cuenta y marca como hechas las que ya resolvió. Las notas nunca acaban en el documento ni en un archivo exportado.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/notes-dark.png">
  <img src="../../.github/readme/notes-light.png" width="100%" alt="La segunda sección del informe de avance, con una tabla que compara tres versiones. En el texto, «v1.2+ joined the canary this week, so its numbers come next week» (la v1.2+ entró esta semana en la prueba canary, así que sus cifras llegan la próxima) está marcado en amarillo, y al lado se está escribiendo una nota: «Update table 1 and figure 2 once the numbers land.» (cuando lleguen las cifras, actualizar la tabla 1 y la figura 2).">
</picture>
</p>

### Todo lo que permite HTML, tan fácil de editar como en Notion

- **Un editor de bloques.** Arrastra un bloque por su tirador, escribe `/` para insertar algo, usa los atajos de Markdown o pega directamente desde Notion.
- **Más de lo que cabe en Markdown.** En un mismo documento puedes poner diagramas de flujo, columnas, pestañas y bases de datos.
- **Gráficos y diseños a medida.** Tu agente puede dibujar un gráfico interactivo hecho solo para tus datos, o crear un diseño tal como se lo describas, y podrás seguir moviéndolo como cualquier otro bloque.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/blocks-dark.png">
  <img src="../../.github/readme/blocks-light.png" width="100%" alt="La primera sección del informe de avance: cuatro tarjetas de métricas, un párrafo y una línea nueva en la que se acaba de escribir una barra diagonal. El menú de bloques está abierto sobre un diagrama de flujo de tres pasos.">
</picture>
</p>

### Archivos locales e historial de versiones

Cuando cambias una frase en la página, Gallery reescribe solo las líneas que la contienen, y puedes revisarlo línea por línea con `git diff`:

```diff
 ## Cómo volver atrás
 
-Si la tasa de aprobación sigue por debajo del 70 % durante dos días, desactivar los PR automáticos.
+Si la tasa de aprobación sigue por debajo del 70 % durante tres días, desactivar los PR automáticos.
```

Los archivos con historial de versiones también se pueden restaurar directamente en Gallery.

### Y además

- **Tu propia página de inicio.** Coloca tarjetas con tus tareas, los documentos recientes o una cuenta regresiva. Si la tarjeta que quieres no existe, pídele a tu agente que la haga.
- **Enlaces y búsqueda.** Escribe `[[` para enlazar otra página. La búsqueda recorre todas las carpetas que hayas añadido.
- **Bases de datos.** Los mismos registros se pueden ver como tabla, tablero, calendario o gráfico.
- **Importar y exportar.** Convierte en documentos los archivos de Word, PDF y EPUB y los ZIP exportados de Notion, y exporta tus documentos a PDF, Word o Markdown.

### Conviene saber

- **Solo se ejecuta en tu equipo.** No hay cuenta ni nube, y lo único que llama a un modelo de lenguaje es tu propio agente. Gallery arranca en segundo plano cuando inicias sesión en el equipo, algo que puedes desactivar en **Settings** (ajustes), y se conecta a internet para comprobar si hay versiones nuevas.
- **«Con tu agente» significa una persona y un agente.** No hay edición multiusuario, y es mejor que en cada documento escriba un solo agente a la vez.
- **Abre solo documentos de confianza.** Los scripts de las páginas web se ejecutan en un entorno aislado (sandbox), pero eso no garantiza un aislamiento total.
- **Idiomas.** La interfaz está en inglés y en chino simplificado; todavía no está en español.
- **Probado hasta ahora.** Sobre todo en Windows 11; en macOS se ha probado la edición básica. Linux y Firefox no se han probado.
- **Las imágenes de esta página** muestran datos de ejemplo. El cuadro de la petición que sale en la animación se añadió después; normalmente se lo pides directamente a tu propio agente.

### Más

- [Manual de usuario](../manual.md) (en inglés) · [Informar de un problema](https://github.com/Heycys/gallery/issues) · [Contribuir](../../.github/CONTRIBUTING.md) (en inglés) · [Documentación para mantenedores](../internals.md) (en inglés)
- **Para agentes.** Si eres un agente y estás leyendo esto, instala Gallery con los dos comandos de [Inicio rápido](#inicio-rápido), luego lee [`SKILL.md`](../../skills/gallery/SKILL.md) y síguelo.
- **Licencia.** [MIT](../../LICENSE). Las obras de otros autores que contiene el repositorio figuran con sus licencias en [THIRD-PARTY-NOTICES.md](../../THIRD-PARTY-NOTICES.md) (en inglés).
