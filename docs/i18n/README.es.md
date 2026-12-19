<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/wordmark-dark.png">
    <img src="../../.github/readme/wordmark-light.png" alt="Gallery" width="190">
  </picture>
</p>

<h3 align="center">Escribe documentos HTML con tu agente</h3>

<p align="center">
  Un editor local en el que puedes editar directamente, como en Notion, los documentos HTML que escribe tu agente de programación.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@heycys/gallery"><img alt="npm" src="https://img.shields.io/npm/v/@heycys/gallery?label=npm&color=2383e2"></a>
  <a href="../../LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-2383e2"></a>
</p>

<p align="center">
  <a href="../../README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a> · <b>Español</b>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/hero-dark.webp">
    <img src="../../.github/readme/hero-light.webp" width="100%" alt="Una animación en bucle, en tres actos. Primero: se escribe una petición en un cuadro de texto y un agente redacta un informe de avance; el encabezado, las tarjetas de métricas, una tabla y un gráfico aparecen en su sitio mientras la página se desplaza hacia abajo, y se hace clic en Accept en la barra inferior. Segundo: en la misma página, alguien presiona Enter, escribe una frase, pone unas palabras en negrita, escribe una barra diagonal para insertar un bloque de código y pega en él una configuración. Tercero: en la página de inicio se añade una tarjeta Recently edited y luego se arrastra para que intercambie su lugar con My to-dos.">
  </picture>
</p>

<!-- La demo en línea (cuando esté desplegada): <p align="center"><sub><a href="https://heycys.github.io/gallery/">Abrir en línea un documento exportado</a></sub></p> -->

## Por qué Gallery

Cuando le pides a un agente que escriba un documento, suele aparecer el mismo problema. Si le pides que **escriba Markdown**, no hay sitio para un gráfico interactivo. Si le pides que **escriba HTML**, cambiar cualquier cosa por tu cuenta resulta tedioso. Si usas un **documento en línea**, un agente local no puede leerlo ni escribirlo con las herramientas de archivos que conoce.

Lo que hace Gallery al respecto:

- Pone un editor al estilo de Notion encima del archivo HTML que escribe el agente.
- El agente escribe directamente el archivo `.html` del documento, y tú editas el mismo documento como lo harías en Notion. Ninguno estorba al otro.
- Gallery combina los dos lados por su cuenta, marca qué cambió el agente y, donde los dos chocan, espera a que decidas tú.
- Cuando el documento está terminado, lo exportas como un archivo HTML independiente (u otro formato) que cualquiera puede abrir.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/flow-dark.png">
    <img src="../../.github/readme/flow-light.png" width="100%" alt="Tres ventanas en una sola imagen. En una terminal, el agente recibe una petición de una línea, crea el archivo del documento con gallery new y lo exporta con gallery export. En el centro, el mismo documento abierto en Gallery, en «My documents» (Mis documentos) de la barra lateral. Delante, el archivo exportado, abierto en un navegador corriente desde una dirección file://.">
  </picture>
</p>

## Inicio rápido

```bash
npm i -g @heycys/gallery
gallery skill install
```

El segundo comando instala la skill complementaria en Claude Code (`~/.claude/skills/gallery`) y en Codex (`~/.codex/skills/gallery`), en el que tengas instalado o en los dos. Después, basta con decirle a tu agente:

> Usa Gallery para convertir el material y los datos de `./research` en un informe, con un resumen de las conclusiones, una tabla comparativa y un gráfico de tendencia.

**Qué pasa después:**

1. El agente lee tus preferencias de escritura permanentes (`~/.gallery/preferences/`), ejecuta `gallery new` para crear el documento y te envía su dirección local.
2. Con la página abierta en el navegador, todo lo que el agente guarda aparece en ella al instante. Tú puedes escribir, reorganizar o seleccionar un texto y dejar una nota en cualquier momento.
3. Cuando el documento está terminado, el agente lo revisa con `gallery check`, mira las capturas que toma de los gráficos y maquetaciones nuevos o modificados y te entrega el documento. Escribe el archivo único con `gallery export` cuando se lo pides.

**Otras formas de empezar:**

- **Descarga la skill y deja que tu agente la instale.** Descarga `gallery-skill-<version>.zip` desde [Releases](https://github.com/heycys/gallery/releases), envíaselo a tu agente y pídele que lo instale.
- **Usa la app de escritorio.** En [Releases](https://github.com/heycys/gallery/releases) hay una versión preliminar sin firmar para Windows x64 e instaladores firmados y notarizados por Apple para Mac con Apple silicon e Intel. La app de escritorio incluye Node.js.
- **Echa primero un vistazo al entorno de trabajo.** Ejecuta `gallery open`, o trae un documento que ya tengas con `gallery import ./notes.md` (Markdown, Word, PDF, HTML, CSV, EPUB y archivos ZIP exportados de Notion).
- **Lo siguiente que puedes pedirle:** *«Revísalo según mis notas, actualiza los datos del gráfico y conserva las conclusiones que edité.»* · *«Hazme una página de inicio con mis tareas, los documentos recientes y una cuenta regresiva para el lanzamiento.»*

**Requisitos:** Node.js `22.13` o posterior. Se puede editar en **Chrome** o **Microsoft Edge** de escritorio y en **Safari para macOS**. Las imágenes que toma `gallery check` y la exportación a PDF requieren Chrome o Edge. La app de escritorio no necesita Node.js.

## Cómo funciona

Un documento es un único archivo `.html` y puede estar en cualquiera de tus carpetas. Las columnas de la barra lateral son carpetas: **My documents** (mis documentos, `~/Documents/Gallery`) está desde el principio, y **Add folder…** (añadir carpeta), o `gallery folder add`, pone a su lado otra tuya, como un proyecto, una carpeta de notas o una bóveda de Obsidian.

```text
~/Documents/Gallery/                # My documents, la carpeta por defecto (cualquiera de tus carpetas funciona igual)
├── release-review.html             # un documento: la única fuente (la comparten el agente, el editor y Git)
├── assets/                         # sus imágenes y archivos adjuntos, a su lado
└── meeting-notes.md                # los archivos Markdown, CSV y JSONL se ven y se editan donde están
```

Lo que Gallery registra por su cuenta queda fuera de tus carpetas: tus notas sobre un documento (nunca van al documento ni a la exportación), su historial de versiones y, por defecto, los archivos que exportas están en la carpeta de datos de Gallery; tus bloques personalizados, páginas de lienzo (la página de inicio es una), extensiones y preferencias de escritura están en `~/.gallery/`.

Un documento es HTML estándar, en texto plano, guardado en tu disco (su `<head>` dice `gallery:format` y lleva el identificador propio del documento), así que tu agente, Git y cualquier editor pueden leerlo y escribirlo. Si cambias una frase en la página, Gallery reescribe solo las líneas que la contienen y deja todos los demás bytes como estaban, de modo que `git diff` se puede revisar línea por línea.

¿Vienes de Gallery 0.4, donde un documento era una carpeta con `doc.html` y `doc.json`? Un espacio de trabajo antiguo aparece en la barra lateral como una tarjeta con **Start migration** (iniciar migración), o ejecuta `gallery migrate <ruta>`; el [manual de usuario](../manual.zh-CN.md) (por ahora, en chino) da los detalles.

## Funciones

### Escribir los dos a la vez, sin interrupciones

Cuando el agente escribe en el archivo, lo que escribió aparece en su sitio en la página. Tu cursor, tu selección y tu historial de deshacer se quedan como estaban. Gallery combina los dos lados bloque por bloque.

Lo que el agente añadió se marca en verde, y lo que eliminó se muestra en rojo, tachado. Una barra en la parte inferior te permite **Accept** (aceptar) o **Revert** (revertir) sus cambios. Cualquier versión de **Version history** (historial de versiones) se puede restaurar.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/review-dark.png">
  <img src="../../.github/readme/review-light.png" width="100%" alt="Un documento con los cambios del agente marcados: las palabras añadidas en verde y las eliminadas, tachadas en rojo. La barra inferior dice «Agent made changes +14 −13», con Revert y Accept. Al lado, una tarjeta de conflicto muestra tu versión y la del archivo, con Keep mine y Use the file's debajo.">
</picture>

Si tú y el agente cambian el mismo punto, una tarjeta te deja elegir. **No se pierde ningún texto.** Si el agente reescribe todo el archivo a partir de una copia antigua y deshace algo que acabas de guardar, también aparece una tarjeta. Gallery hace todo lo posible para no perder ni una palabra por accidente.

### Dejar notas y devolvérselas al agente

Selecciona un texto o un bloque y escribe qué quieres cambiar. El agente lee las notas por su cuenta con `gallery notes`. Las notas se guardan en la carpeta de datos de Gallery, así que nunca acaban dentro del documento ni del archivo exportado.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/notes-dark.png">
  <img src="../../.github/readme/notes-light.png" width="100%" alt="Una frase seleccionada en un documento, marcada en amarillo, con una nota que se está escribiendo al lado: «Update table 1 and figure 2 once the numbers land» (cuando lleguen las cifras, actualizar la tabla 1 y la figura 2). En la terminal de la esquina inferior derecha, gallery notes muestra la misma nota: su texto y las palabras que cita.">
</picture>

### La expresividad de HTML, editada como en Notion

- **Un editor de bloques que puedes usar desde el primer momento:** asas para arrastrar, el menú `/` (con un método de entrada chino también se abre con `、`; escribe letras para filtrar), atajos de Markdown, selección de un bloque a otro y pegado directo desde Notion y Feishu.
- **Mucho más denso que Markdown:** vienen integradas tablas con celdas combinadas y ordenación, fórmulas con KaTeX, resaltado de código con Shiki, listas desplegables, pestañas, cuadros destacados, tarjetas de detalle, diagramas de flujo por pasos, marcadores web y contenido incrustado.
- **Gráficos libres y bloques personalizados:** el agente puede dibujar con D3 un gráfico interactivo pensado para los datos concretos, o escribir un bloque completo a medida, con estilos propios, para una maquetación especial. En la página puedes seguir moviéndolo como un solo bloque y editar el texto que contiene.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/editing-dark.png">
  <img src="../../.github/readme/editing-light.png" width="100%" alt="El menú de bloques que se abre al escribir una barra diagonal en un documento: To-do list, Table, Block equation y Code, y debajo Text, Small text y los encabezados. En el texto de la derecha, «the same main model» está seleccionado y en negrita, con la barra de formato debajo y la negrita activada.">
</picture>

### Personalizar tu página de inicio

La página de inicio es un lienzo de tarjetas que puedes arrastrar y cambiar de tamaño: notas, tareas, una cuenta regresiva, un seguimiento de hábitos, documentos editados recientemente, un mapa de calor de ediciones, el clima. Pídele a tu agente una tarjeta que no exista y la crea con `gallery block`, o una página entera con `gallery page`. Por ejemplo:

> Diseña para mi página de inicio una tarjeta de progreso en la que pueda cambiar el objetivo de esta semana y cuántos llevo hechos.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/home-dark.png">
  <img src="../../.github/readme/home-light.png" width="100%" alt="Cuatro tarjetas en el lienzo de la página de inicio: una cuenta regresiva (12 días para el lanzamiento, con el calendario del mes), una nota, My to-dos y Recently edited. La cuenta regresiva está sujeta por su asa, y el lienzo muestra los puntos a los que se ajustan las tarjetas.">
</picture>

## Comandos habituales

Todo lo que un agente necesita del entorno de trabajo (crear, leer, marcar como favorito, historial de versiones, notas, exportar, etc.) tiene su comando `gallery` equivalente, así que nunca tiene que recorrer la interfaz a clics mediante automatización del navegador. Un documento es un archivo, así que moverlo, renombrarlo o borrarlo es trabajo de las propias herramientas de archivos del agente:

| Comando | Qué hace |
| --- | --- |
| `gallery open [<file>]` | Inicia el servidor local (solo escucha en `127.0.0.1`) y abre el entorno de trabajo, o un documento, en tu navegador predeterminado |
| `gallery new <file.html> "<title>"` | Crea un documento en esa ruta, inicia el servidor local y muestra la dirección del documento |
| `gallery import <file> [--to <folder>]` | Convierte Markdown, HTML, Word, PDF, CSV, EPUB o un ZIP (incluidas las exportaciones de Notion) en documentos |
| `gallery list [<words>...]` | Lista las carpetas de la barra lateral y sus archivos, o solo los que coinciden con las palabras (también con `--json`) |
| `gallery folder add <path>` | Pone una carpeta tuya en la barra lateral (también `list` y `remove`) |
| `gallery notes <file>` | Muestra las notas de un documento, las marca como hechas o las elimina |
| `gallery history <file>` / `revert` | Muestra versiones anteriores y restaura una, o deshace los cambios del agente que aún no has aceptado |
| `gallery check <file>...` | Comprobación de solo lectura de la estructura de un documento, sus recursos y los scripts en línea, con imágenes de sus gráficos y maquetaciones nuevos o modificados para que las mires |
| `gallery export <file.html>...` | Ejecuta la comprobación y escribe el archivo único sin conexión (por defecto en `exports/` de la carpeta de datos de Gallery, o donde indique `--out`; también `--format pdf\|markdown\|docx`) |
| `gallery migrate <path>` | Presenta un plan y, con `--run`, convierte un espacio de trabajo de la 0.4 y sus documentos en archivos `.html` únicos |
| `gallery block` / `gallery page` | Crea, instala, comprueba y prueba bloques personalizados, paquetes de bloques y páginas de lienzo personalizadas |
| `gallery doctor` | Comprueba la versión de Node, la skill instalada, si se puede escribir en la carpeta de datos de Gallery y el navegador local |

Para ver todas las opciones, ejecuta `gallery help` o consulta el [manual de usuario](../manual.zh-CN.md) (por ahora, en chino).

<details>
<summary><b>Y además</b></summary>
<br>

- **Writing preferences** (preferencias de escritura). Tus reglas permanentes para el agente (qué escribir, en qué orden, cómo poner los títulos) se guardan en `~/.gallery/preferences/`. El agente las lee antes de escribir.
- **Un punto cuando algo cambia.** Cuando tu agente actualiza una página que no estás mirando, aparece un punto azul junto a ella en la barra lateral.
- **Entorno de trabajo.** Las carpetas de tu disco tal como están (cualquiera que añadas, y sus archivos Markdown, CSV y JSONL también se ven y se editan), colecciones que reúnen documentos de carpetas distintas, favoritos, búsqueda de texto completo, vista de presentación. Temas claro y oscuro; la interfaz está en inglés y chino.
- **Extensiones.** Añade paneles y ajustes al entorno de trabajo, con un backend propio.

</details>

## Conviene saber

- **Se ejecuta solo en tu equipo.** El servidor escucha en 127.0.0.1, así que solo este equipo puede acceder a él. No hay cuenta ni nube; lo único que llama a un modelo de lenguaje es tu propio agente. Los marcadores web, los contenidos incrustados y las tarjetas en línea, como la del clima, se conectan a internet, y las tarjetas preguntan antes. Además, una vez al día y en segundo plano, `gallery` pregunta al registro de npm (el que usa tu npm) si hay una versión nueva; `GALLERY_NO_UPDATE_CHECK=1` lo desactiva. Si lo instalas con `npm i -g` en Windows o macOS, Gallery arranca su servidor cuando inicias sesión; puedes desactivarlo con **Start at login** (arrancar al iniciar sesión) en **Settings** (ajustes), o con `gallery startup disable`.
- **«Juntos» significa tú y tu agente.** Gallery no tiene sincronización en la nube ni edición multiusuario. Deja que un solo agente escriba un documento a la vez.
- **Los scripts propios de un documento no se ejecutan dentro de Gallery.** Los gráficos que dibuja un agente se dibujan en un entorno aislado (sandbox), cualquier otro script muestra una nota, y **Isolated preview** (vista previa aislada) ejecuta un documento entero en ese entorno, solo de lectura. Aun así, abre solo documentos escritos por ti o por tu propio agente.
- **Probado hasta ahora:** Windows 11 con Chrome y Edge, y macOS con Chrome y Safari (edición básica y guardado). Linux, Firefox y los dispositivos táctiles no se han probado, y la escritura con un método de entrada (IME) se ha probado solo mediante simulación.
- **Las imágenes de esta página** muestran páginas reales del producto: cada imagen en reposo es un estado en el que el producto estuvo de verdad, y el movimiento entre esos estados se reproduce fotograma a fotograma. La composición se hizo después: dónde se colocan las ventanas, las partes ampliadas superpuestas, el cuadro de la petición al comienzo de la primera imagen, las ventanas de terminal (sus comandos y su salida son reales), la barra de direcciones del navegador y el puntero. Los documentos y la página de inicio que aparecen en ellas contienen datos de ejemplo.

## Cómo se prueba

Combinar en un solo archivo lo que escriben dos autores es la parte que tiene que salir bien, por eso es la que más pruebas recibe:

- más de 700 escenarios que controlan un Chrome real, incluida la escritura simulada con un método de entrada;
- ejecuciones aleatorias en las que una persona y un agente se turnan para editar el mismo documento: el archivo y la página deben coincidir, y cada carácter acaba en el archivo o aparece en una lista para que lo copies;
- antes de cada versión, una prueba de instalación del paquete de lanzamiento en la que se ejecuta cada comando una vez.

## Para agentes

Si eres un agente y estás leyendo esto: instala Gallery con los dos comandos de [Inicio rápido](#inicio-rápido), luego lee [`SKILL.md`](../../skills/gallery/SKILL.md) y síguelo.

## Más

- [Manual de usuario](../manual.zh-CN.md) (por ahora, en chino) · [`SKILL.md`](../../skills/gallery/SKILL.md) · [Documentación para mantenedores](../internals.md) (en inglés) · [Releases](https://github.com/heycys/gallery/releases)
- **Contribuir.** La ayuda más útil ahora mismo es probar Gallery en macOS o Linux, o en Safari y Firefox, y [contarnos lo que veas](https://github.com/heycys/gallery/issues). Si se trata de un error, incluye tu sistema operativo, tu navegador y las versiones de Node y de Gallery. Para trabajar en el código, empieza por [CONTRIBUTING.md](../../.github/CONTRIBUTING.md) (en inglés).
- **Licencia.** [MIT](../../LICENSE). Lo que el repositorio contiene de otros autores (las imágenes y los datos de los emojis, los conjuntos de iconos) figura con sus licencias en [THIRD-PARTY-NOTICES.md](../../THIRD-PARTY-NOTICES.md) (en inglés).
