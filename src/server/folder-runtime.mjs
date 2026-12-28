import { afterLargePage, deferPageCollection } from "../shared/released-heap.mjs";
import { releaseTrashEntry } from "./trash-policy.mjs";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, unwatchFile, watchFile } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { htmlFormat, markdownFormat } from "../editor/formats.mjs";
import { createMediaStore, givenName, keptName } from "../editor/media-store.mjs";
import { fetchWeb, readWhole } from "../editor/net-fetch.mjs";
import { hashOf } from "../editor/source/html.mjs";
import { textOf as wordsOf } from "../editor/source/text.mjs";
import { normalForm } from "../formats/markdown/inline.mjs";
import { FORMATS, bareName, formatById, formatOf, formats, loadFormat } from "../formats/registry.mjs";
import { officeOf, previewOf } from "../shared/format-rows.mjs";
import { titleOf as webTitleOf } from "../formats/web-html/index.mjs";
import { ASSETS, assetTags, publicFileOf, publicPathOf, withNeededKitTags } from "../render/assets.mjs";
import { HINT_BYTES, declaredFormat, headOf, headSplices, lookValue, parseLook, verdict, withSplices } from "../formats/gallery-html/index.mjs";
import { nativeIdOf, newNativeId } from "../core/ids.mjs";
import { identityParts, nativeIdIn } from "../core/documents/identity.mjs";
import { createHtmlDetection, headHint } from "./html-detect.mjs";
import { galleryStarter } from "./gallery-starter.mjs";
import { currentCatalog, settingsLine } from "../shared/component-catalog.mjs";
import { SIZE_WORDS, effectiveLook, knownLook, lookChoice, lookWord, ownLookOf } from "../shared/document-look.mjs";
import { defaultTextFont, textKindOf, textStepOf } from "../shared/text-size.mjs";
import { withLook, withRootAttributes } from "../render/page-root.mjs";
import { ownWideSplices } from "../shared/own-wide.mjs";
import { NEW_FOLDER, UNTITLED_FILE, fileLanguage, fileWords, htmlLang } from "../shared/file-language.mjs";
import { galleryVersion } from "../shared/preview-server.mjs";
import { iconKind, iconValueOf } from "../shared/emoji/icon-value.mjs";
import { listExtensions } from "../shared/extensions.mjs";
import { DEFAULT_SETTINGS, FOLDER_READ_LIMIT, GALLERY_EDIT_LIMIT, GALLERY_READ_LIMIT, SETTINGS_FILE, dialectOf, folderEntry, folderKey, folderSettings, folderSettingsIn, folderStateDirectory, foldersAround, rootReplaced, trustOf } from "../shared/folders.mjs";
import { dataDirectory } from "../shared/gallery-paths.mjs";
import { bareFolderId } from "../shared/project-id.mjs";
import { isFileId } from "../core/ids.mjs";
import { SHADOW_IDS_FILE, createDocumentStates } from "./document-states.mjs";
import { contentEvidence, evidenceAt, sharedFileRegistry, statEvidence } from "./file-registry.mjs";
import { UNSAID, goneSync, lookAt, saysGone } from "../shared/there.mjs";
import { createUnsaid } from "./folder-unsaid.mjs";
import { BATCH_FOLDERS, readBatch } from "./folder-news.mjs";
import { NEAR_MOST, changedSince, createPace, differs, lookOver, withinAny } from "./folder-look.mjs";
import { sendJson, serve } from "../shared/http.mjs";
import { refusal, said, saying } from "../shared/i18n/index.mjs";
import { historyNotes, listVersionsIn, readVersionIn } from "../editor/history.mjs";
import { UPLOAD_LIMITS, iconImageFile } from "../shared/media.mjs";
import { projectBase, workspaceAddress } from "../shared/workspace-address.mjs";
import { pageLink, pagesOfLink, projectLink, shortFolderLink } from "../shared/page-links.mjs";
import { isSlugName } from "../shared/places.mjs";
import { makePlace } from "../core/documents/place.mjs";
import { readReference, referenceHref, referencePath } from "../core/documents/references.mjs";
import { PURPOSE, placeRefs, refOf, resolveResource, resourcesIn, servingHeaders } from "../core/resources.mjs";
import { createAssetNews, newsName } from "./asset-news.mjs";
import { servedStamps } from "../render/media-ref.mjs";
import { diskFiles, lookingAt, unchangedFiles } from "../shared/disk-files.mjs";
import { referenceOf } from "../shared/resource-rules.mjs";
import { jsonLook, textLook, workspaceLook, writeGlobalJsonLook, writeGlobalLook, writeGlobalTextLook } from "../shared/workspace-look.mjs";
import { jsonLevelOf } from "../shared/json-level.mjs";
import { addressFrom, attachmentPlace, linkFrom, obsidianApp, readObsidianApp, stemOfTitle } from "./folder-attachments.mjs";
import { createFolderIndex } from "./folder-index.mjs";
import { createMentionIndex } from "./mention-index.mjs";
import { createLinkMenu } from "./folder-link-menu.mjs";
import { createPeek } from "./folder-peek.mjs";
import { createBacklinks, placeholderStat } from "./folder-backlinks.mjs";
import { createFolderMeta } from "./folder-meta.mjs";
import { createFolderTables } from "./folder-table.mjs";
import { EMBED_FILE_MOST, createEmbeds, noteView } from "./folder-embeds.mjs";
import { blockAnchor, blockFor, headingFor, linkTarget, linktextOf, missingLinks, nearPaths, pictureName, unresolvedSheet, vaultInner, vaultLinkTarget, viewLinks, wikiFile, wikiTarget } from "./folder-links.mjs";
import { eachAtOnce } from "./texts-read.mjs";
import { wikiParts } from "../shared/wikilinks.mjs";
import { LEGACY_PAIRS, MOST_FOLDERS, attachmentsApart, coverageOf, createNameFinder, detectDialect, exclusionOf, gapsListed, inAttachments, inVersionStore, isPreview, listedPath, readLevel, readDirents, rulesOf, scanFolder, skippedFile } from "./folder-scan.mjs";
import { settingsChange, settingsText } from "../shared/folder-settings.mjs";
import { createDiscovery } from "./folder-discover.mjs";
import { sniffText, watchExplicit } from "./folder-explicit.mjs";
import { legacySourceIn } from "./legacy-source.mjs";
import { ORDER_MOST, ORDER_STORED_MOST, createFolderOrder, moveSteps } from "./folder-order.mjs";
import { createLevelNames, readEmpty } from "./folder-level-names.mjs";
import { lightFilesOf, lightId } from "./folder-light.mjs";
import { createLevelPages, levelAsked } from "./folder-level-pages.mjs";
import { openFolderStore } from "./folder-store.mjs";
import { createChangeNotes } from "./change-notes.mjs";
import { createExtras } from "./folder-extras.mjs";
import { SLICE as TREE_SLICE, createTreeFeed } from "./folder-tree-feed.mjs";
import { createFolderFacts } from "./folder-facts.mjs";
import { ListingMap, createTreeIndex } from "./folder-tree-index.mjs";
import { iconAddress, mediaAddress, servedView } from "./folder-view.mjs";
import { KEEP_MOST, RECHECK_EVERY, RECHECK_STAT_MOST, watchFolder } from "./folder-watch.mjs";
import { serveMedia, serveStamped } from "./media-route.mjs";
import { byName as entryOrder, createFolderEntries, dimOf as entryDim, entryFacts, entryFileAnswer } from "./folder-entries.mjs";
import { createFolderNames, createNameTable, secretName } from "./folder-names.mjs";
import { LEFTOVERS_STATE, LEFTOVER_STATES, leftoversText, readLeftovers } from "./folder-leftovers.mjs";
import { leftoversIn } from "../migrations/leftovers.mjs";
import { showOwnFiles } from "../render/report-html.mjs";
import { embedFiles } from "../render/files.mjs";
import { embedFrames } from "../render/embeds.mjs";
import { createAnnouncer } from "./announce.mjs";
import { createDocumentLibrary } from "./document-library.mjs";
import { serveIcon } from "./icon-route.mjs";
import { chipKey, drawPageChips, linkTargets, pageChipLinks } from "../render/page-chips.mjs";
import { createIndex } from "../workbench/index.mjs";
import { sharedActivity } from "../workbench/activity.mjs";
import { fileVersion as textVersion } from "../shared/todos.mjs";
import { countWords } from "../shared/words.mjs";
import { folderSnapshot, ownName } from "./folder-snapshot.mjs";
import { createContentSource, pageScriptFirst } from "./content-source.mjs";
import { EDIT_MOST, ELEMENT_KINDS } from "../formats/web-html/projection.mjs";
import { placesInWorker, projectInWorker, targetInWorker } from "../formats/web-html/parse-pool.mjs";
import { addressProblem, depthOf, dropShaped } from "../formats/web-html/put.mjs";
import { VERSION_PARTS } from "../core/documents/service.mjs";
import { GALLERY_ORIGIN } from "./origins.mjs";
import { SOURCE_POLICY, createWebHistory, hostPage, hostPolicy, sourcePage } from "./folder-web.mjs";
import { createWebNotes } from "./web-notes.mjs";
import { createFolderNotes, galleryNotesKind, markdownNotesKind, webNotesKind } from "./folder-notes.mjs";
import { cleanWebAnchor } from "../shared/web-notes.mjs";
import { RUN_SIGNATURE_MOST, RUN_TEXTS_MOST, cleanRun } from "../shared/web-run.mjs";
import { QUOTE_MOST, tidyLines } from "../shared/annotations.mjs";
import { createDataDocs, dataPage } from "./folder-data.mjs";
import { createFolderSheets } from "./folder-sheets.mjs";
import { createDataRaw } from "./folder-data-raw.mjs";
import { rawSourceEditor } from "./folder-data-source.mjs";
import { TEXT_BODY, createFolderText } from "./folder-text.mjs";
import { markdownSourceEditor } from "./markdown-source-edit.mjs";
import { SOURCE_FACES, createFolderSource, heldAsked } from "./folder-source.mjs";
import { TEXT_CONVERT_LIMIT, TEXT_HISTORY_LIMIT, TEXT_LIMITED_LIMIT } from "../shared/text-tiers.mjs";
import { surfaceFiles } from "../render/surface-build.mjs";
import { kitPublicDirectory } from "../shared/paths.mjs";
import { createLongText } from "./long-text.mjs";
import { ANSWER_MOST, BATCH_CHARS, BATCH_ITEMS, MARKDOWN_MOST } from "../shared/long-text.mjs";
import { insertFirst, pageHtml, presentStyle, putMapBack } from "./page-pipeline.mjs";
import { composeFrozenPage } from "./page-compose.mjs";
import { checkPanel } from "../render/preview-checks.mjs";
import { checkWord, galleryQuickFailures, repairMetadata } from "./gallery-checks.mjs";
import { projectHtml } from "./project-html.mjs";
import { browserDirectories, servedModule } from "./app-routes.mjs";
import { hostAllowed, readBody } from "./request-check.mjs";
import { filesNews, liveReloadScript, notAheadPage, picturesAgain } from "./page-scripts.mjs";
import { netAnswer } from "./app-routes.mjs";
import { opaqueOrigin } from "./request-guard.mjs";
import { createChartSandbox } from "./chart-sandbox.mjs";
import { addressedLinksOf, documentLinksOf, exportGalleryFile, galleryChartsPage, withLinksWritten } from "./gallery-export.mjs";
import { linkKey, subpagesExport } from "./subpages-export.mjs";
import { subpageLink, wikiAtom } from "./subpage-link.mjs";
import { createRichRoute } from "./folder-rich.mjs";
import { markdownPicture } from "./markdown-picture.mjs";
import { ASKED_BODY, createPagePictures, gathered } from "./page-pictures.mjs";
import { lookAtPictures, watchPictureFolders } from "./picture-watch.mjs";
import { blockPicture, encodePictures, findBrowser } from "../transfer/browser.mjs";
import { markedBlock, PICTURE_MARK } from "../transfer/picture.mjs";
import { picturePages } from "./picture-pages.mjs";
import { safeName } from "../transfer/names.mjs";
import { runJob } from "../transfer/jobs.mjs";
import { validOptions } from "../transfer/export.mjs";
import { withoutDraftNote } from "../formats/gallery-html/index.mjs";
import { folderPictureUrl } from "../shared/media.mjs";
import { sharedDocumentService, writeRefused } from "./document-service.mjs";
import { reachedPlainly } from "./document-writes.mjs";
import { isWriteTemp, namedPlainly } from "./document-writes.mjs";
import { createDocumentLifecycle, nameRefusal, unsaidSaid } from "./document-lifecycle.mjs";
import { createFolderBatch } from "./folder-batch.mjs";
import { refPathOf } from "./ref-path.mjs";
import { importIntoFolder, importableFile } from "../transfer/folder-import.mjs";
import { takeUploads } from "../transfer/uploads.mjs";
import { DROP_BODY, droppedItems } from "./folder-drop.mjs";
import { createPictureWrites } from "./picture-write.mjs";
import { freshNonce, isolatedAnswer, isolatedKeys, nonced, trustedDoor } from "./trusted-page.mjs";
import { placeAll, rootStartTag, selectsReadAlike, sharingTrees } from "../render/report-tree.mjs";
import { withFootnoteNumbers } from "../render/footnotes.mjs";
import { ghostsTag, scanScope, shownSource, withScans } from "../editor/source.mjs";
import { escapeAttribute } from "../shared/escape.mjs";
import { recordPlace } from "../shared/record-place.mjs";
import { lookPage } from "../render/pipeline.mjs";
import { createFileList, packageStamps, stampOf } from "./stamps.mjs";
import { createPageCache } from "./page-cache.mjs";
import { saysName } from "./folder-relink.mjs";
import { createRestingPages } from "./page-rest.mjs";
import { createLooseRefused } from "./loose-refused.mjs";
import { folderFactsRefusal, isPageFormat, pairCandidates } from "../shared/subpages.mjs";
import { keyKind } from "../shared/selection.mjs";

// The formats 转换为 › reads whole (MF-18a, MF-18b): past TEXT_CONVERT_LIMIT (2 MB) the sidebar lists them `large` and gives no 转换为 ›.
const TEXT_SIZED = new Set(["markdown", "text", "csv", "jsonl", "json", "yaml"]);

// A local folder's runtime (docs/folders.md, 3.2 of the local-folders work): what
// src/server/projects.mjs sends a request of /~fp-<id>/… to, made of the parts a folder needs and no more (not
// a workspace's createRoutes: its import, export, copy, materials, annotations and trash would be so many more
// ways to write into the user's folder). Stage P1a reads only:
//   GET /__gallery/folder/tree?dir=<folder>   the folders and documents right in a folder of it ("" its root):
//                                             { ok, dir, folders: [{ name, path }], documents: [{ id, name, path, format }] },
//                                             (a page's subpages' folder, `paired`, its `count`: the documents under it, at any depth)
//                                             folders first, each in the order of names a person reads (2- before 10-)
//   GET /__gallery/folder/doc?id=<doc id>     a document's facts: { ok, doc: { id, name, path, dir, format } } (by its file id,
//                                             or by its link: an address's words and page id)
//   GET /generated/<doc id>.html              the document's page, read-only (as 历史版本's is: no editor), the
//                                             shared pipeline (./page-pipeline.mjs) on its format's view; shown
//                                             again in the workbench when its file changes
//   GET /__gallery/folder/file/<doc id>?src=  a picture the document names (3.9 of the plan): its address taken
//                                             from the document's folder, the file's real path still in the
//                                             folder, a picture alone, an SVG under a sandbox; &wiki=1 an embed
//                                             of Obsidian's, looked for as Obsidian does (its folder, the root,
//                                             the vault's attachments folder, then the one file of its name)
//   GET /__gallery/folder/resolve?from=<doc id>&href=  (or &wiki=)  where a link of the page leads, asked as the
//                                             reader clicks it (./folder-links.mjs): a document of the folder and
//                                             the block of the heading its anchor names (a vault's: the block its
//                                             #^id names too), a web address, a file, or why it goes nowhere
//   GET /__gallery/folder/link-status?from=<doc id>&wiki=…&href=…  which of the links a vault's page names lead
//                                             to nothing (linkStatus: drawn paler, as Obsidian draws them); its
//                                             pages told "links <stamp>" as files of the folder come and go
//   GET /__gallery/folder/embeds?from=<doc id>&wiki=…  what a vault's Markdown page shows of its embeds of notes (![[笔记]],
//                                             ./folder-embeds.mjs: each note's words read only, its embeds in it, up to five
//                                             levels); its pages told "embeds <stamp>" as a note they show changes
//   GET /__gallery/folder/icon?value=assets/… a picture icon of the folder's documents, from its state folder
//   GET /__gallery/events?slug=<doc id>       its page's stream: "report <version>" as the file changes, and as
//                                             it connects (a write it missed)
// Stage P1b: the format's real view (src/formats/markdown/), with the folder's Markdown dialect (worked out as the
// runtime starts and kept in settings.json: folder-scan.mjs detectDialect), served by ./folder-view.mjs (pictures
// through the media route, the icon of meta.json); the folder's search (./folder-index.mjs, search()), built in the
// background from the first search on.
// Stage P2a-1: a Markdown document whose file Gallery reads (2 MB at most, strictly UTF-8, one name: no hard link)
// is edited as a workspace's is (docs/folders.md "Editing"): its page the editor's (edit service's preview: the edit
// map says profile "markdown"), its commits, the revert check, the review's read and its history through the folder's
// edit service (src/editor/service.mjs with editor/formats.mjs markdownFormat and the store below):
//   POST /__gallery/edit/commit | reverted | changes | history   as a workspace's (changes: nothing is under review
//                                             yet, a revert refused; history: each version the .md's own text)
// Stage P2d: the front matter's property table (docs/folders.md "The properties"):
//   POST /__gallery/md/properties             a change of it, written into the front matter alone (the edit service's
//                                             handleProperties: { slug, hash, op, … }), answering the new bar
//   GET  /__gallery/md/properties?doc=<id>    its bar as the file is now (a write of someone else's taken in)
//                                             (a Gallery document's too: its properties in its head, the same table)
// and its pages told a write as a workspace's are (./announce.mjs: once the file is whole and quiet, at once for the
// service's own), the version the edit service's (the text its pages see). Any other document is read-only as before.
// Stage P2c (docs/folders.md "The big title", "The icon and the look", "New documents", "Pictures pasted"): what Gallery
// keeps of a document beside it (./folder-meta.mjs: <state>/meta.json, its icon and its look, put on its page as it is
// served), new documents and the rename of a new one's file by its first title, pictures pasted or dropped on a page:
//   POST /__gallery/workspace/icon { slug, icon }        a document's icon (the workspace service's answer: { ok, report })
//   POST /__gallery/workspace/look { slug, field, value } a choice of its look (字体与布局), told its pages ("look <word>")
//   POST /__gallery/workspace/looks { slug }              its look the default of every document (appearance.json)
//   POST /__gallery/folder/new { dir, format?, place? }   新建: a 未命名.html (Untitled.html), .md, .csv, .jsonl or .txt in a folder
//                                                         of it (src/shared/new-kinds.mjs), the name 新建 gave it kept in its
//                                                         record's `placeholder` where it has a title to be renamed by;
//                                                         `place` where its row goes in that folder's order
//   POST /__gallery/folder/titled { slug, title }         a new document's first title: its file renamed once by it
//   POST /__gallery/edit/upload { slug, kind, … }         a picture of the page: an image block's into the document's
//                                                         attachments folder (./folder-attachments.mjs), an icon's into
//                                                         the state folder's assets/
//   GET  /__gallery/edit/emoji-library[/<file>]           the custom emojis of the asset folder (the icon picker's 自定义)
//   POST /__gallery/edit/emoji-library { slug, name, url } one added (上传 as a custom emoji: the picture its upload kept; 5a-J)
// Its documents are the store's (./folder-store.mjs: the FileRegistry's records, the write fence), read from the folder by
// ./folder-scan.mjs as it starts, then kept by its watcher (./folder-watch.mjs): a change of the files or
// folders it lists is told the workbench (`onTree`: the home's stream says "folder <id>", the sidebar reads
// the folders it shows again). No document is read whole as it starts (no takeAll: a folder of a synced
// drive would download every file).
// Stage P3b (docs/folders.md "The review", "Writes of many files", "Renamed outside"): someone else's write of a
// document is under review as a workspace's is (the edit service's changes, its baseline the .md's own text): its pages
// told "changes <stamp>" as it starts, grows or ends, 撤回 writing base.md; a document's page as it was before (?review=)
// and a recent version's (?version=, 历史版本's), each through the same pipeline, frozen; a write of someone else's
// told its pages "report <version> other" (not the service's own last write: a page takes it for no write of its own,
// however like one of its own it reads), and the workbench "updated ~<id>/<doc id>" (the sidebar's dot). News of many
// files at once (a git checkout) is one batch: a document opened before (the edit service took it once) is taken, kept
// among its versions and its review, one never opened is not read. Who each file is, is the FileRegistry's (stage 1b,
// ./file-registry.mjs reconcile): a file gone and one come told the same by their evidence (the same inode, size and time;
// the same Native ID; the same content as Gallery last read it), the one candidate each way, is the same document renamed or
// moved: its id goes with it (docMoved), else the one gone is kept "missing", its history with it.
// Since stage 1b a document's id is its file id (128 random bits, lower-case base32: src/core/ids.mjs), and what Gallery keeps
// of it (history, receipts, the review's baseline, its shadow ids, its icon and look) is the DocumentStateStore's, by that id
// (documents/<file id>/: ./document-states.mjs); the folder's own (settings.json, order.json, meta.json of its folders' icons,
// made.json, trash/, assets/) stays in <data>/folders/<folder id>/ (`state`).
// Stage P5 (docs/folders.md "Plain HTML"): a plain .html (the web-html format) is shown as it is, on the folder's content
// source (./content-source.mjs: a port of its own, started at its first page, its files by a capability address), in a page
// of Gallery's that holds its sandboxed frame (./folder-web.mjs hostPage):
//   GET /generated/<doc id>.html              that page (its policy holds the frame to the content source unless trusted)
//   GET /generated/<doc id>.html?version=&key= a recent version's text line by line (folder-web.mjs sourcePage)
//   POST /__gallery/edit/history              its history (the file's own text: versions, restore, undo), never the edit
//                                             service's, which takes no such document (edited() below)
// told its pages again when the file, a file its page loaded (the content source's Referers) or the folder's trust changes.
// Stage P6 (docs/folders.md "Dragging"): the sidebar's drag, in the queue commits run in:
//   POST /__gallery/folder/order { dir, docs?, folders? }   a folder's rows in the reader's order (./folder-order.mjs:
//                                                            <state>/order.json), no file touched
//   POST /__gallery/folder/move { slug | dir, to | under, links?, place?, folder? }  a file or a folder moved into another folder of it, the
//                                                            moved documents' own relative links written again, others'
//                                                            links leading to it asked about (./folder-relink.mjs)
//   POST /__gallery/folder/unmove { undo }                  that move undone (the toast's 撤销): each file it wrote back as
//                                                            it was, byte for byte, while it is what the move wrote
// A folder's icon (the user's 2026-12-06: 文件夹也支持设置图标; docs/folders.md "The icon and the look"):
//   POST /__gallery/folder/dir-icon { dir, icon }           a folder's icon in meta.json's dirs (by its path; null: none),
//                                                            carried along as Gallery or another program renames or moves it
// Stage P7 (docs/folders.md "CSV and JSONL"): a .csv, .tsv, .jsonl or .ndjson (the csv and jsonl formats) is shown, never
// written, by ./folder-data.mjs (a sparse index of its rows, a window read at a time):
//   GET /generated/<doc id>.html              its page: the data viewer (src/editor/page/data-view/), its first rows in it
//   GET /generated/<doc id>.html?version=&key= a recent version's text line by line (as a plain page's)
//   GET /__gallery/folder/rows?doc=&from=&count=&view=  a window of what shows (sorted, filtered: view), never a write
//   POST /__gallery/folder/rest { slug, version, chips, reads, notes }  a page the workbench keeps out of sight closes its event stream
//                                             (docs/folders.md "Kept pages"): the runtime listens in its place (./page-rest.mjs), { ok, key }
//   POST /__gallery/folder/rested { slug, key }  whether that page still shows what the file, its record and its page blocks say:
//                                             { ok, fresh, reason }; its stream then names the key (events?slug=&rest=), what came between given back
//   POST /__gallery/folder/opened { slug }    a page loaded before its opening (?ahead: its row pressed) is opened now: what opening it does
//   POST /__gallery/folder/ahead { slug }     a document's page made and kept for the opening likely next (its row under the pointer):
//                                             { ok, made }; no opening of it: no version kept, no edit known, its record as it was
//   POST /__gallery/folder/pictures { slug, pictures, files }  what is there now of the local pictures a page shows (./page-pictures.mjs):
//                                             { ok, pictures, files }, each [stamp, when it changed], null (none) or 0 (being written); of a
//                                             page of this server's alone (its exact Origin), with no token, as a presented page has none:
//                                             it says of a picture what asking for it says
//   POST /__gallery/folder/long-text { slug, texts, most }  (MF-10: a JSONL's long strings read as Markdown in the viewer's panel) the texts
//                                             as safe HTML, each { html } | { error } (a worker ended after a few seconds,
//                                             ./long-text.mjs; an answer of `most` bytes at most, 4 MB at most, a request whose
//                                             page went away dropped); checked as a page's request is, nothing read or written of the folder
//   POST /__gallery/folder/table-dialect { slug, dialect }  a CSV's delimiter, quote, header, encoding (meta.json's
//                                             `csv`), or null: detected again
//   POST /__gallery/folder/data-calc { slug, view, calc, go }  the calculation row of a CSV's or a JSONL's rows that show
//                                             (folder-calc.mjs: a read of the file of its own, a chunk at a time, nothing
//                                             written; checked as a page's request is, never in the queue)
//   POST /__gallery/edit/history              its history: the file's own text up to 2 MB (as a plain page's)
//   POST /__gallery/folder/data-edit { slug, op | step }  a cell, a value, a key, a line, a row put at the end or taken
//                                             out, a CSV's column named, or 撤销 and 重做 (folder-data.mjs edit: that row's
//                                             bytes alone, in the queue commits run in; its text kept among its versions
//                                             before and after, the reader's; its pages told)
//   POST /__gallery/folder/data-paste { slug, op }  (MF-14) a block of a CSV's cells pasted: all of them in one write and one
//                                             step of 撤销, or none (folder-data.mjs paste; as data-edit is otherwise, a body of
//                                             PASTE_BODY at most); its pages told how far a write that copies the file has gone
//                                             ("writing <json>")
// its pages told its index's progress ("data <json>") and a change of its file ("report <version>": appended, it goes on
// from its last row; else it is read anew).

// 2a of the unified-folders work (docs/folders.md "Gallery HTML"): a Gallery document that is one .html of
// the folder (its <head>'s gallery:format; src/formats/gallery-html/) is a document of its own format, gallery-html, told from a
// plain page lazily (./html-detect.mjs: at its opening, or as Gallery makes it; a watcher's news only makes it stale) and edited
// on its page as a workspace's is, by an edit engine of its own on the folder's mount (src/editor/formats.mjs htmlFormat: its
// commits written back in place, its Native ID stamped at its first real edit, its review, history, receipts and 批注 the
// DocumentStateStore's by its file id); its page's requests go to the engine of the document they name (engineOf), its pages
// carry data-doc-file (its file id: what the kit keeps a reader's state under, the file's own data-doc-id never written by it).
// 5a-J (docs/folders.md "The runtime"): what its page asks of the web and of the runtime as a workspace's page does, each a POST
// checked as the edit service's are (the Host, the Origin, the token, a JSON body):
//   POST /__gallery/edit/unfurl { slug, url, parts }   a bookmark, a link's 标题 and 图标 views (media-store.mjs unfurl: the
//                                             same handler as the old layout's), its pictures beside it in assets/, in its queue
//   POST /__gallery/edit/frameable { slug, url }  whether a web page lets an embed show it (media-store.mjs frameable)
//   POST /__gallery/edit/isolated-key { slug } a key of 隔离预览 (the workbench's); POST /__gallery/edit/menu, the "/" menu's
//                                             custom blocks now
// A Markdown page has none of unfurl and frameable (its profile: no bookmark, embed or link views): 404.
// MF-1 (docs/folders.md "Plain text"): a .txt or .log, a .json, a .yaml or .yml (the text, json and yaml formats, src/formats/
// registry.mjs planner "text") is no engine's: none plans its edits (engineFormat below: what edits a document is its row's engine,
// never its name's guess), and every route of the engines that writes a document's content refuses it (refuseText: the edit
// routes, an upload's picture; the rest refuse what is no Gallery or Markdown document already). MF-3: its page is the text
// surface's (./folder-text.mjs: CodeMirror 6, src/editor/page/text-view/), which edits a .txt, .log or (MF-8) .yaml (JSON read
// only) through its own routes, the DocumentService writing it:
//   POST /__gallery/folder/text-edit { slug, version, request, base, units }   the page's units of the file's text, committed
//   POST /__gallery/folder/text-read { slug }   the file's text and version now (someone else wrote it)
//   POST /__gallery/folder/text-outline { slug }   MF-8: a YAML's outline and syntax problems (./text-kinds/yaml.mjs)
//   POST /__gallery/folder/text-look { slug, size }   T3: 显示 › 字体大小 of its page (a step: ../shared/text-size.mjs), the reader's
//                                                     own (meta.json's textSize), told its pages ("text-look <step> [basis]")
//   POST /__gallery/folder/text-looks { slug, font }  T3: 设置为全局默认, the size it shows every text and source page's (appearance.json's text)
//   POST /__gallery/folder/json-level { slug, level }   0.5.2: a JSON's tree's 展开层级 (../shared/json-level.mjs), the reader's own for the
//                                                     file (meta.json's jsonLevel), told its pages ("json-level <level>")
//   POST /__gallery/folder/json-levels { slug, level }  0.5.2: 应用到全部, the level every JSON's tree opens to (appearance.json's json)
// An Excel workbook's page (docs/folders.md "Excel workbooks") posts two things, the first never of the file:
//   POST /__gallery/folder/sheet-freeze { slug, sheet, rows, cols }   表格设置 › 固定行, 固定列 of a sheet (meta.json's sheet.freeze)
//   POST /__gallery/folder/sheet-edit { slug, op }   its cells changed, a step of that undone, whether a cell may be changed, the workbook
//                                             as it was put beside it (./sheet-writes.mjs: the one route that writes a workbook)
// A5 (docs/folders.md "Source view"): a Markdown's, a Gallery document's or a plain .html's source, a CSV's or JSONL's raw lines, on
// the text page read only (./folder-source.mjs; GET generated/<doc id>.html?view=source or ?view=raw), nothing of the file written:
//   GET /__gallery/events?slug=<doc id>&view=source   its stream ("source <hash>"), none of the document's listeners
//   POST /__gallery/folder/source-lines { slug }      its blocks by their lines (the place kept as the reader changes view)
//   GET /__gallery/folder/source-raw?slug=<doc id>    the file's bytes as they are (复制内容, 保存一份副本…)
// B3 (docs/folders.md "A Markdown's source edited", docs/editor.md "A write of the Markdown's source"): a Markdown's source edited on that page (up to
// 2 MB, not too costly to read), its edits written through the edit engine (./markdown-source-edit.mjs, rewriteFile kind "source"):
//   POST /__gallery/folder/source-edit { slug, version, request, base, units }   the page's units of the file's text (./folder-source.mjs)
// B4 (docs/folders.md "Editing the raw lines"): a CSV's or JSONL's raw lines of 2 MB at most edited the same way, written as a data
// file's edit is (./folder-data-source.mjs rawSourceEditor, ./folder-data.mjs rawEdit: its table read anew).
// A7 (docs/folders.md "Raw records"): a CSV's record or a JSONL's line as the file holds it (./folder-data-raw.mjs, read only):
//   POST /__gallery/folder/data-raw { slug, rows: [{ n, h }], want }  where the first is (its bytes' range, its lines as the source
//                                             view counts them: the 原文 put there), or the words of each (复制原始记录); want
//                                             "bad" (B4), the records that do not read (the table's 3 处没读懂)
// its versions kept and restored (/__gallery/edit/history, ?version=) as a data file's. Its file is renamed, moved and deleted as
// any document's is.
// The column lists no lockfile (folder-scan.mjs skippedFile), nor a document of a format 文件夹设置… hides (settings.hidden:
// listedFormat below; the tree, its folders, 搜索文档, "@"), whose record the registry keeps all the same.
// 0.5.2 双链 (docs/folders.md "Links, peeks and backlinks"): the link menu's, the peek's and the backlinks' reads, each answered by
// its module (./folder-link-menu.mjs, ./folder-peek.mjs, ./folder-backlinks.mjs: linkAnswer), never a write:
//   GET /__gallery/folder/link-files | link-for | link-headings | link-place | peek ?from=<doc id>&…   a page's ("@", "[[", a peek)
//   GET /__gallery/folder/backlinks?doc=<doc id> | ?path=<relative path>                            the workbench's and a page's

/** How long the news of a burst of changes is gathered before it is read (ms). */
const QUIET = 150;
/**
 * How long news is put off at most while it keeps coming (ms): a folder written all the while (a log appended to every few ms,
 * an Agent writing) is read at least this often, never put off for as long as the writes go on (the review of MF-3, its first:
 * the trailing wait alone kept a folder swapped for a junction unread, and its records with it, for as long as anything wrote).
 */
const QUIET_MOST = 1000;
/**
 * C1 (docs/folders.md "Scanning"): how long a level of the column waits for the folder's first full read (ms). One answered before
 * the read is done is the registry's as it stands (`pending`), and the workbench is told
 * the folder changed once the read is done (its levels read again).
 */
export const TREE_WAIT = 200;
/**
 * ③ of the file tree's plan (docs/folders.md "Scanning"): while the folder's first read is on its way, what it found is taken in by
 * the registry part way (a reconcile of what was read, nothing under a folder not read given up), MIDWAY_GAP ms apart at least and
 * MIDWAY_TIMES the last one's time (a folder read in less than that is taken in once, at its end, as before); a level asked for (a
 * folder opened in the column) at once.
 */
export const MIDWAY_GAP = 2000;
/** How often it is asked whether what paths gone wait for (goneLater) is over (ms). */
const GONE_ASKED = 100;
/** How many levels a read gathers at once: all of them at its end held the server for a second. */
const COLLECT_LEVELS = 1000;
export const MIDWAY_TIMES = 5;
/**
 * How long a rename, a move or a delete asked for in a folder's first read waits for all of it (ms; docs/folders.md "A folder never read"):
 * read by then, every link to what goes is known; longer, and that read is cut short, the item's own folders read next.
 */
export const HURRY_AFTER = 3000;
/** How long a rename or a move of `gallery move` (`wait`) lets the folder's reading go on after that before it goes ahead without the rest (ms). */
export const COMMAND_WAIT = 8000;
/**
 * C1: the folder's own routes answered once it is opened (its store, its registry, its engines, its watcher), never waiting for its
 * first full read: those of one document (a page's of its document, its look, its icon, a data file's rows, a text's window), a level
 * of the column (its own wait, TREE_WAIT) and of 全部文件, a file located by its path (locateFile: one no record knows taken in by
 * itself, earlyTake), a link's target. The others (a new document, an import, the settings changed, what names other documents: "@",
 * a query, an export) wait for the read; a rename, a move, a delete for HURRY_AFTER of it (READ_FIRST).
 */
const EARLY_ROUTES = new Set([
  "/__gallery/folder/tree", "/__gallery/folder/progress", "/__gallery/folder/gaps", "/__gallery/folder/level", "/__gallery/folder/where", "/__gallery/folder/first", "/__gallery/folder/settle", "/__gallery/folder/doc", "/__gallery/folder/rows", "/__gallery/folder/entries", "/__gallery/folder/entry", "/__gallery/folder/entry-file",
  "/__gallery/folder/icon", "/__gallery/folder/extensions", "/__gallery/folder/locate", "/__gallery/folder/keep", "/__gallery/folder/long-text",
  "/__gallery/folder/rest", "/__gallery/folder/rested", "/__gallery/folder/ahead", "/__gallery/folder/opened", "/__gallery/folder/pictures",
  "/__gallery/folder/text-edit", "/__gallery/folder/text-read", "/__gallery/folder/text-outline", "/__gallery/folder/text-window", "/__gallery/folder/text-search",
  "/__gallery/folder/text-look", "/__gallery/folder/text-looks", "/__gallery/folder/json-level", "/__gallery/folder/json-levels", "/__gallery/folder/source-lines", "/__gallery/folder/source-edit", "/__gallery/folder/table-dialect", "/__gallery/folder/data-table",
  "/__gallery/folder/data-calc", "/__gallery/folder/data-raw", "/__gallery/folder/data-edit", "/__gallery/folder/data-paste", "/__gallery/folder/web-edit",
  "/__gallery/folder/sheet-freeze", "/__gallery/folder/sheet-edit",
  "/__gallery/workspace/query", "/__gallery/workspace/icon", "/__gallery/workspace/look", "/__gallery/workspace/looks", "/__gallery/workspace/look-save",
  "/__gallery/workspace/check-repair",
  "/__gallery/edit/upload", "/__gallery/edit/unfurl", "/__gallery/edit/frameable", "/__gallery/edit/isolated-key", "/__gallery/edit/menu",
]);
// An Excel workbook's windows, its card's cell, its find (docs/folders.md "Excel workbooks"; ./folder-sheets.mjs): GETs of one
// document, read only, answered as early as a data file's rows.
const SHEET_GETS = new Set(["/__gallery/folder/sheet-rows", "/__gallery/folder/sheet-cell", "/__gallery/folder/sheet-find"]);
for (const route of SHEET_GETS) EARLY_ROUTES.add(route);
// 0.5.4: what changes one item, or asks about it: the first read ends with what it has read so far, the item's own folders read next (hurry, readFirst).
const READ_FIRST = new Set(["/__gallery/folder/rename", "/__gallery/folder/move", "/__gallery/folder/trash", "/__gallery/folder/batch-plan"]);
// 0.5.2 双链: the routes of the link menu, the peek and the backlinks, each its module's (linkAnswer). A page's asks wait for the first
// full read, as "@"'s list does; the backlinks' are answered at once (their module says `pending` until it has read), so that the
// workbench's tabs hold no request open through a large folder's first read.
const LINK_ROUTES = new Map([
  ["/__gallery/folder/link-files", "menu"], ["/__gallery/folder/link-for", "menu"], ["/__gallery/folder/link-headings", "menu"], ["/__gallery/folder/link-place", "menu"],
  ["/__gallery/folder/peek", "peek"], ["/__gallery/folder/backlinks", "backlinks"],
]);
EARLY_ROUTES.add("/__gallery/folder/backlinks");
// 0.5.4: where a link leads, and which of a vault's page's lead to nothing, answered while the folder is read too: by the link's own path,
// else "reading" (resolve; docs/folders.md "Not whole, said").
EARLY_ROUTES.add("/__gallery/folder/resolve");
EARLY_ROUTES.add("/__gallery/folder/link-status");
/** A folder's icons followed of at most this many documents (followDirs). */
const RENAME_READS = 200;
/**
 * How long a page waits for its page blocks to other folders (chipPlaces, ms): one answered later is drawn as written. A vault's page
 * waits so for its Markdown links out of the folder too (missingOf): one answered later is drawn as leading nowhere.
 */
export const CHIPS_WAIT = 1500;
/**
 * How long "@"'s list waits for each registered folder (mentionsAnswer, ms; 4b, from 3e's review): a folder not read by then
 * (a large one's first scan, a slow disk) is said to be still read (`slow`), its documents left to the list's next read.
 */
export const MENTIONS_WAIT = 1500;
/** A document's id: its file id (src/core/ids.mjs). */
const DOC_ID = { test: (value) => isFileId(value) };
const DOC_ROUTE = /^\/generated\/([a-z2-7]{26})\.html$/;
// What the folder's edit service answers (its pages' commits, the revert check, the review's read, the history; a command's settle
// of a Gallery document's 批注).
const EDIT_ROUTES = new Set(["/__gallery/edit/commit", "/__gallery/edit/reverted", "/__gallery/edit/changes", "/__gallery/edit/history", "/__gallery/md/properties", "/__gallery/edit/annotations", "/__gallery/edit/settle"]);
// The route each page request is answered by in the engine (its answer()).
// The long data: URLs of a text (an inlined picture's base64, a percent-escaped SVG: 4 KB or more of URL characters), each
// swapped for a short one of the same scheme and type while a page is made of it and put back, byte for byte, in the page
// made (`put`): the read-only page of a Gallery document too large to edit (the recheck's mid 4: a 10 MB one's took 31 s,
// parse5 parsing the picture's characters one by one several times, most of it its garbage), every decision of the
// pipeline on an address (its scheme, its type) the same.
const DATA_TYPE = /data:[\w.+-]+\/[\w.+-]+(?:;[\w.+-]+(?:=[\w.+-]+)?)*,/y;
// A character of a data: URL's body cut (base64's, a percent escape's, an unreserved one): never a quote, a space, "&" or "<".
const dataChar = (code) => (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 43 || code === 47 || code === 61 || code === 37 || code === 46 || code === 95 || code === 126 || code === 45;
function cutData(text) {
  const kept = [];
  const mark = `gallerycut${randomBytes(6).toString("hex")}`;
  let cut = "";
  let cursor = 0;
  // Scanned, never a regular expression over the body (one over 10 MB of base64 overflows V8's stack).
  for (let at = text.indexOf("data:"); at >= 0; at = text.indexOf("data:", at + 5)) {
    DATA_TYPE.lastIndex = at;
    if (!DATA_TYPE.test(text)) continue;
    const from = DATA_TYPE.lastIndex;
    let to = from;
    while (to < text.length && dataChar(text.charCodeAt(to))) to++;
    if (to - from < 4096) continue;
    cut += `${text.slice(cursor, from)}${mark}x${kept.push(text.slice(from, to)) - 1}x`;
    cursor = to;
    at = to - 5;
  }
  cut += text.slice(cursor);
  const back = new RegExp(`${mark}x(\\d+)x`, "g");
  return { text: cut, put: (html) => (kept.length ? html.replace(back, (whole, at) => kept[Number(at)] ?? whole) : html) };
}
const ROUTE_OF = { "/__gallery/edit/commit": "commit", "/__gallery/edit/reverted": "reverted", "/__gallery/edit/changes": "changes", "/__gallery/md/properties": "properties" };
// What the folder writes of its own (stage P2c, above): checked as the edit service's are (Host, Origin, token).
// Stage P4b's (docs/folders.md "Files and folders", "The settings"): a rename, a new folder, Gallery's trash, a read again, the settings.
const OWN_ROUTES = new Set(["/__gallery/workspace/icon", "/__gallery/workspace/look", "/__gallery/workspace/looks", "/__gallery/folder/new", "/__gallery/folder/titled", "/__gallery/edit/upload",
  "/__gallery/folder/rename", "/__gallery/folder/mkdir", "/__gallery/folder/trash", "/__gallery/workspace/restore", "/__gallery/workspace/destroy", "/__gallery/folder/refresh", "/__gallery/folder/settings",
  // Stage P6's (docs/folders.md "Dragging"): a folder's rows put in order, a file or folder moved, a move undone.
  "/__gallery/folder/order", "/__gallery/folder/move", "/__gallery/folder/unmove",
  // 0.5.4 (docs/folders.md "A level from its names"): whether anybody is at work in a level whose empty folders are held back.
  "/__gallery/folder/settle",
  // batch-core (docs/folders.md "Batch operations"): a selection planned, moved or deleted, stopped, undone.
  "/__gallery/folder/batch-plan", "/__gallery/folder/batch-impact", "/__gallery/folder/batch-run", "/__gallery/folder/batch-cancel", "/__gallery/folder/batch-undo",
  // A folder's icon (2026-12-06).
  "/__gallery/folder/dir-icon",
  // 3e: a card's check of a to-do of a registered folder's document (the kit's workspace.setTodo).
  "/__gallery/workspace/todo",
  // What a block of a Gallery document asked of the cards, kept for its export (its page's word: workspace.query keeps nothing).
  "/__gallery/workspace/asked",
  // Stage P7's (docs/folders.md "CSV and JSONL"): a CSV's dialect chosen; a data file's cell, value, row written (docs/folders.md "Writing a data file").
  "/__gallery/folder/table-dialect", "/__gallery/folder/data-edit", "/__gallery/folder/data-paste", "/__gallery/folder/text-edit", "/__gallery/folder/text-read",
  // A data file's columns' kinds and its table's settings (docs/folders.md "Kinds of a column": table.json, never the file).
  "/__gallery/folder/data-table",
  // A data file's calculation row (docs/folders.md "The calculation row": read only, a read of the file of its own).
  "/__gallery/folder/data-calc",
  // MF-8: a YAML page's outline and syntax problems (read only, the token's as the page's other requests).
  "/__gallery/folder/text-outline",
  // T3 (docs/folders.md "The size of the text"): a text page's 字体大小, its own and the default of every text page.
  "/__gallery/folder/text-look", "/__gallery/folder/text-looks",
  // 0.5.2 (docs/folders.md "Plain text", "A JSON's tree"): a JSON's tree's 展开层级, its own and the default of every JSON.
  "/__gallery/folder/json-level", "/__gallery/folder/json-levels",
  // An Excel workbook's 表格设置 › 固定行, 固定列 (docs/folders.md "Excel workbooks": meta.json's sheet, never the file).
  "/__gallery/folder/sheet-freeze",
  // Its cells changed (docs/folders.md "Editing a workbook": the one route that writes a workbook).
  "/__gallery/folder/sheet-edit",
  // W3 (docs/folders.md "Words changed where they stand"): a plain page's live preview asks what words selected are in the file, writes them.
  "/__gallery/folder/web-edit",
  // MF-9: a text past 20 MB read a window of lines at a time, and searched (src/server/text-kinds/stream.mjs).
  "/__gallery/folder/text-window", "/__gallery/folder/text-search",
  // A5: the source view's blocks by their lines (./folder-source.mjs, read only); B3, B4: its edits of a Markdown's source, a CSV's
  // or JSONL's raw lines.
  "/__gallery/folder/source-lines", "/__gallery/folder/source-edit",
  // A7: a data file's raw records, where they are and their words (./folder-data-raw.mjs, read only).
  "/__gallery/folder/data-raw",
  // 2a: a Gallery document's reader look saved as its author's (保存为文档版式: <head>'s gallery:look).
  "/__gallery/workspace/look-save",
  "/__gallery/workspace/check-repair",
  // 2b: a file of the folder a command names by its path, known (gallery open <file.html>).
  "/__gallery/folder/locate",
  // G10's mid 1: a file an Agent's command names, its versions kept from then on (keepFile).
  "/__gallery/folder/keep",
  // 3d: gallery set of a file (its title, icon, description, look, by what its format can).
  "/__gallery/folder/set",
  // 3p: a delete into the system's recycle bin undone (the toast's 撤销). tree-place: the bin's resident PowerShell started for a
  // delete about to come (nothing written).
  "/__gallery/folder/unrecycle", "/__gallery/folder/trash-warm",
  // What an offline file of a Gallery document embeds of the cards' facts (gallery export <file.html> while a server runs: its
  // registry and its runtime are the server's, never the command's).
  "/__gallery/folder/export-snapshot",
  // 5a-O: what the page blocks of a Gallery document name now, as its offline file writes them (gallery export <file.html> while a
  // server runs: their targets read across the registered folders by the server's library).
  "/__gallery/folder/export-chips",
  // 5a-E: 导入 into the folder (the workbench's files uploaded, or a file gallery import names: ../transfer/folder-import.mjs).
  "/__gallery/folder/import",
  // 5a: 创建副本 of a Gallery document or a Markdown file (the row menu's, gallery duplicate <path>).
  "/__gallery/folder/duplicate",
  // tree-drop: a file or folder of the system's dropped on the sidebar's tree, copied in (./folder-drop.mjs; the lifecycle's dropIn).
  "/__gallery/folder/drop",
  // 0.5.4: a picture turned or cropped in the picture view, written over its file or beside it, and its 撤销 (./picture-write.mjs).
  "/__gallery/folder/picture",
  // MF-18a: 转换为 › of a Gallery document, a Markdown or a plain text file (the row menu's and the top bar's), and its 撤销.
  "/__gallery/folder/convert", "/__gallery/folder/unconvert",
  // 5a-J: a Gallery document's page reaching the web as a workspace's does (src/editor/media-store.mjs unfurl and frameable,
  // the old layout's handlers): a bookmark's page and pictures, a link's title and icon; whether a web page lets an embed show it.
  "/__gallery/edit/unfurl", "/__gallery/edit/frameable"]);
// What the page and the workbench POST of the runtime's own besides (5a-J: the method check let none of them by before): a key
// of 隔离预览, the "/" menu's custom blocks now. Each checked as the edit service's are.
// The most a long-text request's body may be (BATCH_CHARS characters, as JSON escapes them: a control character six).
const LONG_TEXT_BODY = 2_000_000;
const PAGE_POSTS = new Set(["/__gallery/edit/isolated-key", "/__gallery/edit/menu", "/__gallery/folder/long-text", "/__gallery/folder/rest", "/__gallery/folder/rested", "/__gallery/folder/ahead", "/__gallery/folder/opened", "/__gallery/folder/pictures"]);
/** The largest file whose page is made ahead of its opening (aheadRoute): the page's making holds the server meanwhile. */
const AHEAD_LIMIT = 512 * 1024;
// The workbench's transfer routes a folder answers (2b): 导出 and 复制页面内容 of a Gallery document, POSTs alone; and the page's
// 下载为图片 of a block of a Gallery or Markdown document (5a-J: the method check refused it before).
const TRANSFER_ROUTES = new Set(["/__gallery/transfer/export", "/__gallery/transfer/markdown", "/__gallery/transfer/picture", "/__gallery/transfer/rich"]);
// What runs in the queue commits run in (no commit writes a file by its old name meanwhile, nor one being moved away).
// A rename, a new folder, a delete, a restore and a move hold what they change themselves (the lifecycle's coordinate, 3p:
// ./document-lifecycle.mjs), the same files the runtime held for them before.
const QUEUED = new Set(["/__gallery/workspace/look-save", "/__gallery/edit/upload", "/__gallery/workspace/destroy",
  "/__gallery/workspace/check-repair",
  "/__gallery/folder/order", "/__gallery/folder/unmove", "/__gallery/folder/data-edit", "/__gallery/folder/data-paste", "/__gallery/folder/sheet-edit", "/__gallery/edit/unfurl"]);
/** The own routes that write a document's words to its file. */
const CONTENT_ROUTES = new Set(["/__gallery/folder/data-edit", "/__gallery/folder/data-paste", "/__gallery/folder/sheet-edit", "/__gallery/folder/text-edit", "/__gallery/folder/web-edit", "/__gallery/folder/source-edit"]);
/**
 * What a request of the runtime's own may do to an Excel workbook (docs/folders.md "Excel workbooks", the second of its
 * layers): an allow-list, so that a route added later refuses one until it is put here. Its file's own life (renamed, moved, into
 * Gallery's or the system's bin, copied, its sheets made CSV files beside it: convert), what only the data folder keeps of it (its icon, its sheets' frozen rows and columns the
 * reader chose: 表格设置) and, the one that writes in it, sheet-edit: its cells (./sheet-writes.mjs). Any other route whose body names one
 * (`slug`, `doc`) is refused (refuseUnwritten), whatever it would have done; the edit service's routes and the history refuse it
 * by refuseText; a data file's, a text's and a page's own routes ask for their own formats besides.
 */
export const SHEET_ROUTES = Object.freeze(new Set(["/__gallery/workspace/icon", "/__gallery/folder/sheet-freeze", "/__gallery/folder/sheet-edit", "/__gallery/folder/rename", "/__gallery/folder/move", "/__gallery/folder/trash", "/__gallery/folder/duplicate", "/__gallery/folder/convert"]));
const TRASH_ID = /^[a-z0-9]+-[a-z0-9]+$/;
/** A sheet's name's length at most (Excel's 31; a lying file's longer one kept up to this), the sheets kept of a workbook's frozen panes, rows or columns frozen at most. */
const SHEET_NAME_MOST = 255;
const SHEET_FREEZE_MOST = 256;
const FREEZE_MOST = 10_000;
const freezeCount = (n) => (Number.isInteger(n) && n >= 0 && n <= FREEZE_MOST ? n : null);
const MARKDOWN_NAME = /\.(?:md|markdown)$/i;
const DATA_FORMATS = new Set(FORMATS.filter((row) => row.planner === "data").map((row) => row.id));
/** A data file's text kept among its versions at most once in this many ms while it keeps changing (a log written line by line). */
const DATA_KEEP_EVERY = 5000;
/** How long after a document's last page is gone the scan its engine kept of what its pages saw is forgotten (scanLeft, N1). */
const SCAN_LEFT_FOR = 60_000;
const FILE_ROUTE = /^\/__gallery\/folder\/file\/([a-z2-7]{26})$/;
const EMOJI_ROUTE = /^\/__gallery\/edit\/emoji-library\/([^/]+)$/;
// The custom emojis' library: GET lists them, POST adds one (5a-J; the method check lets its POST by).
const LIBRARY_ROUTE = "/__gallery/edit/emoji-library";
/** The routes a request may write by (the tests' walk of them: tests/unit/sheet-readonly.mjs), each table as the runtime goes by it. */
export const WRITE_ROUTES = Object.freeze({ own: OWN_ROUTES, edit: EDIT_ROUTES, page: PAGE_POSTS, transfer: TRANSFER_ROUTES, library: LIBRARY_ROUTE });
// What an upload's request may carry: a picture of its kind's limit as base64, and the rest of its JSON.
// (A file's and an embed's limit, the largest: a Gallery document's and, since 052-md-links, a Markdown page's file block.)
const UPLOAD_BODY = Math.ceil(Math.max(...Object.values(UPLOAD_LIMITS)) / 3) * 4 + 64 * 1024;
// A paste's body (MF-14): its 10,000 cells' words (4 MiB as the file writes them, more as JSON spells them), the words each
// cell had where the page saw it, and each row's names.
const PASTE_BODY = 32 * 1024 * 1024;
const noStore = { "Cache-Control": "no-store" };
const versionOf = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);
// A file's version, as its page is served it and its stream tells it: of its bytes, or of its size and time for one too large to read.
// The version of a Gallery document too large to edit, its pages' (its read-only page, the stream): of its size and time.
const largeVersion = (stat) => versionOf(`${stat.size} ${stat.mtimeMs}`);
// `limit`: the size read whole for it (a plain text file's: TEXT_LIMITED_LIMIT, as its page reads it, ./folder-text.mjs).
async function fileVersion(file, limit = FOLDER_READ_LIMIT) {
  const stat = await fs.stat(file).catch(() => null);
  if (!stat) return null;
  if (stat.size > limit) return versionOf(`${stat.size} ${stat.mtimeMs}`);
  const bytes = await fs.readFile(file).catch(() => null);
  return bytes ? versionOf(bytes) : null;
}
// Names as a person reads them, as a file manager lists them: numbers by their value (2- before 10-), Chinese
// by its pinyin (localeCompare's zh), names starting with a Chinese character after the others (Chinese
// collation alone would put them first), case alike, the raw names last of all.
const collator = new Intl.Collator("zh-Hans-CN", { numeric: true, sensitivity: "base" });
const HAN = /^\p{Script=Han}/u;
const byName = (a, b) => Number(HAN.test(a.name)) - Number(HAN.test(b.name)) || collator.compare(a.name, b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
const parentOf = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");
const nameOf = (relative) => relative.slice(relative.lastIndexOf("/") + 1);
/** 0.5.2: the levels of the column asked last that a folder watched in part (Linux, out of watches) keeps watching, at most. */
export const MOST_ASKED = 256;

// The live script of a document's page: it listens on its stream and has the page shown again (the workbench
// swaps a new one in once drawn: editor/page/folder-page.mjs sets __galleryEditReload) when the file's version
// is not the one it was served at; its pictures written again are told it as an editing page is (page-scripts.mjs filesNews). A block's context.fetch is answered as on any page this server serves (netAnswer,
// 5a-M: its address under the folder's base, which ./projects.mjs hands to the server's net route).
const liveScript = (slug, version, { pictures = true } = {}) => `<script data-doc-dev>
    (() => {
      document.currentScript.remove();
      ${netAnswer}
      const assets = { stamps: {}, moved: {} };
      ${pictures ? "window.__galleryAssets = assets;" : ""}
      const events = new EventSource("/__gallery/events?slug=${slug}");
      ${picturesAgain}
      events.onmessage = (event) => {
        const [kind, next, ids] = String(event.data).split(" ");
        ${filesNews}
        if (kind === "assets") return void (window.__galleryEditReload ? window.__galleryEditReload() : location.reload());
        if (kind === "embeds") return void window.dispatchEvent(new CustomEvent("doc-embeds-changed", { detail: { stamp: next ?? "" } }));
        if (kind !== "report" || next === "${version}") return;
        events.close();
        if (window.__galleryEditReload) window.__galleryEditReload(); else location.reload();
      };
      addEventListener("pagehide", () => events.close(), { once: true });
    })();
  </script>`;

// What a link of a stand-in place names: nothing (a Markdown page's page blocks name no document: standInPlaces).
const NO_LINK = Object.freeze({ address: null, workbench: false, fileId: null, name: null, block: null, place: null, stray: false });

/**
 * The resolver of folder `folderId`'s stand-in places (src/core/documents/place.mjs), whose state folder is `state`: what a
 * document's page goes through the document pipeline by. `placeOf(docId)`: <state>/<doc id>/doc.html, its folder the base and
 * the resource root, which are NOT where the document is (its file is in the user's folder, where the folder store says): a folder
 * where nothing is, so that no reference of the page reads a file (null for a name no document can have: shared/places.mjs
 * isSlugName). `resolveLink`: nothing (NO_LINK). The real places of a folder's documents are its resource places (resourcePlace).
 */
function standInPlaces({ folderId, state }) {
  const placeOf = (docId) => {
    if (!isSlugName(docId)) return null;
    const dir = path.join(state, docId);
    const sourcePath = path.join(dir, "doc.html");
    return makePlace({ fileId: docId, folderId, sourcePath, baseDir: dir, resourceRoot: dir, locationRevision: createHash("sha256").update(sourcePath).digest("hex").slice(0, 12), relativePath: `${docId}/doc.html` });
  };
  return Object.freeze({ placeOf, resolveLink: () => NO_LINK });
}

/**
 * The look service of the stand-in places (6.5): `own(place)` none (a stand-in has no file that says one), `shown(place)` the
 * default of every document (shared/workspace-look.mjs workspaceLook: the user's appearance.json).
 */
const defaultLooks = (state) => Object.freeze({
  own: () => ({ own: null, instructions: false, reads: false }),
  shown: () => effectiveLook(null, workspaceLook(state)),
});

/**
 * The runtime of local folder `id` at `root`: { handle(request, response, next), close(), listeners (its pages'
 * streams), ready (resolves once its first read is done), store(), edits(), docMoved(docId, from, to) }. `onTree(moved, dirs)`:
 * what it lists changed (`moved`: the ids of documents renamed or moved, whose open tabs follow them; `dirs`: the levels of the
 * column whose rows changed, "" the root, where it knows them (a batch, a drag's order, an icon: ② of the file tree's plan), else
 * none, every level; src/shared/folder-events.mjs); `onUpdated(docId)`:
 * someone else wrote a document opened before (the sidebar's dot); `watch`: false for no watcher (the tests read it again
 * by refresh()); `logger`: { warn }; `token`: the server's, which its pages' requests carry (src/editor/service.mjs
 * loadToken: the same file, when none is given); `emojiLibrary`: the folder of the custom emojis the icon picker of its pages
 * offers (the asset folder's, src/shared/gallery-paths.mjs globalPlaces, which the server gives), none: no custom emoji.
 * `state`: the folder's own data (<data>/folders/<folder id>/);
 * `data`: the data folder whose FileRegistry (`registry`: the process's, by default) and DocumentStateStore it goes by.
 * `documents`: the DocumentService every write of its documents goes through (./document-service.mjs: the process's of
 * `data`; a command's with no server, ./document-service.mjs offlineDocumentService): the runtime mounts its folder in it and
 * keeps no queue, writer or receipts of its own (1c). `reviews`: false for no review of another program's writes of its Markdown
 * (写作偏好's page, ./preferences-runtime.mjs: a write shown again, none 待确认). `settling`: its edit engines' (the tests' knobs of
 * src/editor/settle.mjs: wait, hold; tests/unit/folder-env.mjs). `recordEdits`: false for none of its documents' edits in the
 * 编辑热力图's record (写作偏好's page: a preference is no document of the user's folders). `scanLeftFor`: how long after a
 * document's last page is gone its engine's scan of what its pages saw is kept (SCAN_LEFT_FOR; the tests' own). ③ (docs/folders.md
 * "Scanning"): `read` how a level of the folder is read (folder-scan.mjs readLevel's signature; the tests' own: a read held back, one
 * failing), `gate` the server's gate of folder reads (./folder-discover.mjs createReadGate, shared by every folder; none: a command's,
 * or a test's), `budget` how many levels its background reads (MOST_FOLDERS), `midway` the first read's takes part way ({ gap, times }:
 * MIDWAY_GAP, MIDWAY_TIMES; the tests' 0 for one after each level). `watching`: the watcher's ({ platform, folders, watch, recheckEvery }:
 * ./folder-watch.mjs watchFolder's; the tests' "linux" on Windows, a watch that throws ENOSPC). `unsaidAfter`: when a file the disk said
 * nothing of is looked at again (./folder-unsaid.mjs AGAIN_AFTER; the tests' own). `mentionsFrom`: how many documents its index of names begins
 * at (./mention-index.mjs FEWEST; the tests' fewer). `looks`: how far apart the folder is looked over after news with no name ({ quiet, times, most, near, folders }: ./folder-look.mjs createPace's, `near` the most of the levels shown, `folders`
 * how many of a folder come are read in the batch that tells of it: BATCH_FOLDERS; the tests' own). `sheetEditing`: whether the cells of
 * its Excel workbooks may be changed (the xlsx row's `cells`; a test's true).
 */
export function createFolderRuntime({ id, root, logger = console, onTree = () => {}, onEntries = () => {}, onUpdated = () => {}, onReplaced = () => {}, watch = true, state = folderStateDirectory(id), data = dataDirectory(), registry = null, token = null, emojiLibrary = null, charts = null, documents = null, single = null, lifecycle: givenLifecycle = null, library: documentsLibrary = null, reviews = true, settling: engineSettling = {}, recordEdits = true, scanLeftFor = SCAN_LEFT_FOR, read: readWith = readLevel, gate = null, budget = MOST_FOLDERS, midway: midwayPace = {}, hurryAfter = HURRY_AFTER, entries: entryLimits = {}, watching: watchOptions = {}, unsaidAfter = undefined, looks: lookPace = {}, light: lightLimits, mentionsFrom = undefined, sheetEditing = formatById("xlsx").cells === true }) {
  // A file opened by itself (2b, ./loose-files.mjs: `single` its { fileId, name }, the runtime's id fp-<its file id>, `registry`
  // the loose view of the FileRegistry): the folder it is in is `root`, but that one file alone is listed and watched (never a
  // scan of its folder), and the references it may read are its assets/ beside it alone (its places' resource root).
  // Its pages that show a document's HTML go out by the trusted door (./trusted-page.mjs: the nonce, the policy), the
  // server's chart sandbox framing their charts (none given: one of its own, closed with it).
  const ownCharts = charts ? null : createChartSandbox({ logger });
  const chartSandbox = charts ?? ownCharts;
  const door = trustedDoor(chartSandbox);
  const previewKeys = isolatedKeys(); // the keys of 隔离预览 this folder's runtime hands the workbench (./trusted-page.mjs)
  const base = projectBase(id);
  const folderId = bareFolderId(id);
  const states = createDocumentStates({ data });
  // A file of a registered folder mounted alone (3p, ./file-mount.mjs: `single.scope` "folder", the runtime's id its folder's,
  // `registry` that one file's view of the folder's shard): the folder's root its resources' boundary, as its folder's runtime's.
  const looseOne = Boolean(single) && single.scope !== "folder";
  const resourceRoot = looseOne ? path.join(root, "assets") : root;
  // FA4 (./loose-refused.mjs): what its page asked of the folder beside it and the fence refused, noted (never read for it); the
  // workbench told once there is one (its facts' looseBlocked: said once at the bottom and at the foot of its ···, 添加所在的文件夹).
  const nearby = looseOne ? createLooseRefused({ root, name: single.name, told: () => onTree() }) : null;
  const files = registry ?? sharedFileRegistry({ data, states, logger });
  // The lifecycle of its documents' files (3p, ./document-lifecycle.mjs: new, renamed, moved, deleted, put back): the server's
  // (projects.mjs: one for every folder, so that a move across folders and a delete's 撤销 are one module's), else its own.
  const lifecycle = givenLifecycle ?? createDocumentLifecycle({ files, states, logger });
  const settingsFile = path.join(state, SETTINGS_FILE);
  let settings = folderSettingsIn(state);
  let rules = rulesOf(root, settings);
  // 0.5.2 (④, the level's pages: levelVersion below): how many times the settings or the rules were read again (what pairs a page with
  // its subpages' folder: 同名文件夹作为子页面, the attachments' place, what the rules pass over).
  let levelSettings = 0;
  // What a migration left here, folded away by the reader (./folder-leftovers.mjs, ../migrations/leftovers.mjs; docs/folders.md
  // "What the migration left"): the paths of the list they said 收起来 to, left out where the column lists, as a format 显示的格式
  // hides is (listedAt, shownDoc), never where a file is read. A file opened by itself has none.
  const leftoversFile = path.join(state, LEFTOVERS_STATE);
  let leftovers = single ? { state: null, files: [], migrations: [] } : readLeftovers(state);
  const leftoverKey = (relative) => (process.platform === "win32" || process.platform === "darwin" ? relative.toLowerCase() : relative).normalize("NFC");
  let leftoverSet = new Set(leftovers.state === "hidden" ? leftovers.files.map(leftoverKey) : []);
  const leftover = (relative) => leftoverSet.size > 0 && typeof relative === "string" && leftoverSet.has(leftoverKey(relative));
  // ② of the file tree's plan: a Map that notes what changes in it (./folder-tree-index.mjs ListingMap), settle's word on whether a
  // batch changed what the folder lists (it compared the whole listing as JSON before and after each batch).
  const docs = new ListingMap(); // relative path (posix) -> format id
  // A3 (docs/folders.md "Opened by path"): the files opened by their path where the scan does not reach (a dot folder's,
  // node_modules', .gitignore's, the settings' exclusions; a format registered only when opened; one of no format of Gallery's,
  // sniffed text), relative path -> format id: taken in by each batch beside `docs` (take: their records "explicit", never
  // listed), each watched by itself while a page of it listens (./folder-explicit.mjs: explicitWatch).
  const explicitNow = new Map();
  // A3, the review: the files opened by their path gone from their name while a page of them listens (deleted to be written again,
  // renamed away by a backup), relative path -> { format, docId }: their records missing, their names still watched (not let go
  // with them), each taken back as the same document when a file is there again (explicitSeen); let go once no page of it listens.
  const explicitGone = new Map();
  // A3: the file id of a file opened by its path whose record is not at its path yet (followed through a rename, back at its name
  // after it was gone: the batch's reconcile puts it there), relative path -> file id, so that its watch holds through that batch.
  const explicitIds = new Map();
  let explicitWatch = null;
  let store = null;
  let watcher = null;
  let closed = false;
  // C1 (docs/folders.md "Scanning"): whether the folder's first full read is done (`ready`; `opened` before it), whether anything was
  // answered before it was (the workbench told the folder changed once it is), what stops it (close), and the turn the read's taking in
  // and a file located meanwhile (earlyTake) take one at a time.
  let scanned = false;
  let early = false;
  // ① of the file tree's plan (docs/folders.md "What a read did not reach"): the folders the reads did not reach (posix path -> why:
  // folder-scan.mjs gaps) and whether the first full read has ended (`scanned` once it is done; this too where it failed, so that the
  // column and the search no longer say it is on its way: their asking again ends). ③: they are the discovery's (./folder-discover.mjs:
  // `discovery`, the folder's read, the first or a refresh's once done: what it did not read yet, each with why, a batch's read of a
  // folder again told it: adopt, forget), never kept apart; `rootFailed`: the first read threw (its root said "io").
  let discovery = null;
  let looking = null; // the discovery of a look over the whole folder on its way (unnamed): nothing goes by it but that look
  let refreshing = null; // a refresh's discovery on its way (`discovery` the one before it until it is done: what the column says meanwhile)
  let rootFailed = false;
  let scanEnded = false;
  // How many times the gaps changed (a read that left the same ones changes nothing): the workbench told when it moves (settle).
  const gapsChanged = () => (rootFailed ? -2 : discovery ? discovery.version : -1);
  let gapsMap = new Map();
  let gapsMapAt = null;
  let gapsMapOf = null; // the discovery they are of (another's count may be the same number)
  const gapsNow = () => {
    const at = gapsChanged();
    if (at !== gapsMapAt || discovery !== gapsMapOf) {
      gapsMap = rootFailed ? new Map([["", "io"]]) : discovery ? discovery.unresolvedMap() : new Map();
      gapsMapAt = at;
      gapsMapOf = discovery;
    }
    return gapsMap;
  };
  const gapsList = () => [...gapsNow()].map(([at, reason]) => ({ path: at, reason }));
  // What of folder `dir` the reads reached: folder-scan.mjs coverageOf's, "running" while the first full read is on its way.
  const coverageAt = (dir = "") => (scanned || scanEnded ? coverageOf(gapsList(), { dir }) : { state: "running" });
  // Whether something of the folder is not read, for what counts or looks by name over all of it (docs/folders.md "Not whole, said"):
  // "reading" (its first read on its way, a level to be read again soon, or one read and not taken in yet), "gaps" (done, with folders it did not reach), null (whole).
  const unreadSaid = () => {
    if (single) return null;
    // (Asked at every level that did not read: while there are more to read, no count of them all.)
    if ((scanned || scanEnded) && !rootFailed && discovery?.openAt("") && discovery.running()) return "reading";
    const { state } = coverageAt("");
    if (state === "running" || discovery?.heldCount()) return "reading";
    if (state === "complete") return null;
    return ["running", "paused"].includes(discovery?.progress().state) ? "reading" : "gaps";
  };
  // The lifecycle's word of it in an answer (its notWhole).
  const wholeSaid = ({ partial, reading, unread, unreadCount }) => ({ ...(partial === true ? { partial } : {}), ...(reading ? { reading } : {}), ...(unread ? { unread, unreadCount } : {}) });
  // Whether a folder the reads did not reach is `dir` or below it (its row's count then the documents found so far: `partial`): the
  // discovery's count of them by folder (kept as it reads: no walk of every gap for each level).
  const gapBelow = (dir) => !rootFailed && Boolean(discovery?.openAt(dir));
  // Folders gone in a batch (`dirs`, a Set): nothing of them, nor of what is below them, is left unread.
  const ungap = (dirs) => {
    for (const dir of discovery?.forget(dirs) ?? []) levelNames.forget(dir);
  };
  // Folders of no document renamed or moved by the reader ([{ from, to }]): one listed by its name alone (a row until its level settles,
  // levelNames) would go from the column under its new name; it stays, as a folder Gallery made does. One that was no row is none after.
  const rowsKept = (folders) => {
    for (const { from, to } of folders) {
      const row = levelNames.has(from);
      ungap(new Set([from]));
      if (row && to && !shownDirs().has(to)) store.addDir(to);
    }
  };
  // What the registry's reconcile may give up nothing under (`partial`): the folders not read yet (the discovery's: those of the first
  // read part way, past its budget, that failed), the whole folder where its first read threw. ③: every reconcile's, a batch's too
  // (before, a batch's take gave up the records under a folder the last full read did not reach unless the batch read it itself).
  const unreadNow = () => (rootFailed ? [""] : discovery?.unresolved() ?? []);
  // 1.3 of the 0.5.2 file tree (docs/folders.md "Other files"): whether 全部文件 lists anything the column does not, for the column's
  // 其他文件. `extraNames`: the names of the last whole read that it lists and the column cannot (scanFolder's `extra`: a link, a name
  // the rules pass over, a file of no format scanned); `readDirs`: the folders it read, each one the column lists not (holding no
  // document it lists: an empty one, one of other files alone) another; `extraSeen`: one a batch of news found since, which stays
  // until the next whole read (a file gone does not turn it back to "no"). extrasNow() says it.
  let extraNames = 0;
  let extraSeen = false;
  let readDirs = new Set();
  const dirNotes = createChangeNotes(); // those come since (extrasNow)
  const sawDir = (dir) => {
    if (readDirs.has(dir)) return;
    readDirs.add(dir);
    dirNotes.add(dir);
  };
  // Folder read again by a batch (`read`: its scanFolder's; what was read at and below it before let go of: dropPaths): the folders it read.
  const regather = (read) => {
    for (const each of read.dirs) sawDir(each);
    if (read.extra > 0) extraSeen = true;
  };
  // 0.5.2 (添加新格式; docs/folders.md "A folder's own formats"): the files of the folder's own formats (settings.formats: the rules'
  // customOf, folder-scan.mjs readLevel's `custom`) the reads found, relative path -> the format's id. Never registered by being listed:
  // 文档 lists each one shown (its format ticked, not a migration's left file folded away, none in an assets/ folder) as a file row, opened
  // as 全部文件 opens one, and the folders holding one as its folders (shownDirs), their counts with them. `customVersion` moves as the set
  // does (a level's version: levelVersion); a whole read replaces it (takeRead), a batch's news and its reads of a folder again change it
  // path by path (settle: setCustom, dropCustoms), the levels that changes told the workbench as the tree's are.
  // 0.5.5 (docs/folders.md "Which formats show"): the pictures, PDFs, sounds and videos of the folder are of these too (the rules' customOf
  // answers their kind's id), each kind ticked until the reader unticks it; a document's attachments are none of them (`apart`:
  // folder-scan.mjs attachmentsApart, by where this folder's pasted pictures go: the settings' place, else the vault's), looked at again as
  // the folder opens, is refreshed or its settings change (attachmentsSeen). By their names alone: none is opened, none has a record.
  const customs = new Map();
  let customVersion = 0;
  let apartOf = "";
  let apart = attachmentsApart(apartOf);
  const attachmentsSeen = () => {
    const place = String(settings.attachments ?? obsidianApp(root)?.attachmentFolderPath ?? "");
    if (place === apartOf) return;
    apartOf = place;
    apart = attachmentsApart(place);
    customVersion++;
    listingChanged++;
  };
  const customShown = (relative) => {
    const format = customs.get(relative);
    return Boolean(format) && listedFormat(format) && !leftover(relative) && !(isPreview(format) ? apart(relative) : inAttachments(relative));
  };
  // What 文档 lists of them: { byDir (level -> its files, by name), kids (level -> the folders right in it holding one), below (folder ->
  // how many it holds at any depth), revision(level) (another number once its files or folders of them changed) }: a tree of their own,
  // kept as the registry's is (0.5.4: ./folder-tree-index.mjs; each change of one made it all again before), their ids their paths.
  const customTree = createTreeIndex({ listed: (own) => customShown(own.path) });
  const customNotes = createChangeNotes({ kept: () => 4 * customs.size });
  const customFeed = createTreeFeed({
    index: customTree, ids: () => customs.keys(), record: (relative) => (customs.has(relative) ? { id: relative, path: relative, format: customs.get(relative) } : null),
    sources: [customNotes], rules: () => listingChanged, many: Infinity, slice: Infinity,
  });
  const customListing = () => {
    customFeed.now();
    return customView;
  };
  const customView = {
    byDir: { get: (dir) => customTree.docsIn(dir).map((own) => ({ name: nameOf(own.path), path: own.path })).sort(byName) },
    kids: { get: (dir) => customTree.foldersIn(dir) },
    below: { get: (dir) => customTree.count(dir), has: customTree.has, get size() { return customTree.folders().size; }, keys: () => customTree.folders().keys() },
    revision: (dir) => customTree.revision(dir),
  };
  // The levels a change of custom file `relative` changes the rows of (its own, the counts above it), noted in `levels`.
  const customLevels = (relative, levels) => {
    for (let up = parentOf(relative); ; up = parentOf(up)) {
      levels?.add(up);
      if (!up) break;
    }
  };
  const setCustom = (relative, format, levels = null) => {
    if (customs.get(relative) === format) return;
    customs.set(relative, format);
    customNotes.add(relative);
    customVersion++;
    customLevels(relative, levels);
  };
  const dropCustom = (relative) => {
    customs.delete(relative);
    customNotes.add(relative);
    customVersion++;
  };
  const scanStop = new AbortController();
  let taking = Promise.resolve();
  const inTurn = (work) => {
    const run = taking.then(() => work());
    taking = run.catch(() => {});
    return run;
  };
  // A4 (docs/folders.md "All files"): the folder's 「全部文件」 levels (./folder-entries.mjs), listed when the workbench asks, those
  // listed told when they change (`onEntries(dirs)`: the news of the watcher, a settled batch's and those it leaves out by name;
  // where it watches one folder at a time, a level below a dot name watched by itself). None of a file opened by itself.
  // (0.5.2: as the watcher watches, its `watching` the tests' "linux" on Windows.)
  const watchesDirs = watchOptions.folders ?? (watchOptions.platform ?? process.platform) === "linux";
  const allFiles = single ? null : createFolderEntries({ root, tell: (dirs) => onEntries(dirs), own: watch && watchesDirs, platform: () => store?.platform ?? process.platform, ...entryLimits }); // entryLimits: the tests' (readMost, most)
  // A8 (docs/folders.md "Quick open"): the folder's files by their names (./folder-names.mjs): the documents the column lists (the tree's
  // index's, `docNames` below: 2.1 of the 0.5.2 file tree, however many, never the whole registry copied for a query), those opened by
  // their path, and for a folder whose 全部文件 the workbench has on the levels it listed and a walk of the disk by its rules; none of a
  // file opened by itself. A record of an old Gallery document, an assets/ folder's or a secret's name is none of them.
  const namedRecord = (doc) => doc.format !== "gallery-legacy" && !String(doc.path).split("/").slice(0, -1).some((part) => part.toLowerCase() === "assets") && !secretName(nameOf(doc.path));
  const docNames = createNameTable(); // doc id -> { id, path, name }: kept by the tree's index (its observer), record by record
  let namedExplicitAt = null; // the registry's structure the files opened by their path were last taken at
  let namedExplicit = [];
  const explicitNamed = () => {
    const at = store.structure();
    if (at === null || at !== namedExplicitAt) {
      namedExplicit = store.explicit().filter(namedRecord).map((doc) => ({ id: doc.id, path: doc.path, name: nameOf(doc.path) }));
      namedExplicitAt = at;
    }
    return namedExplicit;
  };
  const names = single ? null : createFolderNames({
    root,
    ready: () => Boolean(store),
    complete: () => scanned || scanEnded, // C1: the registry's files so far found while the first full read is on its way (`pending`; ①: not once it failed)
    docs: () => {
      ensureIndex(); // the index (and so the table) as the registry is now: nothing done where nothing changed
      return docNames;
    },
    registered: () => explicitNamed(),
    seen: () => allFiles, // the 全部文件 levels listed (./folder-entries.mjs `seen`)
    settings: () => settings, // the walk's rules: the folder's exclusions and whether its .gitignore files count
    fed: true, // 0.5.4: the names the folder's own reads read are given it (rescan, batchReads), the walk's only what they pass by
    // The files 文档's quick open finds besides the records (`previews`): a picture's, a PDF's, a sound's, a video's, its kind ticked
    // (0.5.5), none of a page's attachments (an assets/ folder's); and those of the folder's own formats the column lists (0.5.2).
    previewed: (file) => (Boolean(previewOf(file.name)) && listedFormat(rules.customOf(file.name)) && !attachmentsOf(file.path)) || customShown(file.path),
  });
  const listeners = new Set(); // { slug, response }
  // 0.5.2 (③ of the file tree's plan, "Linux"; docs/folders.md "Watching"): where the folder is watched one folder at a time, a level is
  // watched as it is about to be read (the discovery's, a batch's read of a folder come or renamed, a level of 全部文件's), never by a
  // walk of the watcher's own; where the system has no more watches (degraded), the levels kept are those a reader has open
  // (keptLevels): the root, the folders of the documents whose pages listen, the levels the column asked last (MOST_ASKED), 全部文件's.
  function watchBefore(dir) {
    watcher?.addDirs([dir]);
  }
  // A document a page shows (a page of it, its source view, as its stream connects): its folder and those above it watched, read or
  // not (one past the discovery's budget, one its first read has not reached yet), so that what another program writes to it is
  // told its page, as the recursive watch of Windows and macOS hears it (the review of ③'s Linux watching: an Agent's write to a
  // document open in a folder not read went unheard). Its folders above it too: one of them renamed is news of the root's watch on.
  function watchOpen(slug) {
    const file = slug && watcher ? store?.fileOf(slug) : null;
    if (!file) return;
    const relative = path.relative(root, file).split(path.sep).join("/");
    if (!relative || relative === ".." || relative.startsWith("../") || path.isAbsolute(relative)) return;
    const parts = relative.split("/").slice(0, -1);
    watcher.addDirs(parts.map((part, at) => parts.slice(0, at + 1).join("/")));
  }
  const askedLevels = new Map(); // level -> true, the last asked last
  function askedLevel(dir) {
    askedLevels.delete(dir);
    askedLevels.set(dir, true);
    if (askedLevels.size > MOST_ASKED) askedLevels.delete(askedLevels.keys().next().value);
    watcher?.keepNow(); // (degraded: watched before it is read, where the system lets it)
  }
  function keptLevels() {
    const levels = [""];
    for (const listener of listeners) {
      const file = listener.slug && store?.fileOf(listener.slug);
      if (file) levels.push(parentOf(path.relative(root, file).split(path.sep).join("/")));
    }
    levels.push(...[...askedLevels.keys()].reverse());
    if (allFiles) levels.push(...allFiles.viewed.reverse());
    return levels;
  }
  // A document's last page gone (its events closed): the scan its engine kept of what its pages saw (editor/service.mjs
  // keepScanOf, N1) forgotten `scanLeftFor` later (SCAN_LEFT_FOR; the tests' own), unless a page of it listens again by
  // then (a page loaded again, the workbench back on it: its next commit's base that very scan).
  const scansLeft = new Map(); // doc id -> its timer
  const scanLeft = (docId, lastPage = false) => {
    if (!docId || closed || [...listeners].some((listener) => listener.slug === docId)) return;
    clearTimeout(scansLeft.get(docId));
    // Leave a short grace period for a reload or a quick switch back. A large Markdown page
    // otherwise keeps its scan and worker parse long after its last pane has gone away.
    const heavy = lastPage && markdown?.heavyPage(docId);
    const timer = setTimeout(() => {
      scansLeft.delete(docId);
      if ([...listeners].some((listener) => listener.slug === docId)) return;
      engineOf(docId)?.forgetScan?.(docId);
      if (heavy) {
        markdown?.releasePage(docId);
        afterLargePage();
      }
    }, heavy ? Math.min(scanLeftFor, 4000) : scanLeftFor);
    timer.unref?.();
    scansLeft.set(docId, timer);
  };
  const told = new Map(); // doc id -> the version last told its pages
  const modules = createFileList(browserDirectories, servedModule);
  const editorStamp = () => packageStamps?.editor ?? modules.files().then(stampOf);
  const kitStamp = (asset) => packageStamps?.kit?.[asset.id] ?? stampOf([publicFileOf(asset)]);

  // The formats 文件夹设置…'s 显示哪些格式 hides (settings.hidden, MF-1; docs/folders.md "Which formats show"): a document of one
  // is not listed (the tree, its folders, 搜索文档, "@"); the registry keeps its record all the same (hidden and shown again, its
  // file id, history and favorites are as they were), and the content source serves its file (a page's data: servable, webUsing
  // never ask). A Gallery document is never hidden (shared/folders.mjs HIDEABLE_FORMATS).
  const listedFormat = (format) => !(settings.hidden ?? []).includes(format);
  // Whether record `doc` (the registry's) is listed by its format as shown and its place (not a migration's left file folded away).
  const shownDoc = (doc) => listedFormat(shownFormat(doc.id, doc.format)) && !leftover(doc.path);
  // Whether the document at `relative` (its format the listing's: `docs`) is listed: an .html by what it is shown as (one its
  // first 8 KB or its opening say is a Gallery document is listed whatever hides plain pages).
  const listedAt = (relative, format) => {
    if (leftover(relative)) return false;
    if (listedFormat(format)) return true;
    if (format !== "web-html") return false;
    const docId = store?.idOf(path.join(root, ...relative.split("/")));
    return Boolean(docId) && shownFormat(docId, store.recordOf(docId)?.format ?? format) === "gallery-html";
  };
  // ② of the file tree's plan (docs/folders.md "The tree's index"): the column's tree by parent (./folder-tree-index.mjs), made of the
  // registry's records (store.listed: present, none opened by its path) and the folders Gallery made, one taken in again only once it
  // changed, or what the column lists of the same records: the records the registry noted (store.changedSince), made.json's
  // (store.madeVersion()), the formats 文件夹设置… hides and a migration's left files folded (listingChanged), the hints (hintNotes)
  // and the detections (detection.changedSince) an .html is shown by. Every level of the column, its folders' counts, the
  // folders it lists (shownDirs: those a route checks a folder by, the first full read done or not), 移动到…'s pages and order and
  // 新建's anchors are read from it: a level costs its own rows, never the folder's whole registry (a level of ten documents in a
  // folder of 160,000 copied every record and counted every folder, each time). Its folders are those holding a document it lists
  // (one of a format the settings hide is none: a folder of them alone is not listed, MF-1), and those Gallery made (新建文件夹, stage
  // P4b); before, the folders were the read's listing's (shownFolders) and the documents the records': a record a read that did not
  // reach its folder kept (① of the plan, a partial read) was a row without its folder's.
  // 2.1: what the column lists by name kept beside it (`docNames`, quick open's documents), as each record comes in and goes.
  const treeIndex = createTreeIndex({
    listedPath, parentOf, listed: (doc) => shownDoc(doc), shown: (doc) => shownFormat(doc.id, doc.format),
    observer: {
      added: (doc) => { if (namedRecord(doc)) docNames.set(doc.id, { ...(doc.light ? {} : { id: doc.id }), path: doc.path, name: nameOf(doc.path) }); }, // (one with no record found by its path, as the walk's files)
      removed: (doc) => { docNames.delete(doc.id); },
    },
    instead: (doc) => (store.light?.any && !doc.light ? lightId(doc.path) : null),
  });
  let listingChanged = 0; // what the column lists of the same records changed (settings.hidden, the left files folded)
  const awayIds = new Set(); // the documents whose file is not where it was, where it went not known yet (isAway): no rows till then
  const awayNotes = createChangeNotes();
  const hintNotes = createChangeNotes(); // the files whose hint says otherwise than before whether they are Gallery documents (`hints` below)
  let toldAt = 0; // the index's version as the workbench was last told (onTree below)
  // 0.5.4 (./folder-tree-feed.mjs): only the records that changed taken in, each where it changed noted; what is many (the first making,
  // a first read's, a format hidden) a piece at a time, the index answering meanwhile. ensureIndex(): the index as of now, but for such;
  // treeFeed.settled(): all of it in (who goes on from it: take, a change of the settings); treeFeed.made(): made. The files with no record
  // (./folder-light.mjs) are of it as the records are, by notes of their own.
  const treeFeed = createTreeFeed({
    index: treeIndex, ids: () => store.ids(), record: (docId) => (awayIds.has(docId) ? null : store.listed(docId)), madeDirs: () => store.madeDirs(), madeVersion: () => store.madeVersion(),
    sources: [
      { get version() { return store.structure(); }, since: (version) => store.changedSince(version) },
      { get version() { return store.light?.version ?? 0; }, since: (version) => store.light.since(version) },
      awayNotes, hintNotes, { get version() { return detection.version; }, since: (version) => detection.changedSince(version) },
    ],
    rules: () => listingChanged,
    tell: () => { if (!closed && (scanned || early) && treeIndex.dirsSince(toldAt)?.size !== 0) onTree([], []); },
    warn: (error) => logger.warn?.(`[gallery] ${root}: the column's tree: ${error.message}`),
  });
  const ensureIndex = () => (store ? treeFeed.now() : treeIndex);
  // The folders the column lists (a set's has, size and iteration): the index's, and those holding a file of the folder's own formats it
  // lists (0.5.2, customListing).
  const listedDirs = () => {
    const folders = ensureIndex().folders();
    return customListing().below.size ? dirsOfBoth : folders;
  };
  /** The folders right in level `dir` that the column lists: the index's, and those holding only such files (a folder of pictures, 0.5.5). */
  const columnFolders = (dir) => [...new Set([...ensureIndex().foldersIn(dir), ...(customListing().kids.get(dir) ?? [])])];
  const dirsOfBoth = {
    has: (dir) => treeIndex.has(dir) || customTree.has(dir),
    get size() { return [...this].length; },
    *[Symbol.iterator]() {
      yield* treeIndex.folders();
      for (const dir of customTree.folders()) if (!treeIndex.has(dir)) yield dir;
    },
  };
  // 0.5.4 (docs/folders.md "A level from its names"; ./folder-level-names.mjs): the rows a level has before the registry has its files,
  // while the folder is read: its files by their names, its folders before it is known what they hold. With them, shownDirs: every
  // folder that is a row now (what a route checks a folder by: a new document in one, a rename, a move, a delete).
  const emptyFile = path.join(state, "empty.json"); // the folders the last whole read found nothing in, of the levels the column read
  const levelNames = createLevelNames({
    discovery: () => (single ? null : discovery),
    lists: (relative, format) => listedAt(relative, format),
    holds: (dir) => listedDirs().has(dir),
    tell: (dirs) => { if (!closed) onTree([], dirs); },
    remember: {
      folders: () => (scanned ? readDirs : null),
      save: (map) => void store.write(emptyFile, JSON.stringify({ version: 1, dirs: Object.fromEntries([...map].map(([dir, kids]) => [dir, [...kids]])) })).catch((error) => logger.warn?.(`[gallery] ${root}: empty.json not written: ${error.message}`)),
    },
  });
  const shownDirs = () => levelNames.over(listedDirs());
  // The levels of the column a change since index version `since` touched (the index's, and the folders of the listing's paths
  // `listed` changed: a document of a format it hides; `more` besides), for onTree's `dirs`; null (every level) where either was let go.
  const dirsSince = (since, listed, more = []) => {
    const dirs = treeIndex.dirsSince(since);
    if (!dirs || !listed) return null;
    for (const relative of listed) dirs.add(parentOf(relative));
    for (const dir of more) dirs.add(dir);
    return dirs.size ? [...dirs] : null;
  };
  // ② (its review): every word to the workbench (onTree) names, besides its own levels, those of each change the index took in since
  // the last word (`toldAt`, the index's version then): a change of the records no word told (another folder's runtime took a file of
  // this one across, a command of another process moved one: the registry changed before this folder's batch, whose ensureIndex took
  // it in before it began, and the batch named only the folder of the path it heard) is named by the next word, so that no level the
  // workbench read stays as it was (the review's repro: the root's rows of a folder gone and one come, told "x/y" and "z" alone). A
  // word naming none reads every level. `toldAt` starts at the index's first making (ensureIndex): every answer is the index's.
  const tellTree = onTree;
  onTree = (moved = [], dirs = null) => {
    let named = dirs;
    if (named) {
      ensureIndex();
      const behind = treeIndex.dirsSince(toldAt);
      named = behind ? [...new Set([...named, ...behind])] : null;
    }
    toldAt = treeIndex.version;
    tellTree(moved, named);
  };
  // 1.3: `extras` of the column's first level: "yes" where 全部文件 lists something the column does not (a file of no format, a link, a dot
  // name, a folder holding no document it lists, a document of a hidden format); "no" where it lists nothing more and every folder was read;
  // "unknown" where it cannot be told yet (the first read on its way, or a folder not read: gaps) and nothing was found. A folder the
  // column draws under its page (the page's subpages) holds a document it lists, so it is no folder of the other kind.
  const extrasNow = () => {
    if (single) return undefined;
    if (!scanned) return "unknown";
    if (extraSeen || extraNames > 0) return "yes";
    listedDirs(); // (the trees as they are now)
    if (extras.any()) return "yes";
    return gapsNow().size ? "unknown" : "no";
  };
  // What it goes by of what was read (./folder-extras.mjs), what may have become such a thing since none was found (`extrasAt`) told by the
  // notes of each: a document of a hidden format; a file of a format of its own unticked (0.5.2); a folder read that the column lists not.
  let extrasAt = {};
  const hidesAny = () => (settings.hidden ?? []).length > 0;
  const extras = createExtras({
    kinds: [
      {
        all: () => (hidesAny() ? docs.keys() : []),
        is: (relative) => hidesAny() && docs.has(relative) && !listedAt(relative, docs.get(relative)),
        since: () => {
          if (!hidesAny()) return [];
          const changed = extrasAt.rule === listingChanged ? docs.changedSince(extrasAt.docs) : null;
          const seen = changed && htmlsSince(extrasAt);
          return seen && [...changed, ...[...pathsOf(seen)].filter(Boolean)];
        },
      },
      { all: () => customs.keys(), is: (relative) => customs.has(relative) && !customShown(relative), since: () => (extrasAt.rule === listingChanged ? customNotes.since(extrasAt.customs) : null) },
      {
        all: () => readDirs,
        is: (dir) => !treeIndex.has(dir) && !customTree.has(dir) && readDirs.has(dir),
        since: () => {
          const each = [dirNotes.since(extrasAt.dirs), treeIndex.dirsSince(extrasAt.tree), customTree.dirsSince(extrasAt.own)];
          return each.every(Boolean) ? each.flatMap((dirs) => [...dirs]) : null;
        },
      },
    ],
    none: () => {
      extrasAt = { rule: listingChanged, docs: docs.version, customs: customNotes.version, dirs: dirNotes.version, tree: treeIndex.version, own: customTree.version, ...htmlsAt() };
      docs.keep(docs.version, "extras");
    },
  });
  // The records what is known of changed since `before` (htmlsAt's of then), the .html files' among them: their ids (Sets of them), or null:
  // any of them may have (the notes let go). pathsOf: the paths of those that are .html files, one after another, null for each other.
  const htmlsAt = () => ({ records: store.structure(), hints: hintNotes.version, found: detection.version });
  const htmlsSince = (before) => {
    if (before.records === null) return null;
    const each = [store.changedSince(before.records), hintNotes.since(before.hints), detection.changedSince(before.found)];
    return each.every(Boolean) ? each : null;
  };
  function* pathsOf(sets) {
    for (const ids of sets) for (const docId of ids) {
      const record = files.get(docId);
      yield record?.folderId === folderId && /\.html?$/i.test(record.relativePath) ? record.relativePath : null;
    }
  }
  // 1.3: news of a path the rules pass over (a dot name, a build folder, a .gitignore'd or excluded path), which 全部文件 lists where
  // something is there: found so, the column's extras are "yes" (the batch's own: settle; the watcher's, left out by name: noticeExtra).
  const sawExtra = async (relative) => {
    if (extraSeen || extraNames > 0 || isWriteTemp(nameOf(relative))) return; // (a write of Gallery's own leaves a temp file a moment: no other file)
    const found = await fs.lstat(path.join(root, ...relative.split("/"))).catch(() => null);
    if (found) extraSeen = true;
  };
  const noticeExtra = (relative) => {
    if (single || closed || !scanned || extraSeen || extraNames > 0) return;
    void sawExtra(relative).then(() => { if (extraSeen && !closed) onTree(); });
  };
  // A3: whether the file at `relative` (one opened by its path) is there still as one: a file, no link, reached from the root
  // through plain folders alone (document-writes.mjs reachedPlainly: a folder of its path swapped for a junction out is none). UNSAID
  // where the disk does not say now.
  const explicitThere = async (relative) => {
    const target = path.join(root, ...relative.split("/"));
    const stat = await lookAt(target);
    if (stat === UNSAID) return UNSAID;
    return Boolean(stat?.isFile()) && (await reachedPlainly(root, target, { platform: store?.platform ?? process.platform, unsaid: UNSAID }).catch(() => UNSAID));
  };
  // A3: the files opened by their path (explicitNow) as a batch takes them in beside what the scan lists: each looked at again
  // when the folder is read whole or its path is in the batch (`touched`): one gone (or no file there now, or reached through a
  // link) none of them any more (explicitGone while a page of it listens), one gone before there again (explicitSeen); one the scan
  // lists now (`docs` has it: the settings changed, a rename made it a listed one) none of them either. One not said now as it was, in `unsaid`.
  const explicitPresent = async (touched, full, unsaid) => {
    for (const relative of [...explicitNow.keys(), ...explicitGone.keys()]) {
      if (docs.has(relative)) {
        explicitNow.delete(relative);
        explicitGone.delete(relative);
      } else if ((full || touched.has(relative)) && (await explicitSeen(relative)) === UNSAID) unsaid.add(relative);
    }
    syncExplicitWatch();
    return explicitNow;
  };
  // A3: file `relative` opened by its path looked at again. One gone (no plain file there now) leaves explicitNow (its record made
  // missing by the batch) for explicitGone while its record is known (still watched while a page of it listens); one there again at
  // its name goes back to explicitNow (the batch takes it in as a file come back: its record found again, the same file id).
  // Resolves to explicitThere's answer (undefined for a file of neither); UNSAID: it is left as it was.
  const explicitSeen = async (relative) => {
    if (!explicitNow.has(relative) && !explicitGone.has(relative)) return undefined;
    const there = await explicitThere(relative);
    if (there === UNSAID) return UNSAID;
    if (explicitNow.has(relative)) {
      if (there) return true;
      const docId = store?.idOf(path.join(root, ...relative.split("/")));
      if (docId) explicitGone.set(relative, { format: explicitNow.get(relative), docId });
      explicitNow.delete(relative);
    } else if (explicitGone.has(relative) && there) {
      explicitNow.set(relative, explicitGone.get(relative).format);
      explicitIds.set(relative, explicitGone.get(relative).docId);
      explicitGone.delete(relative);
    }
    return there;
  };
  // A3: the files opened by their path that a page listens to now, watched by themselves (./folder-explicit.mjs); the rest let go
  // (a page closed: its watch with it; the runtime closed, the server's idle reclaim: every one, close below).
  // One gone is let go once no page of it listens, or once its record is found at another path (a move the folder's watcher heard).
  const syncExplicitWatch = () => {
    if (!explicitWatch || !store) return;
    const open = new Set([...listeners].map((listener) => listener.slug).filter(Boolean));
    for (const [relative, { docId }] of [...explicitGone]) {
      const record = store.recordOf(docId);
      if (!open.has(docId) || !record || (!record.gone && record.path !== relative)) explicitGone.delete(relative);
    }
    const idAt = (relative) => store.idOf(path.join(root, ...relative.split("/"))) ?? explicitIds.get(relative);
    explicitWatch.set([...[...explicitNow.keys()].filter((relative) => open.has(idAt(relative))), ...explicitGone.keys()]);
  };
  // A3: a file opened by its path renamed in its folder (./folder-explicit.mjs: the same inode at another name) to a name of its
  // format (explicitFollows): known there from now on, its format as it was (an .html's as found), both names news, so that the batch
  // follows its record by its inode. A rename to a name of another format or none (a backup's plan.md.bak) is told as gone instead:
  // the document stays at its name, taken back when a file is there again (the review of A3).
  const explicitFollows = (from, to) => {
    const was = formatOf(from)?.id;
    return Boolean(was) && formatOf(to)?.id === was;
  };
  const explicitMoved = (from, to) => {
    const format = explicitNow.get(from);
    const docId = store?.idOf(path.join(root, ...from.split("/")));
    explicitNow.delete(from);
    if (format !== undefined) explicitNow.set(to, format);
    if (format !== undefined && docId) explicitIds.set(to, docId);
    news(from);
    news(to);
  };
  // What the folder lists now taken in by the FileRegistry (store.reconcile: each file told by its evidence, a file moved
  // outside followed, one gone kept "missing"), the icons of folders renamed outside along (followDirs). `touched`: the paths
  // a watcher's batch named (their evidence looked at again); `full`: the folder read whole (every file's evidence looked at
  // again: one changed while Gallery was not running is known as it is now); `partial`: the subfolders a scan did not read
  // whole (none of their documents given up), with those the folder's discovery has not read (unreadNow: whatever the caller says).
  // ③: `listing` what the folder lists (`docs`; the first read's part way, what it found so far), `defer` the registry's (a file that
  // may be a record kept for a folder not read yet left for later: ./file-registry.mjs reconcile), whoever takes while the folder is
  // being read (`reading`). Nothing is taken while the root is
  // another folder than the one registered
  // (its identity: the folder renamed away and another made at its path, a fresh clone): the column says so and asks
  // (src/shared/folders.mjs rootReplaced; the server makes no runtime of such a folder, this one stops taking).
  // `unsaid`: the paths the caller could not look at (the disk says nothing of them now: ../shared/there.mjs); those and what the registry
  // could not tell for one are looked at again a little later (askedAgain).
  // Resolves to the documents moved: [{ docId, from, to }].
  let replacedSaid = false;
  // Paths gone whose files may be told at another place a moment later (docs/folders.md "Bursts"): in a batch that did not read whole what came
  // in it (`cut`), or while the folder is still to be looked over for names the watch lost. Each with when it was told gone: { at, cut }.
  // Until all that was read, or looked at (goneDue), no record at or below one is given up (take's `partial`), and no file come that may be one
  // of theirs has a record made (`defer`): then both sides are told in one round (absorbNow), none by half of it.
  const goneLater = new Map();
  const deciding = new Set(); // those a take is telling now: of goneLater no more, their records not where they belong until it is done
  // The names told of meanwhile at or below one gone in a batch cut so: another file may be at a document's place there (a folder set aside, a
  // new one unpacked by its name), and it is the document's only once that one's own is found nowhere. Told again after.
  const toldLater = new Set();
  const goneDue = () => (reading() ? [] : [...goneLater].filter(([, { at }]) => at <= allSeen || !far.waits).map(([relative]) => relative));
  const cutNow = (paths = goneLater.keys()) => new Set([...paths].filter((relative) => goneLater.get(relative)?.cut));
  let goneWaits = false;
  const goneAgain = () => {
    if (goneWaits) return;
    goneWaits = true;
    void (async () => {
      while (!closed && goneLater.size) {
        const run = discovery;
        await run?.settled();
        if (!closed && !refreshing && goneDue().length) await absorb(run);
        if (goneLater.size) await new Promise((resolve) => setTimeout(resolve, GONE_ASKED).unref());
      }
    })().catch(warned).finally(() => { goneWaits = false; });
  };
  // Whether document `docId` is one of those: its file at another place, it may be, in a moment. Nobody is told meanwhile that it is gone, and a
  // write of it waits (the engines' `away`).
  const isAway = (docId) => {
    const record = goneLater.size || deciding.size ? store?.recordOf(docId) : null;
    return Boolean(record && !record.gone && !docs.has(record.path) && (withinAny(record.path, goneLater) || withinAny(record.path, deciding)));
  };
  // Those out of the column's tree (awayIds), as goneLater and the listing are now.
  const rowless = (docId) => isAway(docId) && !toldLater.has(store.recordOf(docId).path); // (another file at its place: a row all the same)
  const syncAway = () => {
    for (const docId of awayIds) if (!rowless(docId)) {
      awayIds.delete(docId);
      awayNotes.add(docId);
    }
    const hide = ({ fileId }) => {
      if (awayIds.has(fileId) || !rowless(fileId)) return;
      awayIds.add(fileId);
      awayNotes.add(fileId);
    };
    const folders = new Set();
    for (const [relative, said] of goneLater) {
      if (said.hidden) continue;
      said.hidden = true;
      const record = files.at(folderId, relative);
      if (record) hide(record);
      else folders.add(relative);
    }
    if (folders.size) for (const record of files.records(folderId, (each) => each.state === "present" && withinAny(each.relativePath, folders))) hide(record);
  };
  // A folder to be read that is not there (renamed or deleted while the one it is in is read, the watch's word of it lost or still on its way):
  // news of it, of the highest one above it that is not there either, so that nothing below is asked for one by one.
  const wentAway = new Set();
  let awayAsked = null;
  const goneAt = (dir) => {
    if (closed || !scanned) return;
    wentAway.add(dir);
    awayAsked ??= (async () => {
      const gone = async (relative) => (await lookAt(path.join(root, ...relative.split("/")))) === null;
      const said = new Set();
      while (!closed && wentAway.size) {
        const [dir] = wentAway;
        wentAway.delete(dir);
        if (withinAny(dir, said) || !(await gone(dir))) continue;
        let top = dir;
        while (parentOf(top) && (await gone(parentOf(top)))) top = parentOf(top);
        said.add(top);
        if (!pending.has(top)) news(top);
      }
    })().catch(warned).finally(() => { awayAsked = null; });
  };
  const tellLater = () => {
    const those = [...toldLater];
    toldLater.clear();
    if (!closed) for (const relative of those) news(relative);
  };
  const takes = new Set(); // the reconciles of the folder's listing on their way (useFiles waits for what one says)
  const openLost = new Set(); // the documents a page shows whose file the takes since found gone: told by who found it by looking (none by its name)
  let leftOut = []; // the files the last take left out for now (`defer`): levelNames.taken's
  const askedAgain = createUnsaid({ again: (paths) => { for (const relative of paths) news(relative); }, after: unsaidAfter });
  // What of it is at or below one of `paths` still, once it was looked at once more (the lifecycle's waitingAt, before it changes one of them).
  // Nor may one of a folder gone, or renamed by another program, whose place is not told yet (goneLater), nor one that holds such a folder:
  // the records still at the old place would go with it (into Gallery's trash, their files alive elsewhere).
  const stillWaiting = async (paths) => {
    const gone = goneLater.size ? paths.filter((relative) => withinAny(relative, goneLater) && !docs.has(relative) && !readDirs.has(relative)) : [];
    if (gone.length) return gone;
    const below = [...goneLater].filter(([each, { cut }]) => !docs.has(each) && paths.some((relative) => (each === relative ? cut : underKey(each, relative)))).map(([each]) => each);
    if (below.length) return below;
    const still = () => askedAgain.asked().filter((each) => paths.some((relative) => underKey(each, relative)));
    if (!still().length) return [];
    await (settling = settling.then(() => settle(new Set(askedAgain.asked()))).catch((error) => logger.warn?.(`[gallery] ${root}: ${error.message}`)));
    return still();
  };
  // Whether the folder is still being read, or a level of it is to be read again soon: a file told now may be a record's whose old place no
  // read has reached (another program moved it while Gallery was not running), left out until then by any take, whoever asks for it.
  const reading = () => ["running", "paused"].includes(discovery?.progress().state);
  // What was left out so is taken as it is once nothing more is read (absorb: a level that failed last, or the budget spent, hands nothing over).
  let later = null;
  const takenLater = () => {
    const run = discovery;
    if (!run || later === run) return;
    later = run;
    void run.settled().then(() => { if (later === run) later = null; leftTaken(run); });
  };
  const leftTaken = (run) => { if (!closed && run === discovery && scanned && !refreshing && leftOut.length && !reading() && !goneLater.size) void absorb(run); };
  const take = async (touched = new Set(), { full = false, partial = [], listing = docs, defer = reading() || goneLater.size > 0, unsaid = new Set() } = {}) => {
    const began = Date.now();
    if (rootReplaced(folderEntry(id))) {
      if (!replacedSaid) {
        logger.warn?.(`[gallery] ${root} is another folder now than the one added: nothing of it taken until it is added again or joined back`);
        onReplaced();
      }
      replacedSaid = true;
      return [];
    }
    replacedSaid = false;
    // An .html Gallery knows (it made it, or it was opened): listed as it was found (gallery-html or web-html), whatever its
    // name says; its detection made stale by a watcher's news of it (a hint until it is opened again: ./html-detect.mjs).
    const explicit = await explicitPresent(touched, full, unsaid);
    const htmls = htmlsLeft(listing, touched);
    const breath = breather();
    for (const [map, those] of [[listing, htmls.these], [explicit, explicit.keys()]]) for (const relative of those) {
      if (breath.due()) await breath.taken();
      const format = map.get(relative);
      if (format !== "web-html" && format !== "gallery-html") continue;
      const id = files.at(folderId, relative)?.fileId;
      if (!id) continue;
      // Gallery's own write of a plain page's words, told by the watcher after it (rememberWritten), stays sure while the file
      // holds the very bytes written (MF-5b's review, its seventh); any other news makes it stale, a file of the same size and
      // time too (the recheck's eighth: another program's Gallery document of the page's size, its old time put back).
      if (touched.has(relative)) {
        const file = path.join(root, ...relative.split("/"));
        const written = detection.ownWrite(id, await fs.stat(file).catch(() => null));
        const bytes = written ? await fs.readFile(file).catch(() => null) : null;
        if (!bytes || `h:${versionOf(bytes)}` !== written) detection.stale(id);
      }
      // The detection known (a hint while stale), else the format its record says it was last found as (a cache cleared, a
      // file of another runtime's day: never its name's guess over a Gallery document found so, F2 M1).
      const recorded = files.get(id)?.format;
      const known = detection.formatOf(id) ?? (recorded === "gallery-html" || recorded === "web-html" ? recorded : null);
      if (known && known !== format) map.set(relative, known);
    }
    await store.light?.ready(listing, breath);
    const cut = cutNow();
    if (cut.size) await placesOf(cut, listing);
    const unread = [...unreadNow(), ...goneLater.keys()];
    // 0.5.4 (./folder-light.mjs): in a folder of very many files, those given a record only once they are used parted from the rest.
    const { present, ...parted } = store.light?.part(listing, touched) ?? { present: listing };
    const openNow = [...new Set([...listeners].map((listener) => listener.slug))].filter((docId) => store.recordOf(docId)?.gone === undefined);
    const taken = store.reconcile(present, { touched, full, partial: unread.length ? [...partial, ...unread] : partial, readOf: contentOf, explicit, defer, unsaid, ...parted });
    takes.add(taken);
    const done = await taken.finally(() => takes.delete(taken));
    for (const docId of openNow) if (store.recordOf(docId)?.gone) openLost.add(docId);
    if (!done.skipped) {
      if (!closed) askedAgain.told(done.unsaid, full ? null : touched, done.silent);
      for (const relative of done.nowhere) if (!store.idOf(path.join(root, ...relative.split("/")))) listing.delete(relative); // (a level read before it went)
      store.light?.given(done.claimed, done.known, { part: defer, whole: full && !rest });
      if (!rest && (full || (scanned && watched()))) await store.light?.saw(began, full).catch((error) => logger.warn?.(`[gallery] ${root}: ${error.message}`));
    }
    leftOut = (done.deferred ?? []).map((relative) => [relative, listing.get(relative)]);
    if (defer && leftOut.length) takenLater();
    // A3: the files opened by their path watched as their records stand now (one come back, or followed through a rename, is at its
    // path from here: explicitIds no longer needed for it).
    for (const relative of [...explicitIds.keys()]) if (!explicitNow.has(relative) || store.idOf(path.join(root, ...relative.split("/")))) explicitIds.delete(relative);
    if (explicit.size || explicitGone.size) syncExplicitWatch();
    await hintAll(listing, touched, htmls.after());
    // A file Gallery knows moved outside: its format along.
    for (const { docId, to } of done.moved) {
      const known = detection.formatOf(docId);
      const map = explicitNow.has(to) ? explicitNow : listing;
      if (known && /\.html?$/i.test(to) && map.get(to) !== known) {
        map.set(to, known);
        await files.update(docId, { format: known }).catch(() => {});
      }
    }
    await followDirs(done);
    await store.save().catch((error) => logger.warn?.(`[gallery] ${root}: made.json not written: ${error.message}`));
    syncAway();
    await treeFeed.settled(); // (the column's tree as the records are now, before who goes on from here answers by it)
    return done.moved;
  };
  // The files of `listing` a take has to look at for its .html ones: all of them the first time, then those the listing changed since the
  // last take of it, those of the batch (`touched`), and the .html files whose records or detections changed (0.5.4: every file of the
  // folder at each batch before). `these` before the reconcile, `after()` after it: those it made a record of too, and once it is gone
  // through the take is the listing's last (one cut short is none: the next looks at the same again).
  // listing -> { at (its version as its last take ended), records, hints, found (as it began, but the records: after its reconcile), left (the
  // files to look at all the same: those the listing changed meanwhile, those whose record said another format then) }
  const htmlsTaken = new WeakMap();
  const htmlsLeft = (listing, touched) => {
    const before = htmlsTaken.get(listing);
    const began = listing.version;
    const now = htmlsAt();
    const changed = before && listing.changedSince(before.at);
    const known = changed && htmlsSince(before);
    const these = function* () {
      if (!known) return yield* listing.keys();
      yield* changed;
      yield* touched;
      yield* before.left;
      yield* pathsOf(known);
    };
    const after = function* () {
      const records = store.structure();
      const made = known && htmlsSince(now);
      const left = [];
      if (made) yield* these();
      for (const relative of made ? pathsOf(made) : listing.keys()) {
        const format = listing.get(relative);
        if ((format === "web-html" || format === "gallery-html") && (files.at(folderId, relative)?.format ?? format) !== format) left.push(relative);
        yield relative;
      }
      const meanwhile = listing.changedSince(began);
      if (meanwhile) htmlsTaken.set(listing, { ...now, at: listing.version, records, left: [...left, ...meanwhile] });
      else htmlsTaken.delete(listing);
      listing.keep(listing.version, "htmls");
    };
    return { these: these(), after };
  };
  // A pass over many, the server given its turn every few milliseconds of it.
  const breather = () => {
    let until = performance.now() + TREE_SLICE;
    let asked = 0;
    return {
      due: () => ++asked % 32 === 0 && performance.now() >= until,
      taken: async () => {
        await new Promise((resolve) => setImmediate(resolve));
        until = performance.now() + TREE_SLICE;
      },
    };
  };
  // A file's content evidence as reconcile asks for it (its hash, an HTML file's Native ID), of a file Gallery reads (2 MB at most; none
  // only in the cloud: reading it would download it); UNSAID where the disk does not let it be read now (another program holds it).
  const contentOf = async (relative) => {
    const file = path.join(root, ...relative.split("/"));
    const stat = await lookAt(file, { follow: true });
    if (stat === UNSAID) return UNSAID;
    if (!stat || placeholderStat(stat) || stat.size > (/\.html?$/i.test(relative) ? GALLERY_READ_LIMIT : FOLDER_READ_LIMIT)) return null;
    const bytes = await fs.readFile(file).catch((error) => (saysGone(error) ? null : UNSAID));
    return bytes === UNSAID ? UNSAID : bytes ? contentEvidence(bytes, relative) : null;
  };
  // C1: `first`, the read the runtime starts with: its taking in done in the turn a file located meanwhile takes (inTurn), stopped by close().
  // ③ (docs/folders.md "Scanning"): read by a discovery (./folder-discover.mjs: the root, its first-level folders in turn, each breadth
  // first, through the server's gate; a level asked for first), the first one taken in part way as it reads (startMidway), a refresh's
  // as it was before (once done: `discovery` meanwhile the one before it, what the column says of what was not read).
  // A folder's rename, move or delete asked for while the first is on its way (`hurry`; docs/folders.md "A folder never read"): that read ends
  // with what it has read so far, taken in as one that stopped is (nothing under a folder it has not read given up), and goes on behind it
  // (absorbSoon), so that nobody waits for a hundred thousand other folders.
  let hurry = () => {};
  const cutShort = new Promise((resolve) => { hurry = resolve; });
  let rest = null; // that first read's discovery, while what it had not read is still on its way
  const hurried = () => {
    if (!scanned && !scanEnded) setTimeout(hurry, hurryAfter).unref?.();
    return ready;
  };
  const rescan = async ({ first = false } = {}) => {
    if (single) {
      // A file opened by itself: that one, when it is there (its format the one Gallery knows it by: made, or opened).
      docs.clear();
      const here = await lookAt(path.join(root, single.name), { follow: true });
      if (here === UNSAID || here?.isFile()) docs.set(single.name, files.get(single.fileId)?.format ?? "web-html");
      return take(new Set(), { full: true, unsaid: new Set(here === UNSAID ? [single.name] : []) });
    }
    const began = Date.now();
    looking?.close();
    looking = null;
    for (const pace of [near, far]) pace.answered();
    rules = rulesOf(root, settings);
    levelSettings++;
    names?.reading(); // 2.1: the walk of the names read again whole once asked (the settings, a .gitignore changed: its rules made again)
    const runRules = rules;
    const got = { files: new ListingMap(), dirs: new Set(), extra: 0, custom: new Map() };
    const run = createDiscovery({ root, rules: runRules, read: (dir, options) => { watchBefore(dir); return readWith(root, dir, runRules, options); }, gate, key: id, budget, signal: scanStop.signal, onLevel: (dir, user, level) => { names?.given(dir, level); levelRead(run, dir, level, user); if (!first && run.heldCount() >= COLLECT_LEVELS) gather(run, got); }, onGone: goneAt, onChange: () => { if (run === discovery) { levelNames.changed(); leftTaken(run); if (scanned && unreadSaid() !== "reading") linksTold([], true); } } });
    if (first) discovery = run;
    else {
      refreshing?.close();
      refreshing = run;
    }
    const midway = first ? startMidway(run, got) : null;
    await (first ? Promise.race([run.settled(), cutShort]) : run.settled());
    if (scanStop.signal.aborted || closed || (!first && refreshing !== run)) {
      midway?.stop();
      if (!first && refreshing === run) refreshing = null;
      run.close();
      return [];
    }
    names?.readWhole();
    allSeen = began;
    if (first && run.running()) {
      rest = run;
      void run.settled().then(() => restRead(run));
    }
    return first ? inTurn(() => { midway.stop(); return takeRun(run, got, first); }) : takeRun(run, got, first);
  };
  // The rest of a first read cut short is read: the folder taken in as at the end of any first read (absorbNow: a file with no record of its
  // own that is, after all, a document's kept under a folder read since; how large the folder is), and its watch taken up again.
  const restRead = async (run) => {
    await ready.catch(() => {});
    if (!closed && rest === run) await absorb(run).catch(() => {}); // (said there)
    if (rest === run) rest = null; // (a refresh read all of it since)
    void listenAgain();
  };
  // A whole read over: the folder's watch, where it was let go for it (./folder-watch.mjs resume: a large folder nobody had read for an hour,
  // on Windows), is there again, and what changed meanwhile was not heard: the documents open looked at once it hears, then the whole folder.
  const listenAgain = async () => {
    if (closed || !watcher?.resume()) return;
    await watcher.listening();
    if (closed) return;
    const open = new Set([...listeners].map((listener) => store.recordOf(listener.slug)?.path).filter(Boolean));
    if (open.size) settling = settling.then(() => settle(open)).catch((error) => logger.warn?.(`[gallery] ${root}: ${error.message}`));
    unnamed();
  };
  // ③: what discovery `run` read since it last gave it out, put in `got` (its whole read's documents, folders, other names), COLLECT_LEVELS
  // levels of it, or all of them a piece at a time (collect: resolves to how many files they list).
  const gather = (run, got) => {
    const batch = run.drain(COLLECT_LEVELS);
    for (const [relative, format] of batch.files) got.files.set(relative, format);
    for (const dir of batch.dirs) got.dirs.add(dir);
    for (const [relative, format] of batch.custom ?? []) got.custom.set(relative, format);
    got.extra += batch.extra;
    return batch.files.length;
  };
  const collect = async (run, got) => {
    const breath = breather();
    let files = 0;
    while (run.heldCount()) {
      files += gather(run, got);
      await breath.taken();
    }
    return files;
  };
  // ③: the whole of discovery `run`'s read taken in (takeRead), it the folder's discovery from now (what the column says it did not read).
  const takeRun = async (run, got, first) => {
    if (closed) return [];
    await collect(run, got);
    if (closed) return [];
    if (run !== discovery) {
      const before = discovery;
      discovery = run;
      before?.close();
    }
    if (refreshing === run) refreshing = null;
    rootFailed = false;
    await store.light?.ended(got.files.size, !run.unresolved().length).catch((error) => logger.warn?.(`[gallery] ${root}: ${error.message}`));
    const moved = await takeRead({ docs: got.files, extra: got.extra, dirs: got.dirs, custom: got.custom });
    await breather().taken();
    if (closed) return moved;
    // A refresh that read a folder whose first read threw: read whole now.
    if (!first && !scanned) scanned = scanEnded = true;
    levelNames.taken(leftOut);
    if (!first) levelNames.whole(); // (the first read's: once it is done, `ready`)
    return moved;
  };
  // ③: a level discovery `run` read (`level`: readLevel's), its names known at once (0.5.4: levelNames; its files of the folder's own
  // formats, which no registry has, listed from now on). The first read's: taken in part way (startMidway); once it is done, a
  // level read since (one asked for, past the budget; one read again after it was busy) taken in by the batches' turn (absorb).
  const midways = new Map(); // discovery -> its startMidway's
  const levelRead = (run, dir, level, user = true) => {
    if (closed || run !== discovery) return;
    for (const [relative, format] of level.custom ?? []) setCustom(relative, format);
    levelNames.read(dir, level);
    const midway = midways.get(run);
    if (midway) midway.kick();
    else if (scanned && !refreshing) absorbSoon(run, user);
  };
  // One asked for, or the last: now. The background's of a first read cut short (hurry): as the midway takes are, a while apart.
  const absorbed = { end: 0, cost: 0, timer: null };
  const absorbSoon = (run, user) => {
    if (user || !run.running()) {
      clearTimeout(absorbed.timer);
      absorbed.timer = null;
      return void absorb(run);
    }
    if (absorbed.timer || absorbing) return;
    absorbed.timer = setTimeout(() => {
      absorbed.timer = null;
      if (!closed) void absorb(run);
    }, Math.max(0, absorbed.end + Math.max(midwayPace.gap ?? MIDWAY_GAP, (midwayPace.times ?? MIDWAY_TIMES) * absorbed.cost) - Date.now()));
    absorbed.timer.unref?.();
  };
  // ③ (the plan's "中途对账"): while the first read is on its way, what it found so far taken in by the registry (take: the reconcile of
  // every file found so far, nothing under a folder not read given up, unreadNow; `defer`: a file that may be a record kept for a
  // folder not read yet left for later), MIDWAY_GAP ms apart at least and MIDWAY_TIMES the last one's time (none without a file found
  // since). A level the column opens waits for none of them (0.5.4: its rows are its names', levelNames). The last one is takeRead's, as before.
  const startMidway = (run, got) => {
    const m = { stopped: false, lastEnd: Date.now(), lastCost: 0, timer: null, chain: Promise.resolve(), queued: null };
    const due = () => Math.max(midwayPace.gap ?? MIDWAY_GAP, (midwayPace.times ?? MIDWAY_TIMES) * m.lastCost) - (Date.now() - m.lastEnd);
    m.take = () => {
      clearTimeout(m.timer);
      m.timer = null;
      if (m.queued) return m.queued;
      const next = m.chain.then(() => {
        m.queued = null;
        return midwayTake(run, got, m);
      });
      m.queued = next;
      m.chain = next.catch((error) => logger.warn?.(`[gallery] ${root}: ${error.message}`));
      return next;
    };
    m.kick = () => {
      if (m.stopped || closed || scanned) return;
      if (m.timer || m.queued || !run.heldFiles()) return;
      m.timer = setTimeout(() => {
        m.timer = null;
        if (!m.stopped && !closed && !scanned && run.heldFiles()) void m.take().catch(() => {});
      }, Math.max(0, due()));
      m.timer.unref?.();
    };
    m.stop = () => {
      m.stopped = true;
      clearTimeout(m.timer);
      midways.delete(run);
    };
    midways.set(run, m);
    return m;
  };
  const midwayTake = (run, got, m) => inTurn(async () => {
    if (closed || scanned || m.stopped || run !== discovery) return;
    if (!(await collect(run, got)) || closed) return;
    const started = Date.now();
    const indexBefore = ensureIndex().version;
    store.light?.passing(got.files.size);
    const moved = await take(new Set(), { listing: got.files, defer: true });
    m.lastCost = Date.now() - started;
    m.lastEnd = Date.now();
    await breather().taken();
    if (closed) return;
    levelNames.taken(leftOut);
    for (const { docId } of moved) followed(docId);
    if (early) onTree(moved.map(({ docId }) => docId), dirsSince(indexBefore, new Set()));
  });
  // Folders `dirs` and every folder above each ("" the root): the levels whose rows a read of them changes (a row of one not read, the
  // `partial` of each row above it).
  const withParents = (dirs) => {
    const levels = new Set();
    for (const dir of dirs) for (let up = dir; ; up = parentOf(up)) {
      levels.add(up);
      if (!up) break;
    }
    return [...levels];
  };
  // ③: the levels the folder's discovery read since its first read was done (asked for, past the budget; read again after a passing
  // error) taken in by the batches' turn (settling): their files listed, the registry told (nothing under a folder still not read given
  // up), the levels they change told the workbench. Resolves once they are.
  let absorbing = null;
  const absorb = (run) => {
    if (absorbing) return absorbing;
    const next = settling.then(() => {
      absorbing = null;
      return absorbNow(run);
    });
    absorbing = next;
    settling = next.catch((error) => logger.warn?.(`[gallery] ${root}: ${error.message}`));
    return next;
  };
  async function absorbNow(run) {
    if (closed || run !== discovery || refreshing || !scanned) return;
    const indexBefore = ensureIndex().version;
    docs.forget();
    const docsBefore = docs.version;
    const extrasBefore = extrasNow();
    const batch = run.drain();
    const last = rest === run && !run.running(); // (of a first read cut short: what it had not read is, and the whole is told as one)
    const due = last ? [...goneLater.keys()] : goneDue();
    if (!batch.levels.length && !leftOut.length && !last && !due.length) return;
    if (last) rest = null;
    const started = Date.now();
    for (const [relative, format] of batch.files) docs.set(relative, format);
    const cut = cutNow(due);
    if (cut.size) await placesOf(cut, docs, { back: toldLater.size > 0 });
    for (const dir of batch.dirs) sawDir(dir); // (its own formats' files listed as it was read: levelRead)
    if (batch.extra > 0) extraSeen = true;
    const touched = new Set(batch.files.map(([relative]) => relative));
    for (const relative of due) {
      touched.add(relative);
      goneLater.delete(relative);
      deciding.add(relative);
    }
    store.light?.passing(docs.size);
    if (last) await store.light?.ended(docs.size, !run.unresolved().length).catch((error) => logger.warn?.(`[gallery] ${root}: ${error.message}`));
    const moved = await take(touched, { full: last }).finally(() => deciding.clear());
    if (!cutNow().size) tellLater();
    if (closed) return;
    levelNames.taken(leftOut);
    if (unreadSaid() !== "reading") linksTold([], true);
    for (const { docId } of moved) followed(docId);
    for (const docId of openLost) void tell(docId).catch(warned);
    openLost.clear();
    const levels = withParents(batch.levels);
    if (extrasNow() !== extrasBefore && !levels.includes("")) levels.push("");
    onTree(moved.map(({ docId }) => docId), dirsSince(indexBefore, docs.changedSince(docsBefore), levels));
    named.clear();
    const breath = breather();
    for (const relative of touched) {
      if (breath.due()) await breath.taken();
      const docId = store.idOf(path.join(root, ...relative.split("/")));
      if (docId) docChanged(docId);
    }
    if (!run.running()) noteFacts(factsChanged()); // (the cards: once what is left is read, not a piece at a time)
    absorbed.end = Date.now();
    absorbed.cost = absorbed.end - started;
  }
  // The places of the documents at or below paths `cut`, said gone, as `listing` has them: another file at one is told after (toldLater), when
  // it is known where that one's own went; its own there again (a folder renamed away and back) is listed (`back`).
  async function placesOf(cut, listing, { back = false } = {}) {
    const those = files.records(folderId, (record) => record.state === "present" && (back || listing.has(record.relativePath)) && withinAny(record.relativePath, cut));
    await eachAtOnce(those, async ({ relativePath, format, evidence }) => {
      const own = await ownThere(relativePath, evidence);
      if (own && format && !listing.has(relativePath)) listing.set(relativePath, format);
      if (own || !listing.has(relativePath)) return;
      listing.delete(relativePath);
      toldLater.add(relativePath);
    }, { atOnce: 16 });
  }
  // Whether the file at `relative` is the one of `evidence`, by its inode.
  const ownThere = async (relative, evidence) => {
    const seen = await statAt(relative);
    return Boolean(seen && evidence?.ino && seen.ino === evidence.ino && seen.dev === evidence.dev);
  };
  // A folder never read (docs/folders.md): the folders `dirs` with everything below them, and the levels `levels` alone, read now, before
  // the background's, and taken in: what a rename, a move or a delete needs known of what it takes along. Resolves to what of `dirs` does
  // not read all the same: [{ path, reason }] (gapReason's), each tried once more first.
  async function readFirst(folders, levels = []) {
    if (single) return [];
    // (As a request gave them: one that is no path of the folder, or that no read listed, is never read; the change's own checks refuse it.)
    const dirs = folders.filter(goodDir);
    if (!scanned) await hurried(); // (whoever asked: what is held is taken in only once the first read is, absorbNow)
    const tried = new Set();
    let first = [...new Set([...levels.filter(goodDir), ...dirs])];
    for (;;) {
      const run = discovery;
      if (closed || !run) return [];
      const open = new Set();
      const walk = (dir) => {
        if (["pending", "failed", "held"].includes(run.stateOf(dir))) open.add(dir);
        for (const kid of run.left(dir)) walk(kid);
      };
      for (const dir of dirs) {
        for (let up = dir; up; ) {
          up = parentOf(up);
          if (run.stateOf(up) === "failed") open.add(up);
        }
        walk(dir);
      }
      const failed = [...open].filter((dir) => run.stateOf(dir) === "failed");
      const again = failed.filter((dir) => !tried.has(dir));
      const wanted = [...new Set([...first, ...again, ...[...open].filter((dir) => run.stateOf(dir) === "pending")])];
      first = [];
      if (!wanted.length && open.size === failed.length) return failed.map((dir) => ({ path: dir, reason: run.reasonAt(dir) }));
      for (const dir of again) {
        tried.add(dir);
        run.changed(dir);
      }
      await eachAtOnce(wanted, (dir) => run.want(dir), { atOnce: 16 });
      if (run.heldCount()) await absorb(run);
      // A turn of the event loop each round, whatever answered at once: a refresh on its way takes in what was read once it is done, and
      // nothing here may keep the server from it.
      await new Promise((resolve) => setTimeout(resolve, refreshing || run !== discovery ? 20 : 0));
    }
  }
  // What a read of the whole folder found taken in: its documents listed, its folders, the registry told.
  const takeRead = async (read) => {
    if (closed) return [];
    const cut = cutNow();
    if (cut.size) await placesOf(cut, read.docs);
    // ②: what it found, its changes noted as such (a read that found what the listing held changes nothing).
    await docs.replaceAll(read.docs, breather());
    if (closed) return [];
    // 1.3: what 全部文件 lists more, as this whole read found it.
    extraNames = read.extra ?? 0;
    extraSeen = false;
    readDirs = new Set(read.dirs ?? []);
    dirNotes.all();
    // 0.5.2: the files of the folder's own formats, as this whole read found them.
    for (const relative of [...customs.keys()]) if (!read.custom?.has(relative)) dropCustom(relative);
    for (const [relative, format] of read.custom ?? []) setCustom(relative, format);
    // The folders Gallery made (新建文件夹) that are there still and not passed over: listed, though empty, by their names as
    // their folders spell them now.
    store.dropDirs(null, (dir) => !goneSync(path.join(root, ...dir.split("/"))) && !rules.check(dir, null));
    await madeAsListed(null);
    // (The folders the column lists are the index's: those holding a document it lists, and those Gallery made; not the scan's every
    // folder, which counts one holding documents of a hidden format alone too: MF-1's review, a refresh brought such a folder back.)
    for (const relative of goneLater.keys()) deciding.add(relative);
    goneLater.clear(); // (all of it read)
    return take(new Set(), { full: true }).finally(() => {
      deciding.clear();
      tellLater();
    });
  };

  // Whether what changes anywhere in the folder is told at once (none where it is watched in part, or looked at now and then).
  const watched = () => watcher?.mode === "recursive" || watcher?.mode === "dirs";

  // The names folder `dir` (relative, "" the root) lists, read once into `listings` (a batch's): { names, exact: a Set of them
  // in NFC }, or null where it does not list now (gone, busy, no access).
  async function listingOf(dir, listings = new Map()) {
    if (!listings.has(dir)) {
      const names = await fs.readdir(path.join(root, ...dir.split("/").filter(Boolean))).catch(() => null);
      listings.set(dir, names && { names, exact: new Set(names.map((name) => name.normalize("NFC"))) });
    }
    return listings.get(dir);
  }
  /**
   * `relative` (posix, of the folder) as its folders spell it (5a-D): each part the name its folder lists as written, else the
   * one name it lists that differs from it in case alone (a disk that tells no case apart: Draft/Fresh.md for draft/fresh.md,
   * as a command's word may say it). Null where a part is none it lists (or several such), or a folder on its way does not list.
   */
  async function spelledOnDisk(relative, listings = new Map()) {
    const spelled = [];
    for (const part of relative.split("/")) {
      const listing = await listingOf(spelled.join("/"), listings);
      if (!listing) return null;
      if (listing.exact.has(part.normalize("NFC"))) {
        spelled.push(listing.names.find((name) => name.normalize("NFC") === part.normalize("NFC")));
        continue;
      }
      const others = listing.names.filter((name) => nameKey(name) === nameKey(part));
      if (others.length !== 1) return null;
      spelled.push(others[0]);
    }
    return spelled.join("/");
  }
  // A folder Gallery made (made.json, listed though empty) renamed in its case alone outside (Plans to plans in Explorer: a disk
  // that tells no case apart finds the old name still, so nothing drops it): known by the name its folder lists from now on.
  // Of the batch's paths (null: every one made), each made folder at or under one of them spelled as the disk spells it.
  async function madeAsListed(batch, listings = new Map()) {
    if (!store.madeDirs().length) return;
    const keys = batch === null ? null : [...batch].filter(Boolean).map((relative) => relativeKey(relative));
    for (const dir of store.madeDirs()) {
      const own = relativeKey(dir);
      if (keys && !keys.some((key) => own === key || own.startsWith(`${key}/`))) continue;
      const spelled = await spelledOnDisk(dir, listings);
      if (spelled && spelled !== dir && relativeKey(spelled) === own) store.moveDirs(dir, spelled);
    }
  }

  // The folder's Markdown dialect (3.4 of the plan): worked out from the folder as it starts, kept in settings.json
  // (written only when it changed, and never over one the settings keep: detected false).
  let dialect = settings.dialect;
  async function settleDialect() {
    if (settings.dialect.detected === false) return settings.dialect;
    const found = { ...(await detectDialect(root)), detected: true };
    const same = JSON.stringify(dialectOf(found)) === JSON.stringify(settings.dialect);
    let stored = null;
    try {
      stored = JSON.parse(await fs.readFile(settingsFile, "utf8"));
    } catch {}
    if (!same || !stored?.dialect) {
      await store.write(settingsFile, `${JSON.stringify({ ...(stored && typeof stored === "object" ? stored : DEFAULT_SETTINGS), dialect: found }, null, 2)}\n`)
        .catch((error) => logger.warn?.(`[gallery] ${root}: settings.json not written: ${error.message}`));
    }
    return dialectOf(found);
  }
  // A folder of a vault added alone (K2 of the Obsidian alignment): its path in the vault (./folder-links.mjs vaultInner: a link's
  // path from the root read from the vault's), "" for none.
  const innerOfVault = () => vaultInner(root, dialect?.vault);
  // What each document's page is drawn with (its format's view's options), the search's too.
  const viewOptions = (doc) => ({ doc: doc.id, name: nameOf(doc.path), lang: htmlLang(fileLanguage()), dialect });
  let index = null;
  // 0.5.2 双链 (docs/folders.md "Links, peeks and backlinks"): the link menu's, the peek's and the backlinks' modules (made with
  // linkDeps, below); a document changed, or all of them, told the search index and the backlinks' alike. The backlinks' failure (a
  // throw, a promise that fails) is said in the log and stops nothing: the rest of a batch, a write, a move go on as without them.
  let linkMenu = null;
  let peek = null;
  let backlinks = null;
  // Which of its documents may name what is renamed, moved or deleted (docs/folders.md "Which notes are read"), asked by the lifecycle (side()).
  const mentioned = createMentionIndex({ root, file: path.join(states.cache("mentions"), `${folderId}.db`), logger, fewest: mentionsFrom });
  function toldBacklinks(tell) {
    const warn = (error) => logger.warn?.(`[gallery] ${root}: the backlinks not told: ${error?.message ?? error}`);
    try {
      const done = tell();
      if (typeof done?.then === "function") done.then(null, warn);
    } catch (error) {
      warn(error);
    }
  }
  function docChanged(docId) {
    index?.touch(docId);
    if (backlinks) toldBacklinks(() => backlinks.touch(docId));
  }
  function docsChanged() {
    index?.touchAll();
    if (backlinks) toldBacklinks(() => backlinks.touchAll());
  }

  // ---------- editing (stage P2a-1; 1c) ----------
  // The folder mounted in the DocumentService (./document-service.mjs: `mount`): every write of a document's file of it (a
  // Markdown commit, a data file's splice, a restore of any document's history) goes through the mount, in the file's queue
  // (files apart in parallel), its place resolved again by its file id, the fence the grant, the FileRegistry told the file's
  // evidence before the queue goes on. Its Markdown documents' edit engine is the mount's (src/editor/service.mjs
  // createEditEngine, made by the DocumentService: editor/formats.mjs markdownFormat, the format's own view and put, the shadow
  // ids kept in documents/<file id>/ids/), its store the folder's (below), its state (history, receipts, snapshots, the
  // review) the DocumentStateStore's by file id, its "workspace" the folder's data folder: nothing the engine keeps beside a
  // workspace's document has a place in the user's folder.
  const service = documents ?? sharedDocumentService({ data });
  let mount = null;
  let edits = null;
  let markdown = null;
  // Gallery HTML (2a): its format (the edit engine's htmlFormat, its head's facts stamped at a real edit: stampHead), its engine.
  let gallery = null;
  let galleryEdits = null;
  // Its properties in its head (docs/folders.md "The properties": src/formats/gallery-html/property-table.mjs, loaded with the
  // format), their bar drawn under its big title where its page is served (withBar: never written into the file).
  let galleryProperties = null;
  // Its own cache file (cache/formats/<folder id>/: a runtime each, never two writing one file over each other, F2 M1).
  const detection = createHtmlDetection({ cache: path.join(states.cache("formats"), folderId), logger });
  const isGallery = (docId) => store?.recordOf(docId)?.format === "gallery-html";
  // An .html not opened yet (no detection; its record its name's guess) shown by its first 8 KB (6.3: a hint; the coordinator's
  // decision of 2026-12-07, an Agent's new document seen as one in the list): a declaration there shows it as a Gallery
  // document (`hints`), never kept in the cache or its record, which an opening's verdict alone writes; a watcher's news of it
  // reads it again. A file not here (a cloud drive's placeholder: no blocks of its own for its size, Windows' recall-on-access
  // and offline files) is never read for it, shown as a plain page.
  // Each .html looked at: its size and time as it was looked at, and whether its first 8 KB declare it; looked at again only
  // when a watcher's batch names it and its size or time changed (the recheck's mid 3: never every .html at every batch).
  const hints = new Map(); // file id -> { size, mtimeMs, gallery }
  // (②: one that says otherwise than before is noted, hintNotes: the tree's index reads those files' rows again.)
  const dropHint = (id) => {
    const said = hints.get(id)?.gallery;
    hints.delete(id);
    if (said) hintNotes.add(id);
  };
  const shownFormat = (docId, format) => (format === "web-html" && hints.get(docId)?.gallery && !detection.formatOf(docId) ? "gallery-html" : format);
  // At most HINTS_NOW of them looked at before the batch answers (a folder of thousands at its first read: the rest after, in
  // the background, the tree told again where one turned out a Gallery document).
  const HINTS_NOW = 64;
  let hinting = Promise.resolve();
  // `these`: the files of `docs` to look at (htmlsLeft's).
  async function hintAll(docs, touched, these) {
    const wanted = [];
    const breath = breather();
    for (const relative of these) {
      if (breath.due()) await breath.taken();
      const format = docs.get(relative);
      if (format !== "web-html") continue;
      const id = files.at(folderId, relative)?.fileId;
      if (!id) continue;
      if (detection.formatOf(id)) {
        dropHint(id);
        continue;
      }
      if (hints.has(id) && !touched.has(relative)) continue;
      wanted.push([relative, format]);
    }
    await hintSome(wanted.slice(0, HINTS_NOW), touched);
    const rest = wanted.slice(HINTS_NOW);
    if (rest.length) hinting = hinting.then(async () => { if ((await hintSome(rest, touched)) && !closed) onTree([], []); }).catch(() => {});
  }
  // Whether one of `entries` was found to declare a Gallery document.
  async function hintSome(entries, touched) {
    let found = false;
    for (const [relative, format] of entries) {
      if (format !== "web-html") continue;
      const id = files.at(folderId, relative)?.fileId;
      if (!id) continue;
      if (detection.formatOf(id)) {
        dropHint(id);
        continue;
      }
      const known = hints.get(id);
      if (known && !touched.has(relative)) continue;
      const file = path.join(root, ...relative.split("/"));
      const stat = await fs.stat(file).catch(() => null);
      if (!stat?.isFile()) {
        dropHint(id);
        continue;
      }
      if (known && known.size === stat.size && known.mtimeMs === stat.mtimeMs) continue;
      const seen = { size: stat.size, mtimeMs: stat.mtimeMs, gallery: false };
      hints.set(id, seen);
      if (known?.gallery) hintNotes.add(id);
      // Not here (a cloud drive's placeholder: never read for a hint), or unreadable now: a plain page until it is read.
      const hint = await headHint(file, { stat });
      if (!hint?.gallery) continue;
      seen.gallery = true;
      hintNotes.add(id);
      // Its Native ID as its first 8 KB say it (3e: a page block naming it finds it by its id before it was ever opened).
      seen.nativeId = hint.nativeId;
      found = true;
    }
    return found;
  }
  // The engine of document `docId`: its Gallery HTML's, else the folder's Markdown engine (which answers what no engine has).
  const engineOf = (docId) => (typeof docId === "string" && isGallery(docId) && galleryEdits ? galleryEdits : edits);
  // A Gallery HTML file's head written as Gallery writes it at a real edit (9.5's 6), main's data-doc-id the head's. Its Native ID
  // is kept, never made anew where it has one: the head's (as written), else the one its record knows (the file lost it: an
  // Agent's rewrite from an old draft, a version from before it was given), else its main's (a head that never had one: what
  // the registry read), a new UUID last (a hand-written file's). The file's id never splits over it (the reviews' identity group).
  const nativeIdFor = (text, docId) => {
    const record = docId ? files.get(docId) : null;
    return headOf(text).nativeId ?? record?.nativeId ?? record?.evidence?.nativeId ?? nativeIdOf(headOf(text).mainId) ?? newNativeId();
  };
  const stampHead = (text, docId = null) => withSplices(text, headSplices(text, { nativeId: nativeIdFor(text, docId), syncMain: true }));
  // A document's file as the edit service reads it: as its page reads it (textOf), null for one too large or not UTF-8.
  // A document of a format that does not edit (a plain .html: stage P5) is none of the service's: no commit, review or
  // history of its reaches that file (its history is folder-web.mjs's, of the file's own text).
  // The engine that plans document `docId`'s edits: its record's format's (src/formats/registry.mjs `engine`: "markdown" the
  // folder's Markdown engine, "html" its Gallery HTML engine), or null: a format no engine edits (a plain page, a data file, a
  // plain text file, an old document), never guessed from its name nor from the row's `edit` (MF-1: a .txt is no Markdown
  // document, whatever it is called or will edit by from MF-3).
  const engineFormat = (docId) => formatById(store?.recordOf(docId)?.format)?.engine ?? null;
  const edited = (docId) => engineFormat(docId) !== null;
  const editStore = {
    valid: (slug) => typeof slug === "string" && DOC_ID.test(slug) && Boolean(store?.fileOf(slug)) && engineFormat(slug) === "markdown",
    fileOf: (slug) => store?.fileOf(slug) ?? null,
    idOf: (file) => store.idOf(file),
    isSource: (file) => store.isSource(file),
    bornOf: async (slug) => store.bornOf(slug) ?? 0,
    read: async (file) => {
      const docId = store.idOf(file);
      // A file another program holds so that it cannot be read: an error (the commit answered "server", tried again),
      // never null (missing: the page would stop saving the reader's words).
      const got = docId && edited(docId) ? await textOf(docId, { held: true }) : null;
      return got && !got.problem ? got.text : null;
    },
    // What the engine writes that is no document's own file (its own state); a document's own goes through the mount, whose
    // write tells the FileRegistry the file's evidence after it (its hash, its new inode: Gallery's own write is no other
    // file) before the file's queue goes on.
    write: (file, text, options) => store.write(file, text, options),
    folderOf: () => state,
    away: (slug) => isAway(slug) || underWay(slug),
  };
  // The Gallery HTML engine's documents: the same, those of that format alone.
  // Whether `relative` (posix, of the folder) is in an assets/ folder (a level of its path of that name, in any case: a page's
  // attachments, an .html or .md the migration or an upload put beside a Gallery document, the ResourceResolver's default
  // place): no document "@" or 搜索文档 lists (5a-D), as the workbench's sidebar lists none there (5a-B); a link already written to one is drawn and followed as before.
  const attachmentsOf = (relative) => /(?:^|\/)assets\//i.test(relative);
  const galleryStore = { ...editStore, valid: (slug) => typeof slug === "string" && DOC_ID.test(slug) && Boolean(store?.fileOf(slug)) && engineFormat(slug) === "html" };
  // The record of edits of every registered folder's documents (编辑热力图, 5a-D: ../workbench/activity.mjs sharedActivity,
  // <data>/activity.json by file id). A Gallery or Markdown document's text written (the announcement's, below) is an edit counted: the
  // reader's commit as the reader's, any other write (the Agent's, another program's) as the Agent's, its words the change
  // from those last seen. What it holds as its page is first served since the runtime started is seen, nothing counted
  // (`know`: its text another than the record saw, written while no server ran or while it was not opened, is no edit of
  // anyone's), so that a first edit of a document counts what it changed, not all its words. Only a document the engine knows
  // is announced: one never opened, written by another program, is not read for it (a git checkout of thousands), and so not
  // counted. A text the record saw already is neither read as its page sees it nor counted again (a commit's announcement of a
  // write counted, the same text written again): its hash alone (a document of 2 MB: some 3 ms), its words only of another
  // text, and never its to-dos (the record keeps none).
  const activity = recordEdits ? sharedActivity({ data }) : null;
  const counted = (docId) => isGallery(docId) || store?.recordOf(docId)?.format === "markdown";
  // Each document whose text its first page since the start took as seen (once a runtime: after it the engine knows it, and
  // every write of it is announced and counted, also one its page is served again before the announcement comes).
  const servedOnce = new Set();
  // A document the record never saw (one its engine knows, served while the switch was off, or activity.json lost) is
  // counted from `before`, the text its engine took last before this write (the review's seen: announce's tell), never
  // all its words as one edit (5a-D's review: two lines an Agent added counted 1690 words); with none, the text now is the
  // one seen, nothing counted (5a-I).
  // (`seen: false`: `before`, a text its pages no longer see, read without forgetting what is kept of theirs: engine read.)
  const countedWords = async (engine, docId, source, { seen = true } = {}) => countWords((await engine.read(docId, source, { seen }).catch(() => null))?.text ?? source);
  // `mtime`: the file's time as that text left it (a command's own write, read under the file's lock: 5a-R), else its time now.
  async function recordEdit(docId, source, { before = null, mtime: left = null } = {}) {
    if (!activity || closed || !counted(docId) || !store.fileOf(docId)) return;
    await activity.load();
    const hash = textVersion(source);
    if (activity.seen(docId)?.hash === hash) return;
    const engine = engineOf(docId);
    const stat = left === null ? await fs.stat(store.fileOf(docId)).catch(() => null) : null;
    const mtime = left ?? Math.round(stat?.mtimeMs ?? Date.now());
    if (!activity.seen(docId)) {
      const from = typeof before === "string" ? before : source;
      activity.know(docId, { hash: textVersion(from), words: await countedWords(engine, docId, from, { seen: from === source }), mtime });
      if (from === source || textVersion(from) === hash) return;
    }
    if (activity.record(docId, { hash, words: await countedWords(engine, docId, source), mtime, by: engine.writerOf(docId, source) ?? "agent" })) {
      if (documentsLibrary) documentsLibrary.told(["activity"]);
      else tellData(["activity"]);
    }
  }
  // A document's text as its page is first served (since the runtime started) taken as seen by the record, nothing counted.
  async function knownEdit(docId, report) {
    if (!activity || !counted(docId) || typeof report?.source !== "string" || servedOnce.has(docId)) return;
    servedOnce.add(docId);
    await activity.load();
    const hash = textVersion(report.source);
    if (activity.seen(docId)?.hash === hash) return;
    const stat = await fs.stat(store.fileOf(docId) ?? "").catch(() => null);
    activity.know(docId, { hash, words: countWords(report.text ?? report.source), mtime: Math.round(stat?.mtimeMs ?? Date.now()) });
  }
  // Its text taken as seen by the record, nothing counted, unless the record saw that text (a command's request with no server).
  async function seeText(docId, source) {
    if (!activity || !counted(docId) || typeof source !== "string") return;
    await activity.load();
    const hash = textVersion(source);
    if (activity.seen(docId)?.hash === hash) return;
    const stat = await fs.stat(store.fileOf(docId) ?? "").catch(() => null);
    activity.know(docId, { hash, words: await countedWords(engineOf(docId), docId, source), mtime: Math.round(stat?.mtimeMs ?? Date.now()) });
  }
  // What document `docId`'s file holds now, as a command's request reads it (null: none, too large, not UTF-8).
  const commandText = async (docId) => {
    const read = await textOf(docId).catch(() => null);
    return read && !read.problem ? read.text : null;
  };
  // A document the record never saw taken as seen as it is now, before Gallery writes it (a command's set) or as Gallery made
  // it (新建, 创建副本: no edit of anyone's), so that what is written of it next is counted from there (5a-I: a document made by
  // gallery new had its first set counted from nothing, or, once recordEdit took the engine's last take, not at all).
  async function seeUnseen(docId) {
    if (!activity || !counted(docId)) return;
    await activity.load();
    if (activity.seen(docId)) return;
    const source = await commandText(docId);
    if (typeof source === "string") await seeText(docId, source);
  }
  // What a command's request with no server (ask) wrote of a document (5a-R): docId -> the lists of the asks of it running, each
  // given the read of the file as each write of it this process made left it, taken in the mount's written hook (in a command,
  // under the file's cross-process lock, before its queue goes on: no other Gallery process's write comes between). What the
  // request counts is the text its own last write left, never the file read again after it: another command's write of the
  // same document landing meanwhile (gallery history and gallery set of it at once) was counted by both then, the set's own
  // and the list's, which wrote nothing.
  const asking = new Map();
  // `docId`'s file as a write of this process left it: { text (as commandText reads it), mtime }, or null (none, too large, not
  // UTF-8); the registry not touched (the hook tells it the write's evidence).
  async function leftText(docId) {
    const file = store.fileOf(docId) ?? "";
    const [bytes, stat] = await Promise.all([fs.readFile(file).catch(() => null), fs.stat(file).catch(() => null)]);
    if (!bytes || !stat || bytes.length > (isGallery(docId) ? GALLERY_READ_LIMIT : FOLDER_READ_LIMIT)) return null;
    try {
      return { text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes), mtime: Math.round(stat.mtimeMs) };
    } catch {
      return null;
    }
  }
  // A write of document `docId` this process made, told by the mount (its written hook): read for each ask of it running.
  function wroteNow(docId) {
    const lists = asking.get(docId);
    if (!lists) return null;
    const read = leftText(docId);
    for (const list of lists) list.push(read);
    return read;
  }
  // A command's request with no server (ask): the route of `pathname` answering `body`, as below.
  async function askedHere(pathname, body) {
    if (pathname === "/__gallery/edit/history") return historyAnswer(body);
    if (pathname === "/__gallery/edit/changes") return refuseText(body.slug) ?? engineOf(body.slug).changesAction(body);
    // 批注: each format's kind of them (./folder-notes.mjs), its format as its file says first, its open pages told.
    if (pathname === "/__gallery/edit/annotations") return folderNotes.asked(body);
    if (!Object.hasOwn(OWN, pathname)) return [404, { ok: false, reason: "unknown" }];
    if (!QUEUED.has(pathname)) return OWN[pathname](body);
    const { files: held, tree } = heldBy(pathname, body);
    return mount.coordinate(held, () => OWN[pathname](body), { extra: tree ? ["tree"] : [] });
  }
  // A write of a document told its pages (./announce.mjs: once the file is whole and quiet, at once for the service's own).
  const announce = createAnnouncer({
    settled: (slug) => engineOf(slug).settled(slug),
    tell: async (slug, taken) => {
      // A write not the service's own (an Agent's, another program's): kept among its versions and under review (only of a
      // document opened before: no takeAll); one that started, grew or ended the review, the workbench told (its dot). A run of
      // writes told before its file was quiet (`early`: ./announce.mjs, its writer writing on) is told its pages alone (none
      // listening: nothing, false), said early on their stream (tell's `early`), its version not kept and no edit counted: the
      // run's telling once the file is quiet keeps its last and counts it, one for the run as before (C3), and tells its pages
      // as any telling does, the very text told early too (a page took in the file as it was when it read it: a write after
      // that one, maybe, the run since put back to it).
      const engine = engineOf(slug);
      if (taken.early && ![...listeners].some((listener) => listener.slug === slug)) return false;
      // What the engine took last, for a document the record never saw (recordEdit's `before`): read before it takes this.
      const before = typeof taken.source === "string" && activity && counted(slug) && !(await activity.load().then(() => activity.seen(slug)).catch(() => null)) ? await engine.seenText?.(slug).catch(() => null) : null;
      const moved = typeof taken.source === "string" ? await engine.noteTaken(slug, taken.source, { run: taken.early ? "early" : "quiet" }).catch(() => false) : false;
      // The scan its look kept of the view (editor/service.mjs keepHeldScan) forgotten in time when no page of it listens (scanLeft:
      // N1's rule; md-agent-save's review: an Agent writing documents no page has open kept theirs until the cache pushed them out).
      scanLeft(slug);
      await tell(slug, taken.source, { early: taken.early === true, closing: taken.closing === true });
      // (An early one: a document the record never saw known as it was before the run, `before`, the run counted from that.)
      if (typeof taken.source === "string" && (!taken.early || before !== null)) recordEdit(slug, taken.early ? before : taken.source, { before }).catch((error) => logger.warn?.(`[gallery] ${root}: the edit not recorded: ${error.message}`));
      if (moved) changesTold(slug);
      if (moved && engine.writerOf(slug, taken.source) === null) onUpdated(slug);
      // Its 批注 go with what was written (a commit, an Agent, another tab): checked by their kind (./folder-notes.mjs afterWrite:
      // a Gallery document's by its engine's checkAnnotations, a burst checked once), its pages told then (5a-J).
      folderNotes.afterWrite(slug);
    },
  });
  // A review that started, grew, ended, was kept or reverted: its pages read it again.
  const changesTold = (slug) => {
    for (const listener of listeners) if (listener.slug === slug) listener.response.write(`data: changes ${Date.now()}\n\n`);
  };

  // A file opened by itself changed (or came, or went): news of it.
  const singleChanged = () => news(single.name);
  // C1 (docs/folders.md "Scanning"): opened (its store, registry, engines, watcher: a known path located, its document's page served),
  // then read whole (`ready`): what changes meanwhile is the watcher's news, taken once the read is (settle waits for it).
  const opened = (async () => {
    store = await openFolderStore({ id, root, state, data, registry: files, states });
    if (!single && files.noted) store.light = lightFilesOf(files, folderId, lightLimits);
    await order.load();
    dialect = await settleDialect(); // (the vault's settings read as its store opened: openFolderStore, for obsidianApp)
    attachmentsSeen();
    // A Gallery document's page blocks searched by the titles its page shows (5a-L: chipPlaces, as an old workspace's index draws them).
    const targets = async (links, doc) => (isGallery(doc.id) && places.placeOf(doc.id) ? chipTitles(links, places.placeOf(doc.id), await chipPlaces(doc.id, null, links)) : null);
    // C1: none of a format the settings hide read (listedFormat: an .html by what it is shown as); shown again, read where it changed.
    // None in an assets/ folder either: no search finds one (attachmentsOf). `version`: what the records and these say now (as ensureIndex).
    index = createFolderIndex({ store: { root: store.root, list: () => store.list({ light: true }) }, file: path.join(states.cache("search"), `${folderId}.db`), options: viewOptions, targets, logger, scope: (doc) => shownDoc(doc) && !attachmentsOf(doc.path),
      version: () => (store.structure() === null ? null : [store.structure(), store.light?.version ?? 0, listingChanged, hintNotes.version, detection.version].join()) });
    const adapter = await loadFormat(formatById("markdown"));
    markdown = markdownFormat({
      adapter: { view: adapter.view, releasePage: adapter.releasePage, peekText: adapter.peekText, render: adapter.renderView, put: adapter.put, putLater: adapter.putLater, normalForm, properties: adapter.editProperties, notePlacesIn: adapter.notePlacesIn, noteCheckIn: adapter.noteCheckIn, sourceUnits: adapter.sourceUnits, sourceAnchorIn: adapter.sourceAnchorIn, rawPlacesIn: adapter.rawPlacesIn },
      optionsOf: (slug) => {
        const record = factsOf(slug);
        return record ? viewOptions(record) : null;
      },
      idsFileOf: (slug) => path.join(states.for(slug).ids, SHADOW_IDS_FILE),
      write: (file, text) => store.write(file, text),
    });
    if (!reviews) markdown.reviews = false; // 写作偏好's page (./preferences-runtime.mjs): no 待确认的修改 of a preference
    mount = service.mount({
      id: folderId,
      kind: "folder",
      // A document of this folder where the FileRegistry has it now (moved by Gallery or another program: followed by its id).
      placeOf: (docId) => {
        const file = store.fileOf(docId);
        const record = file ? files.get(docId) : null;
        return record ? makePlace({ fileId: docId, folderId, sourcePath: file, baseDir: path.dirname(file), resourceRoot, locationRevision: String(record.revision), relativePath: record.relativePath }) : null;
      },
      allowed: (file) => store.allowed(file) && store.isSource(file),
      // A3: a file shown and never written (readOnlyOf: one in .git, one of no format of Gallery's).
      readOnly: (file) => inVersionStore(path.relative(root, file).split(path.sep).join("/")) || Boolean(readOnlyOf(store.idOf(file))),
      // Its root: a file written reached from it through plain folders alone, never through a link (the review of MF-3, its first).
      root,
      // A plain text file seen appended to a moment ago (./folder-text.mjs live): its writes the same length alone.
      live: (docId) => (isText(docId) ? folderText?.live(docId) === true : false),
      tmp: store.tmp,
      platform: store.platform,
      // The registry told; and, for a command's request of it (ask: `asking`), the text the write left read before its queue goes on.
      written: (docId, evidence, options) => {
        const read = wroteNow(docId);
        const told = store.written(docId, evidence, options);
        return read ? Promise.all([told, read]).then(([result]) => result) : told;
      },
      formatOf: (docId) => store.recordOf(docId)?.format ?? null,
      nativeIdOf: (docId) => (isGallery(docId) ? files.get(docId)?.nativeId ?? null : null),
      // Whether the file at its path is another record's (./file-registry.mjs another: a swap, one moved here).
      another: (docId, evidence) => files.another(docId, evidence),
      restale: (docId) => detection.stale(docId),
      // What its format reads it by: the folder's Markdown dialect; a CSV's dialect as its open entry has it, else as meta.json
      // keeps it (an entry put out of those kept open is no other reading of the file: the review's L9), its four words alone.
      interpretation: async (docId) => {
        const format = store.recordOf(docId)?.format;
        if (format === "markdown") return { dialect };
        if (format !== "csv") return null;
        const csv = dataDocs?.entry(docId)?.dialect ?? (await meta.read([docId]).catch(() => ({})))[docId]?.csv ?? null;
        return { csv: csv ? [csv.delimiter ?? null, csv.quote ?? null, csv.header ?? null, csv.encoding ?? null] : null };
      },
      // What a write is granted by: the folder and its root; a file opened by itself (2b), that file and the assets/ beside it alone.
      grant: () => (looseOne ? `${folderId} ${path.join(root, single.name)} ${resourceRoot} loose` : `${folderId} ${root} ${rootReplaced(folderEntry(id)) ? "replaced" : "here"}`),
      states,
    });
    edits = mount.engine({
      base, token, stateDirectory: state, states, emojiLibrary, format: markdown, store: editStore, settling: engineSettling,
      log: (text) => logger.info?.(`[gallery] ${text}`), onChanges: changesTold,
      notesWhy: (slug, options) => markdownRaw(slug, options), // a Markdown file shown as its text: its 批注 listed as kept, none made (md-notes-server)
    });
    const htmlRow = formats.byId("gallery-html");
    galleryProperties = await import("../formats/gallery-html/property-table.mjs");
    gallery = htmlFormat({
      finish: withNeededKitTags, header: true, stamp: stampHead,
      // A file still of the format its page edits: its declaration a version Gallery reads and a main.doc-page (6.3).
      accepts: (text) => verdict(text).gallery,
      interpretation: (text) => htmlRow.interpretationOf(text),
      // A text written over it (a version restored, a baseline reverted to) keeps its Native ID and declaration (the reviews'
      // identity group): one from before they were given takes them, so that its next edit never makes another.
      carry: (current, next) => {
        const id = nativeIdIn(current);
        if (!id || nativeIdIn(next)) return next;
        return withSplices(next, headSplices(next, { nativeId: id, format: declaredFormat(current).declared, syncMain: true }));
      },
      // Its references by its place's rule (src/core/resources.mjs placeRefs: a path from its folder in the folder's root, 6.4).
      refsOf: (docId) => {
        const file = store.fileOf(docId);
        return file ? placeRefs(resourcePlace(docId, file)) : null;
      },
      // Its properties' table: changed in its head alone, their bar drawn again, its title following the big title.
      properties: { edit: galleryProperties.editGalleryProperties, bar: galleryProperties.galleryPropertiesBar, retitled: galleryProperties.retitledProperties },
      // The folder's dialect, as a Markdown document's page has it: a vault's Gallery documents list Obsidian's types in a quote's 类型.
      dialectOf: () => ({ obsidian: Boolean(dialect?.obsidian) }),
    });
    galleryEdits = mount.engine({
      base, token, stateDirectory: state, states, emojiLibrary, format: gallery, store: galleryStore, finish: withNeededKitTags, settling: engineSettling,
      log: (text) => logger.info?.(`[gallery] ${text}`), onChanges: changesTold,
    });
    await detection.ready();
    if (!single) levelNames.recalled(await readEmpty(emptyFile));
    // Watched before it is read: what changes meanwhile is read again after.
    if (watch && single) watchFile(path.join(root, single.name), { interval: 1000, persistent: false }, singleChanged);
    else if (watch) {
      watcher = watchFolder(root, news, {
        ...watchOptions,
        folders: watchesDirs,
        keep: keptLevels,
        // (One that did not list, for any of the reads: news of it, it may list now.)
        read: (relative) => {
          const known = [discovery, refreshing, looking].map((run) => run?.knows(relative));
          return known.includes("read") && !known.includes("failed");
        },
        // (One a page shows is looked at whatever the news of it says.)
        known: (relative, seen) => {
          const has = evidenceHeld(relative);
          return Boolean(has?.ino && !differs(has, { ...seen, dev: has.dev })) && ![...listeners].some((listener) => store.recordOf(listener.slug)?.path === relative);
        },
        whole: () => !scanEnded || rest !== null || refreshing !== null,
        onPoll: () => logger.warn?.(`[gallery] ${root}: no more watches (ENOSPC), the folder is read again every 5 s`),
        onDegrade: (why) => logger.warn?.(`[gallery] ${root}: ${why === "ENOSPC" ? "no more watches (ENOSPC)" : `a watch failed (${why})`}: only the levels open are watched now, each looked at again every ${Math.round((watchOptions.recheckEvery ?? RECHECK_EVERY) / 1000)} s`),
        passed: (relative) => { allFiles?.passed(relative); noticeExtra(relative); names?.touch([relative]); pictureWritten(path.join(root, ...relative.split("/")), { files: true }); },
      });
      await watcher.listening();
    }
    // The folder's settings (文件夹设置… writes them while the server runs): a change of its trust shows its plain pages again.
    if (watch) watchFile(settingsFile, { interval: 1000, persistent: false }, trustChanged);
    // A3: the files opened by their path before, as the registry keeps them (each looked at again by the first read: one gone is
    // none of them), and their own watches (none until a page of one listens). One sniffed as text then whose name is a format's
    // now (a .tex opened before Gallery knew LaTeX) is of that format: its record takes it at the first read.
    if (!single) for (const doc of store.explicit()) explicitNow.set(doc.path, doc.format === "text" ? formatOf(doc.path)?.id ?? "text" : doc.format);
    if (watch && !single && !closed) explicitWatch = watchExplicit(root, { changed: (relative) => news(relative), moved: explicitMoved, follows: explicitFollows });
  })();
  const ready = opened.then(async () => {
    let moved;
    try {
      await treeFeed.made(); // (0.5.4: the tree of what the registry has, a piece at a time, before the levels read ask it what they hold)
      moved = await rescan({ first: true });
    } catch (error) {
      // ①: a first read that failed has ended all the same: the folder said not read (its root, "io"), never still on its way (the
      // column `pending` and the search's 结果不完整 asked again for ever); what was answered meanwhile asked again.
      scanEnded = true;
      if (!closed) {
        rootFailed = true;
        if (early) {
          onTree();
          onEntries();
        }
      }
      void listenAgain();
      throw error;
    }
    scanned = true;
    scanEnded = true;
    linksTold([], true); // (what a link leads to is known now: resolve's "reading")
    if (!rest) void listenAgain(); // (else once the rest of it is read: restRead)
    if (!closed && !single) levelNames.whole();
    // ③: a level read since the read was taken in (one asked for while it was), taken in by the batches' turn.
    if (!closed && discovery?.heldCount()) void absorb(discovery);
    else leftTaken(discovery);
    // Something answered meanwhile (a level as the registry had it, a search, a page, a tab's file): the workbench reads the folder
    // again, the documents the read found moved followed (their pages, their search entries, the workbench's rows by their ids).
    if (early && !closed) {
      for (const { docId } of moved) followed(docId);
      onTree(moved.map(({ docId }) => docId));
      // (C1's review) 全部文件's levels read again too (their folders' `listed`: entriesAnswer's), and the pages of a document the read
      // moved told its version as its file has it now (docsMoved's: a page served before the read where its record said it was).
      onEntries();
      for (const { docId } of moved) if ([...listeners].some((listener) => listener.slug === docId)) announce(docId);
    }
  });
  ready.catch((error) => logger.warn?.(`[gallery] ${root}: not read: ${error.message}`));

  // A file an open document's page names written again (an Agent's new picture copied over assets/shot.png, the name its page
  // shows it by; a picture cropped in the picture view, 0.5.4: a Markdown document's page too, which was told nothing before): its pages told the file's stamp now, once it is whole and quiet ("asset new <reference>=<stamp>":
  // ./asset-news.mjs, as a workspace's: routes.mjs), which they swap the addresses they show it by for
  // (src/editor/page/assets-live.mjs); a page that connects told what was told while the runtime ran ("asset now", the events
  // route). Of the documents a page listens to (5a-J): a file is read back as each one's reference (src/core/resources.mjs
  // refOf: by its place's rule, its root held), none where its rule names no such file.
  const assetNews = createAssetNews({
    tell: (docId, reference, stamp) => {
      sayStamp(docId, reference, stamp);
    },
  });
  // What comes close together in one line: a page takes it in one pass, a thousand files written as few.
  const sayStamp = gathered((docId, said) => toPages(docId, `asset new ${[...said].map(([reference, stamp]) => `${newsName(reference)}=${stamp}`).join(",")}`));
  const toPages = (docId, line) => {
    for (const listener of listeners) if (listener.slug === docId && !listener.response.destroyed) listener.response.write(`data: ${line}\n\n`);
  };
  // The local pictures the open pages show (./page-pictures.mjs): a Markdown page's news of them goes by what it asked about, and
  // so does a Gallery document's of the folders the scan leaves out (build/, .fig/), whose news is heard and passed over (`passed`).
  // (`disk`: diskFiles for its real path, null for its path as it is written, no link of it followed.)
  const placeOfPicture = (doc, src, disk = diskFiles) => {
    const file = DOC_ID.test(doc) ? store.fileOf(doc) : null;
    if (!file) return null;
    const place = resourcePlace(doc, file);
    const found = /^[\\/]/.test(src) && !isGallery(doc) ? resolveResource({ ...place, baseDir: root }, src.replace(/^[\\/]+/, ""), PURPOSE.picture, disk) : resolveResource(place, src, PURPOSE.picture, disk);
    return found.allowed ? found.path : null;
  };
  const pagePictures = createPagePictures({
    pictureOf: async (doc, src, wiki) => (DOC_ID.test(doc) && store.recordOf(doc)?.format === "markdown" ? pictureOf(doc, src, wiki) : null),
    placeOf: (doc, src) => placeOfPicture(doc, src),
    fileOf: (docId, ref) => (isGallery(docId) ? placeOfPicture(docId, ref) : null),
    wayTo: (docId, ref) => placeOfPicture(docId, ref, null),
    tell: toPages,
    fileNews: (docId, at, reference) => assetNews(docId, at, reference),
  });
  // One made or written, told by its path wherever the news of it came from. (A picture an embed finds by its name alone is looked for anew.)
  // A folder come, or put in another's place, is named alone: what is in it has no news of its own.
  const pictureWritten = (absolute, options) => {
    if (closed) return;
    pagePictures.moved(absolute);
    if (!pagePictures.names(absolute)) return;
    named.delete(path.basename(absolute).toLowerCase());
    pagePictures.written(absolute, options);
  };
  // The folders of those pictures the folder's own watcher hears nothing of (./picture-watch.mjs): a document's opened by itself, and where
  // each folder has a watch of its own (Linux), one it has none of. Only of the pages listening now, never of one kept out of sight,
  // which asks as it is shown again. Those of a document opened by itself are looked at on Windows, where a watch would hold its folder and
  // all above it (`looks`; the tests' own on another system).
  let pictureWatch = null;
  const syncPictureWatch = () => {
    if (!watch || closed || (!single && !["dirs", "degraded"].includes(watcher?.mode))) return;
    const heard = new Set(watcher?.dirs ?? []);
    const shown = new Set([...listeners].filter((listener) => listener.slug && !listener.resting).map((listener) => listener.slug));
    const folders = pagePictures.folders(shown)
      .filter((folder) => !heard.has(path.relative(root, folder).split(path.sep).join("/")));
    if (!folders.length && !pictureWatch) return;
    const { looks = Boolean(single) && process.platform === "win32", ...options } = watchOptions.pictures ?? {};
    pictureWatch ??= (looks ? lookAtPictures : watchPictureFolders)({ root, changed: (absolute) => pictureWritten(absolute, { files: true }), came: () => pagePictures.lost(), ...options });
    pictureWatch.set(folders, looks ? pagePictures.files(shown) : null);
  };
  // A page of document `docId` gone, or put out of sight.
  const picturesLeft = (docId) => {
    if (docId && ![...listeners].some((listener) => listener.slug === docId)) pagePictures.left(docId);
    syncPictureWatch();
  };
  // POST /__gallery/folder/pictures: of a Gallery or a Markdown document alone.
  async function picturesRoute({ slug, pictures, files: references }) {
    if (typeof slug !== "string" || !DOC_ID.test(slug) || !store.fileOf(slug)) return [404, { ok: false, reason: "missing" }];
    if (!["gallery-html", "markdown"].includes(store.recordOf(slug)?.format)) return [409, { ok: false, reason: "format" }];
    if (![pictures ?? [], references ?? []].every(Array.isArray)) return [400, { ok: false, reason: "body" }];
    const answer = await pagePictures.ask(slug, { pictures: pictures ?? [], files: references ?? [] });
    // (A question whose page went meanwhile, or listens by no stream: a few are kept, the last ones.)
    const silent = pagePictures.documents.filter((docId) => ![...listeners].some((listener) => listener.slug === docId));
    for (const docId of silent.slice(0, -8)) pagePictures.left(docId);
    syncPictureWatch();
    return [200, { ok: true, ...answer }];
  }
  async function filesWritten(batch) {
    const open = [...new Set([...listeners].map((listener) => listener.slug))].filter((docId) => docId && store?.recordOf(docId)?.format === "gallery-html" && store.fileOf(docId));
    if (!open.length && !pagePictures.documents.length) return;
    const breath = breather();
    for (const relative of batch) {
      if (breath.due()) await breath.taken();
      if (!relative) continue;
      const absolute = path.join(root, ...relative.split("/"));
      if (docs.has(relative) || store.idOf(absolute)) continue; // a document's own file: its write is its pages' news (announce)
      pictureWritten(absolute);
      for (const docId of open) {
        const reference = refOf(resourcePlace(docId, store.fileOf(docId)), absolute);
        if (reference) assetNews(docId, absolute, reference);
      }
    }
  }

  // ---------- news of the folder ----------
  let pending = new Set();
  let timer = null;
  let settling = Promise.resolve();
  let newsSince = 0; // when the news waiting now began to come
  // The Markdown pages kept to be served again (editorPage: ./page-cache.mjs), and the news of the folder told so far: any
  // file of it written, put in, taken out or renamed (a picture a page shows, another document a link of it names, the
  // document itself) drops them all, at once, before the quiet moment its listing waits for, and a page made while it came
  // is not kept (its key names the count it began at).
  const keptPages = createPageCache();
  // The pages the workbench keeps out of sight, listened for in their place (./page-rest.mjs; restRoute).
  const resting = createRestingPages({
    listeners,
    changed: (slug) => {
      if (closed) return;
      syncExplicitWatch();
      folderNotes.watch();
      scanLeft(slug, true);
      picturesLeft(slug);
    },
  });
  let newsTold = 0;
  function news(relative) {
    if (relative === null) return unnamed();
    newsTold += 1;
    // A page the workbench keeps out of sight (./page-rest.mjs) whose text names the file (a picture's, one that was not there): loaded
    // anew when it is asked for. A document of the folder is told as its pages are (announce, linksTold, embedsTold; restedRoute's chips).
    if (!docs.has(relative)) resting.wrote(nameOf(relative));
    // ③: a level of its folder being read, or read and not taken in yet, read again (its answer may be older than this news).
    for (const run of [discovery, refreshing, looking]) {
      if (!run) continue;
      run.changed(parentOf(relative));
      run.changed(relative);
    }
    keptPages.clear();
    if (!pending.size) newsSince = Date.now();
    pending.add(relative);
    clearTimeout(timer);
    timer = setTimeout(() => {
      const batch = pending;
      pending = new Set();
      settling = settling.then(() => settle(batch)).catch((error) => logger.warn?.(`[gallery] ${root}: ${error.message}`));
    }, Math.max(0, Math.min(QUIET, newsSince + QUIET_MOST - Date.now())));
  }
  // Whether a folder above `relative` (below the root) holds a gallery.json (a workspace's, passed over whole) or is an old
  // Gallery document (2b: its doc.html and doc.json, listed as one document, nothing in it apart; MF-16d: its .html one, the
  // scan's rule, ./legacy-source.mjs: a plain page's folder with a data file of its name, report.html and report.json, is none). UNSAID
  // where one of those folders does not list now.
  const inWorkspace = async (relative) => {
    const parts = relative.split("/");
    for (let at = 1; at < parts.length; at++) {
      const dir = path.join(root, ...parts.slice(0, at));
      const names = await fs.readdir(dir).catch((error) => (saysGone(error) ? [] : UNSAID));
      if (names === UNSAID) return UNSAID;
      if (names.some((name) => name.toLowerCase() === "gallery.json")) return true;
      if (await legacySourceIn(dir, names)) return true;
    }
    return false;
  };
  const drop = (relative) => {
    for (const key of [...docs.keys()]) if (key === relative || key.startsWith(`${relative}/`)) docs.delete(key);
  };
  // What is at paths `paths` (a batch's: files and folders gone, folders to be read again) and below them listed no more: the documents, the
  // files of the folder's own formats (the levels of theirs that changes noted in `levels`), the folders read. All of them in one pass
  // over what the folder lists, and in none where none of them was a folder of it (0.5.4: a pass for each path before, half a minute for
  // the thousands of files a build writes and deletes). Returns those that were folders.
  const dropPaths = async (paths, levels) => {
    const folders = new Set();
    for (const relative of paths) {
      if (docs.delete(relative)) continue;
      if (customs.has(relative)) {
        dropCustom(relative);
        customLevels(relative, levels);
      } else if (readDirs.has(relative) || treeIndex.has(relative) || customTree.has(relative) || discovery?.holds(relative)) folders.add(relative);
    }
    if (!folders.size) return folders;
    const breath = breather();
    const below = [];
    for (const map of [docs, customs]) for (const relative of map.keys()) {
      if (withinAny(relative, folders)) below.push(relative);
      if (breath.due()) await breath.taken();
    }
    for (const relative of below) {
      docs.delete(relative);
      if (!customs.has(relative)) continue;
      dropCustom(relative);
      customLevels(relative, levels);
    }
    for (const dir of readDirs) if (withinAny(dir, folders)) readDirs.delete(dir);
    return folders;
  };
  // What Gallery itself took away (the lifecycle's): its files with no record listed no more from now on either (those of `settle` are
  // the parting's in `take`, once the batch read again what is still there).
  const dropNow = (relative) => {
    drop(relative);
    store.light?.gone(relative);
  };
  // 0.5.2 (③ of the file tree's plan, "Linux"): a batch's read of a folder again (one come, renamed in, an old document's): through the
  // server's gate as the folder's background (no walk of the watcher's own any more: before 0.5.2 the Linux watcher read the whole
  // folder at once after every rename), each level watched before it is read.
  const batchReads = { gate, key: id, before: (dir) => watchBefore(dir), tell: (dir, level) => names?.given(dir, level) };
  // `looked`: what a look over the whole folder found (farLook), `extra` how many names 全部文件 lists more by it.
  // The paths of the batch being taken in: a document at or below one, its file not at its place, is not known to be gone before it is done.
  let batchPaths = null;
  const underWay = (docId) => {
    const at = batchPaths && store?.recordOf(docId)?.path;
    return Boolean(at) && withinAny(at, batchPaths);
  };
  async function settle(given, options = {}) {
    batchPaths = given;
    try {
      return await settleNow(given, options);
    } finally {
      batchPaths = null;
    }
  }
  async function settleNow(given, { looked = false, near = false, extra = null } = {}) {
    await ready.catch(() => {}); // ③: one whose first read threw takes the news all the same (nothing under its root given up: unreadNow)
    if (closed) return;
    // A file opened by itself: news of it alone (its folder's other files are none of this runtime's).
    const batch = new Set(single ? [...given].filter((relative) => relative === null || relative === single.name) : given);
    // (Names at or below a path gone while the folder that may be it is still read: after that: toldLater.)
    const cut = batch.has(null) ? new Set() : cutNow();
    if (cut.size) for (const relative of [...batch]) if (withinAny(relative, cut)) {
      batch.delete(relative);
      toldLater.add(relative);
    }
    if (!batch.size && extra === null) return;
    // (With what nothing was said of before: the news may be of one alone of two that changed places, or of a folder above one.)
    if (!single && !batch.has(null)) for (const relative of askedAgain.silent(batch)) batch.add(relative);
    if (!single) await filesWritten(batch);
    // ② (docs/folders.md "The tree's index"): whether the batch changed the tree, and which of its levels, by the listing's notes
    // (docs: its paths and their formats, those of a format the column hides too) and the index (the records, the folders made, what
    // each is shown as) as they were before it; settle compared the whole listing and the folders as JSON before and after each batch.
    const indexBefore = ensureIndex().version;
    docs.forget();
    const docsBefore = docs.version;
    let whole = false; // the folder read again whole: every level read again
    let came = false; // whether a folder came, or was put in another's place
    const gapsBefore = gapsNow(); // ①: what the reads did not reach, told the workbench when it changes as the tree is
    const extrasBefore = extrasNow(); // 1.3: whether 全部文件 lists more than the column, told the workbench when it changes too
    if (extra !== null) {
      extraNames = extra;
      extraSeen = false;
    }
    const ownBefore = customVersion; // 0.5.2: the files of the folder's own formats, and the levels a change of them changed (`ownLevels`)
    const ownLevels = new Set();
    const touched = new Set();
    let moved = [];
    const partial = [];
    const unsaid = new Set(); // what the disk says nothing of now: left as the folder had it, looked at again (take)
    const had = new Map(); // the files of the batch as Gallery had them before it
    if (batch.has(null) || [...batch].some((relative) => relative === ".gitignore" || relative.endsWith("/.gitignore") || nameOf(relative).toLowerCase() === "gallery.json")) {
      moved = await rescan().finally(listenAgain);
      whole = true;
      for (const docId of told.keys()) touched.add(docId);
      docsChanged();
    } else {
      let listings = new Map();
      let fresh = true; // whether anything the registry goes by may have changed
      // A file opened by itself: there (of the format Gallery knows it by) or gone; no rule of its folder's asked.
      if (single) for (const relative of batch) {
        const here = await lookAt(path.join(root, relative));
        if (here === UNSAID) unsaid.add(relative);
        else if (here?.isFile()) docs.set(relative, files.get(single.fileId)?.format ?? "web-html");
        else docs.delete(relative);
      } else {
        // A3: a file opened by its path: there still (a file, no link), gone (explicitGone), or there again at its name; passed over
        // by its path or not, the batch's take looks at it (explicitPresent).
        const byPath = explicitNow.size + explicitGone.size > 0 && [...batch].some((relative) => explicitNow.has(relative) || explicitGone.has(relative));
        if (byPath) for (const relative of batch) await explicitSeen(relative);
        // What each path is now, by the level it is in, each level read once (./folder-news.mjs). One there by another case of its name
        // alone (abc.md renamed Abc.md in Explorer: a disk that tells no case apart finds the old name still) is gone by this name, its
        // record followed to the name its folder lists (5a-D; never kept at the old name, where the next commit would write the file back
        // under it); one the disk says nothing of stays as the folder had it.
        const now = await readBatch(root, batch, rules, { kept: (relative) => docs.has(relative) || files.holds(folderId, relative) });
        listings = now.levels.listings;
        for (const relative of now.unsaid) unsaid.add(relative);
        for (const relative of now.also) batch.add(relative);
        // Told by its new name alone, the case of which is all that changed: its old name is gone, though a disk that tells no case apart finds it still.
        const cased = new Map(); // folder -> the folders in it as they were listed, by their names' keys
        for (const relative of [...now.files.keys(), ...now.own.keys(), ...now.read]) {
          const parent = parentOf(relative);
          if (!cased.has(parent)) cased.set(parent, new Map(treeIndex.foldersIn(parent).map((dir) => [nameKey(dir), dir])));
          for (const old of [files.at(folderId, relative)?.relativePath, cased.get(parent).get(nameKey(relative))]) {
            if (!old || old === relative || now.gone.has(old) || (await now.levels.spelled(old))) continue;
            now.gone.set(old, false);
            batch.add(old);
          }
        }
        for (const relative of now.passed) await sawExtra(relative); // (passed over by its path: nothing of it but where it is, 全部文件 lists it)
        if (now.links || now.other.size) extraSeen = true; // (1.3: a file row of 全部文件's, the column lists none)
        const read = [...now.read].filter((dir) => !withinAny(parentOf(dir), now.read)); // (one in another is read with it)
        came = read.length > 0;
        const gone = new Set([...now.gone.keys(), ...now.other, ...[...now.files.keys(), ...now.own.keys()].filter((relative) => readDirs.has(relative))]); // (a file where a folder was: that folder)
        const knownDirs = new Set(read.filter((dir) => readDirs.has(dir)));
        const dropped = await dropPaths(new Set([...gone, ...read]), ownLevels);
        ungap(gone); // ①: gone (or a link now, never followed): nothing of it left unread
        if (store.madeDirs().length) for (const [relative, nothing] of now.gone) if (nothing) store.dropDirs(relative);
        // 0.5.2: a folder's watches at or below it let go (Linux: one renamed away, its watch follows it; one read again is watched as it is
        // read, each level before it is: batchReads, so that nothing written in it meanwhile goes unheard).
        watcher?.dropDirs([...gone, ...read]);
        // A folder come (copied in, renamed from elsewhere) may hold a hundred thousand others, and every batch after this one waits for it:
        // BATCH_FOLDERS of them are read here, the rest in the background as the first read's are (absorb). What may have been renamed so is
        // given up only once it is read whole: its documents are found in it, and nobody is told meanwhile that they are gone.
        let left = lookPace.folders ?? BATCH_FOLDERS;
        const reads = new Map();
        const namesOf = async (dir) => (await now.levels.level(dir)).names;
        await eachAtOnce(read, async (dir) => {
          const known = knownDirs.has(dir);
          const limit = known || !discovery ? undefined : Math.max(1, left);
          const found = await scanFolder(root, { settings, rules, dir, limit, above: namesOf, ...batchReads });
          if (!known) left -= found.dirs.length + 1;
          for (const [each, format] of found.docs) docs.set(each, format);
          for (const [each, format] of found.custom) setCustom(each, format, ownLevels);
          partial.push(...found.partial);
          regather(found);
          reads.set(dir, found);
        }, { atOnce: 4 });
        for (const found of reads.values()) for (const gap of found.gaps) if (gap.reason === "changed") goneAt(gap.path);
        if (reads.size) discovery?.adopt(reads); // ①: a folder read again whole: the gaps under it its read's (one past the limit before, read now)
        for (const [relative, format] of now.own) setCustom(relative, format, ownLevels);
        for (const [relative, format] of now.files) docs.set(relative, format);
        // Names the watch lost, not looked for yet: what came may have left a place nobody named, and what is gone be at one.
        const unnamedYet = looked ? far.again : far.waits;
        if (unnamedYet) {
          const left = await leftUnnamed([...now.files.keys(), ...[...reads.values()].flatMap((found) => [...found.docs.keys()])]);
          for (const relative of left) {
            batch.add(relative);
            now.gone.set(relative, true);
          }
          await dropPaths(left, ownLevels);
        }
        const cutHere = Boolean(discovery) && [...reads.values()].some((found) => found.cut);
        if (cutHere || unnamedYet) for (const relative of now.gone.keys()) if (dropped.has(relative) || files.holds(folderId, relative)) {
          const before = goneLater.get(relative);
          goneLater.set(relative, { at: before?.at ?? Date.now(), cut: cutHere || Boolean(before?.cut) });
        }
        // Another file at a document's place in a batch that did not read all that came: its own may be there (a site renamed, the new one put at its name).
        if (cutHere) {
          // (One named by itself is an ordinary save by a new file renamed over the old: the document's, as ever.)
          const placed = [...new Set([...reads.values()].flatMap((found) => [...found.docs.keys()]))].filter((relative) => files.holds(folderId, relative));
          await eachAtOnce(placed, async (relative) => {
            if (await ownThere(relative, evidenceNow(relative))) return;
            docs.delete(relative);
            batch.delete(relative);
            toldLater.add(relative);
            goneLater.set(relative, { at: goneLater.get(relative)?.at ?? Date.now(), cut: true });
          }, { atOnce: 16 });
        }
        if (goneLater.size) goneAgain();
        // A file of a folder read again at a place Gallery has one: another file, it may be, and nobody named it (two folders that changed
        // places, a file of one name in both): looked at as one named is.
        for (const found of reads.values()) for (const [relative] of found.docs) if (!goneLater.has(relative) && (files.holds(folderId, relative) || store.light?.has(relative))) batch.add(relative);
        // Nothing of it was ever listed, nor is it now (a build's output, a program's own files): nothing for the registry to go over.
        fresh = byPath || read.length > 0 || dropped.size > 0 || unsaid.size > 0 || docs.version !== docsBefore || leftOut.length > 0
          || [...batch].some((relative) => docs.has(relative) || files.holds(folderId, relative) || store.light?.has(relative));
      }
      await madeAsListed(batch, listings);
      const waited = leftOut.length > 0;
      if (fresh && !looked) for (const relative of batch) had.set(relative, evidenceHeld(relative));
      if (fresh) moved = await take(batch, { partial, unsaid });
      if (waited || leftOut.length) levelNames.taken(leftOut);
      const breath = breather();
      for (const relative of batch) {
        if (breath.due()) await breath.taken();
        const docId = relative && store.idOf(path.join(root, ...relative.split("/")));
        if (docId && isAway(docId)) continue;
        if (docId) touched.add(docId);
        else if (relative && store.light?.has(relative)) index?.touch(lightId(relative)); // (no record of it: the search's alone)
        // A file a plain page loaded (its sheet, its script, its data, a picture: stage P5): that page shown again.
        if (relative && !(webPut.has(relative) && (await asPut(relative)))) for (const page of webUsing(relative)) {
          webGen.set(page, (webGen.get(page) ?? 0) + 1);
          touched.add(page);
        }
      }
    }
    for (const { docId, from, to } of moved) {
      touched.add(docId);
      followed(docId);
    }
    const listedNow = docs.changedSince(docsBefore);
    const indexNow = ensureIndex().version; // taken in now, whatever the listing says (dirsSince reads its marks)
    const ownChanged = customVersion !== ownBefore; // 0.5.2: what it lists of the files of the folder's own formats (whole: a read again)
    // Something changed indeed, and not only read (told all the same: the time of its last access moved): the look owed for names lost comes soon.
    if (!looked && !whole && (moved.length || ownChanged || !listedNow || listedNow.size || [...had].some(([relative, before]) => otherwise(before, evidenceHeld(relative))))) far.changed();
    const treeChanged = listedNow === null || listedNow.size > 0 || indexNow !== indexBefore || moved.length > 0 || ownChanged;
    const extrasChanged = extrasNow() !== extrasBefore; // 1.3: whether 全部文件 lists more than the column (the first level's answer says)
    // The levels it changed told (the workbench reads again only those of them it has read), every one where the folder was read
    // again whole or what the reads did not reach changed (the rows' `partial`, a level's coverage); the first one where the extras changed.
    const gapsAfter = gapsNow();
    const gapsMoved = gapsAfter !== gapsBefore && (gapsAfter.size !== gapsBefore.size || [...gapsAfter].some(([at, reason]) => gapsBefore.get(at) !== reason));
    if (treeChanged || gapsMoved || extrasChanged) onTree(moved.map(({ docId }) => docId), whole || gapsMoved ? null : dirsSince(indexBefore, listedNow, [...(extrasChanged ? [""] : []), ...ownLevels]));
    linksTold(batch, treeChanged); // a vault's pages ask again which of their links lead to nothing (S2)
    embedsTold(touched); // and what they show of the notes they embed (S10)
    allFiles?.heard(batch); // A4: the 「全部文件」 levels listed that this batch changed (./folder-entries.mjs)
    names?.touch(batch); // A8 (2.1): the levels of the walk of the disk's names these paths are in read again once asked (null among them: all of it)
    named.clear();
    if (came || whole) pagePictures.came(); // a picture an embed finds by its name alone may have come in it
    // The cards' facts of what changed (3e): the documents touched, and on a change of the tree those gone since they were read
    // and those come since (a folder of them added: none of them touched), never every one read again (3e's review: a note
    // added to a folder of thousands read them all again).
    noteFacts(treeChanged ? [...touched, ...factsChanged()] : touched);
    // One batch, however many files (a git checkout): each document opened before taken once (its pages told, its version
    // kept, its review, the sidebar's dot), one never opened neither read nor kept; those a page shows first.
    const shown = new Set([...listeners].map((listener) => listener.slug));
    if (looked || near) for (const docId of openLost) touched.add(docId);
    openLost.clear();
    const taken = async (docId) => {
      docChanged(docId);
      void folderSource?.tell(docId); // its source pages (A5), whatever its format
      if (isWeb(docId)) await webTaken(docId);
      else if (isData(docId)) await dataTaken(docId);
      else if (isSheet(docId)) await sheetTaken(docId);
      else if (isText(docId)) await textDocs().taken(docId);
      else if (isLegacy(docId)) await tell(docId);
      else if (shown.has(docId) || (await engineOf(docId).known(docId).catch(() => false))) announce(docId);
    };
    for (const docId of touched) if (shown.has(docId)) await taken(docId);
    await eachAtOnce([...touched].filter((docId) => !shown.has(docId)), taken, { atOnce: 8 });
  }

  // ---------- somebody changed something, no names (docs/folders.md "Bursts"; ./folder-look.mjs) ----------
  // The watch says so where more changed at once than it keeps the names of (its buffer full: a branch checked out, an install, a sync
  // client), and once it failed and was made again. The documents open and the levels shown are looked at now, the whole folder once it is
  // quiet, neither ever two at a time nor more than a tenth of the time; what is not as Gallery has it is taken in as news of those paths
  // (settle: each file told by its evidence, so that every record stands on the file it is). Before 0.5.4 the whole folder was read again
  // in the batches' own turn at each of them: 5,000 files come and gone in a dependency's folder kept a refresh, a rename and an open
  // page waiting for as long as it went on.
  let allSeen = Date.now(); // every change before it was taken in: when the last whole read, or look over all of it, that is done began
  let nearSeen = allSeen; // the same of the documents open and the levels shown
  const warned = (error) => logger.warn?.(`[gallery] ${root}: ${error?.message ?? error}`);
  const near = createPace({ work: () => nearLook(), free: () => ready.catch(() => {}), quiet: 0, times: lookPace.times, most: lookPace.near ?? NEAR_MOST, warn: warned });
  const far = createPace({
    work: () => farLook(), quiet: lookPace.quiet, times: lookPace.times, most: lookPace.most, warn: warned,
    // (A whole read on its way, or the rest of the first: those told while it is, once it is done.)
    async free() {
      await ready.catch(() => {});
      while (!closed && (rest || refreshing)) await Promise.race([(rest ?? refreshing).settled().then(() => new Promise((resolve) => setTimeout(resolve, 5))), new Promise((resolve) => setTimeout(resolve, 200))]);
    },
  });
  function unnamed() {
    if (closed || single) return;
    newsTold += 1;
    keptPages.clear();
    // (Where the folder is only read again every few seconds, for want of watches, that is no news: a page asks as it is looked at.)
    if (watcher?.mode !== "polling") {
      named.clear();
      pagePictures.lost();
    }
    near.told();
    far.told();
  }
  // A file as a look tells it from what Gallery has: evidenceAt's fields and the time of its last change of any kind; null where no file
  // is, undefined where the disk does not say now.
  const statAt = async (relative) => {
    const stat = await lookAt(path.join(root, ...relative.split("/")), { follow: true, bigint: true });
    if (stat === UNSAID) return undefined;
    return stat?.isFile() ? { ...statEvidence(stat), ctimeMs: Number(stat.ctimeNs) / 1e6 } : null;
  };
  const evidenceNow = (relative) => files.at(folderId, relative)?.evidence ?? null;
  const evidenceHeld = (relative) => evidenceNow(relative) ?? store.light?.evidenceOf(relative) ?? null; // (one with no record too)
  const otherwise = (before, now) => (before && now ? differs(before, now) : before !== now);
  // Paths `paths`, found by a look, taken in by the batches' turn (settle's `options`), `then` after. (Where a look ends: ./folder-look.mjs
  // createPace waits for `done`.)
  const takenIn = (paths, then = () => {}, options = {}) => ({ done: (settling = settling.then(() => settle(paths, options)).catch(warned)).then(() => { if (!closed) then(); }) });
  // Of the documents listed, those with a name of one of files `come` whose own place is empty: moved by copying and deleting (git, a sync
  // client), it may be, and that they went was not told.
  const leftUnnamed = async (come) => {
    const names = new Set(come.filter((relative) => !files.holds(folderId, relative)).map(nameOf));
    const left = new Set();
    if (!names.size) return left;
    const breath = breather();
    const those = [];
    for (const relative of docs.keys()) {
      if (breath.due()) await breath.taken();
      if (names.has(nameOf(relative)) && files.holds(folderId, relative)) those.push(relative);
      if (those.length >= RECHECK_STAT_MOST) break; // (the look over the folder says the rest)
    }
    await eachAtOnce(those, async (relative) => { if ((await statAt(relative)) === null) left.add(relative); }, { atOnce: 16 });
    return left;
  };
  async function nearLook() {
    const since = nearSeen;
    const began = Date.now();
    const paths = new Set();
    const breath = breather();
    const look = async (relative) => {
      const seen = await statAt(relative);
      const known = evidenceNow(relative) ?? usedAs.get(relative);
      if (!seen || (known && differs(known, seen)) || changedSince(seen, since)) paths.add(relative); // (gone; or not said now: asked again, settle)
      if (seen && usedAs.has(relative)) usedAs.set(relative, seen);
    };
    // The documents a page shows, the files opened by their path, what the plain pages loaded.
    const open = new Set([...[...listeners].map((listener) => store.recordOf(listener.slug)?.path), ...explicitNow.keys(), ...explicitGone.keys(), ...[...usedBy.keys()].slice(0, RECHECK_STAT_MOST)].filter(Boolean));
    await eachAtOnce([...open], look, { atOnce: 16 });
    for (const dir of [...new Set(keptLevels())].slice(0, KEEP_MOST)) {
      if (closed) return null;
      if (dir && !readDirs.has(dir)) continue; // (one of 全部文件's the column passes over: its own news below)
      const entries = await readDirents(path.join(root, ...dir.split("/").filter(Boolean))).catch((error) => (saysGone(error) ? null : undefined));
      if (entries === undefined) continue;
      if (entries === null) {
        if (dir) paths.add(dir);
        continue;
      }
      const names = new Set();
      const there = [];
      for (const entry of entries) {
        const relative = dir ? `${dir}/${entry.name}` : entry.name;
        names.add(relative);
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          if (!readDirs.has(relative) && !discovery?.stateOf(relative) && !rules.check(relative, true)) paths.add(relative);
          continue;
        }
        const format = formatOf(entry.name);
        if (!docs.has(relative) && !customs.has(relative) && !rules.check(relative, false) && ((format?.register === "scan" && !skippedFile(relative)) || rules.customOf?.(entry.name))) paths.add(relative);
        else if (there.length < RECHECK_STAT_MOST) there.push(relative);
      }
      for (const relative of [...treeIndex.docsIn(dir).map((doc) => doc.path), ...customTree.docsIn(dir).map((own) => own.path), ...treeIndex.foldersIn(dir), ...customTree.foldersIn(dir)]) if (parentOf(relative) === dir && !names.has(relative)) paths.add(relative);
      await eachAtOnce(there, look, { atOnce: 16 });
      if (breath.due()) await breath.taken();
    }
    if (closed) return null;
    nearSeen = began;
    allFiles?.heard([null]); // (its levels shown asked again)
    return paths.size ? takenIn(paths, undefined, { near: true }) : null;
  }
  async function farLook() {
    const began = Date.now();
    names?.reading(); // (quick open's names: given each level as it is read, as by any whole read)
    const runRules = rulesOf(root, settings);
    const run = createDiscovery({
      root, rules: runRules, read: (dir, options) => { watchBefore(dir); return readWith(root, dir, runRules, options); }, gate, key: id, budget, signal: scanStop.signal,
      onLevel: (dir, user, level) => names?.given(dir, level),
    });
    looking = run;
    const stopped = () => closed || looking !== run;
    let found = null;
    try {
      found = await lookOver({
        run, breath: breather(), stopped,
        statOf: statAt,
        own: {
          files: function* () { yield* docs.keys(); yield* customs.keys(); },
          lists: (relative) => docs.has(relative) || customs.has(relative),
          bare: (relative) => isPreview(customs.get(relative)), // (listed by its name alone: a folder of photos costs no look at each)
          dirs: readDirs, state: (dir) => discovery?.stateOf(dir) ?? null, evidence: evidenceNow,
          // One with no record (./folder-light.mjs; a file of a format of the folder's own): the file it was, by what is held of it, and
          // not written since the folder was last looked over.
          seen: (relative, seen) => {
            const known = store.light?.evidenceOf(relative);
            return !(known && differs(known, seen)) && !changedSince(seen, allSeen);
          },
        },
      });
      if (!found || stopped()) return null; // (a whole read began, which answers it)
      names?.readWhole();
    } catch (error) {
      warned(error);
      found = null;
    } finally {
      if (looking === run) looking = null;
      run.close();
    }
    if (!found) return takenIn(new Set([null])); // (it failed: read again as 刷新 reads it)
    const { paths } = found;
    // The folder itself does not list where it did, or does where it did not: read again as 刷新 reads it.
    const listedBefore = !rootFailed && discovery?.stateOf("") === "read";
    if ((found.root === "failed") === listedBefore) return takenIn(new Set([null]));
    if (found.root !== "failed") {
      // A .gitignore that says otherwise than the one the column goes by: news of it (settle: the folder read again by it).
      for (const dir of runRules.differing(rules)) if (!dir || readDirs.has(dir)) paths.add(dir ? `${dir}/.gitignore` : ".gitignore");
      // The documents opened since the server began (a file written again with its size and time put back too), and those nothing was said of.
      for (const docId of told.keys()) paths.add(store.recordOf(docId)?.path);
      for (const relative of [...explicitNow.keys(), ...explicitGone.keys(), ...askedAgain.paths()]) paths.add(relative);
      // (And the folders that were not there as they were read.)
      for (const gap of gapsList()) if (gap.reason === "changed") paths.add(gap.path);
      paths.delete(undefined);
    }
    const extra = found.whole && (found.extra > 0) !== (extraSeen || extraNames > 0) ? found.extra : null;
    const then = () => {
      allSeen = began;
      allFiles?.heard([null]);
      linksTold([null], true); // (a picture come or gone with no name told: a vault's pages ask again what their links lead to)
    };
    if (paths.size || extra !== null) return takenIn(paths, then, { looked: true, extra });
    then();
    return null;
  }

  // The folder read again now, whole (what a watcher would have said; 刷新, a change of the settings).
  const refresh = () => ready.catch(() => {}).then(() => { meta.forget(); const batch = new Set([null]); return (settling = settling.then(() => settle(batch))); });

  // ---------- renamed or moved outside (3.2 of the plan) ----------
  // Who each file is after a batch is the FileRegistry's (take: store.reconcile, ./file-registry.mjs): a move Gallery said it
  // makes itself (store.expectMove) taken as said, a file told by its evidence (the same inode, size and time on one volume;
  // the same Native ID; the same content hash as Gallery last read or wrote it: a document opened before, or one a write of
  // Gallery's left), the one candidate each way, its id taken along; any other file a new document, any other gone one kept
  // "missing", its history kept under its id.
  // ---------- a folder renamed or moved outside: its icon along (2026-12-06) ----------
  // A folder with an icon (meta.json's dirs) gone in a batch, its documents found again all under one other folder by the same
  // paths below it (a document followed by its evidence, reconcile's `moved`, or a file come at the path below that folder a
  // document gone had below the old one), the one such folder: that folder renamed or moved, its icon and those of the folders
  // under it known under the new path (meta.moveDirs). A folder holding no document is not followed (its icon stays by its
  // path: a folder there again, a branch checked out again, has it back). Before the store takes the batch (its records gone
  // still hold their paths). `done`: what the registry's reconcile said of the batch ({ moved, made, lost }).
  async function followDirs({ moved: all, made, lost: gone }) {
    const moved = all.filter((each) => each.fromFolder === undefined); // one come from another folder (3p) moved no folder of this one
    const icons = await folderMeta.dirIcons().catch(() => ({}));
    const lost = Object.keys(icons).filter((dir) => !shownDirs().has(dir) && goneSync(path.join(root, ...dir.split("/")))).sort((a, b) => a.length - b.length);
    if (!lost.length) return;
    const comeByName = new Map(); // a file come's name -> its paths
    for (const relative of made) {
      const name = nameKey(nameOf(relative));
      comeByName.set(name, [...(comeByName.get(name) ?? []), relative]);
    }
    const isUnder = (relative, dir) => relativeKey(relative).startsWith(`${relativeKey(dir)}/`);
    const done = [];
    for (const dir of lost) {
      if (done.some((each) => isUnder(dir, each))) continue; // moved along with a folder above it
      const own = [...moved.filter(({ from }) => isUnder(from, dir)).map(({ from, to }) => ({ suffix: from.slice(dir.length), to })), ...gone.filter((each) => isUnder(each, dir)).map((each) => ({ suffix: each.slice(dir.length), to: null }))];
      if (!own.length || own.length > RENAME_READS) continue;
      const counts = new Map(); // a candidate folder -> how many of its documents it accounts for
      for (const { suffix, to } of own) {
        const found = new Set();
        const match = (relative) => {
          if (relative.length <= suffix.length || relativeKey(relative.slice(-suffix.length)) !== relativeKey(suffix)) return;
          const candidate = relative.slice(0, relative.length - suffix.length);
          if (candidate && shownDirs().has(candidate) && relativeKey(candidate) !== relativeKey(dir) && !isUnder(candidate, dir)) found.add(candidate);
        };
        if (to) match(to);
        else for (const relative of comeByName.get(nameKey(nameOf(suffix))) ?? []) match(relative);
        for (const candidate of found) counts.set(candidate, (counts.get(candidate) ?? 0) + 1);
      }
      const whole = [...counts].filter(([, count]) => count === own.length).map(([candidate]) => candidate);
      if (whole.length !== 1) continue;
      await folderMeta.moveDirs(dir, whole[0]).catch((error) => logger.warn?.(`[gallery] ${root}: meta.json not written: ${error.message}`));
      done.push(dir);
    }
  }
  // A document renamed or moved (its id along: store.moveDoc): its views made again (its file's name may be its title),
  // its search entry read again; its pages, its open tabs and its address follow it by its id (the workbench told by onTree).
  function followed(docId) {
    markdown?.renamed(docId);
    dataDocs?.forget(docId); // a data file's index read again from its new path when it is next shown
    docChanged(docId);
  }
  /**
   * Document `docId` known at `to` from now on, moved from `from` (relative paths, posix), the store's record moved first
   * (store.moveDoc): Gallery's own rename (a new document's first title, retitleFile below: said beforehand by
   * store.expectMove, so that the watcher's news of it is no rename to follow) and another program's alike. The id stays:
   * what the runtime lists follows (the registry's record moved), its views made again (its file's name may be its title), its
   * search entry read again, the workbench told which document moved (its tree, its row's name read again, its open tabs
   * and its address following the id), its pages told.
   */
  async function docMoved(docId, from, to) {
    return docsMoved([{ docId, from, to }]);
  }
  // Several documents moved at once (a folder renamed: stage P4b), as docMoved tells one.
  async function docsMoved(list) {
    await ready;
    for (const { docId } of list) followed(docId);
    await store.save().catch((error) => logger.warn?.(`[gallery] ${root}: made.json not written: ${error.message}`));
    for (const { docId, from } of list) {
      const format = docs.get(from) ?? store.recordOf(docId)?.format ?? "markdown";
      docs.delete(from);
      list.find((each) => each.docId === docId).format = format;
    }
    for (const { docId, to, format } of list) if (store.fileOf(docId)) docs.set(to, format);
    named.clear();
    onTree(list.map(({ docId }) => docId));
    for (const { docId } of list) if ([...listeners].some((listener) => listener.slug === docId)) announce(docId);
  }
  // A document's version as its pages know it: the edit service's (of the text they see: `source`, its file as read, or
  // read now), or of its file's bytes for one the service does not read (too large, not UTF-8: its read-only page's).
  async function versionNow(docId, source = undefined) {
    if (isWeb(docId)) return webVersion(docId);
    if (isLegacy(docId)) return (await fileVersion(store.fileOf(docId) ?? "")) ?? "";
    // A plain text file's of its bytes up to 20 MB (what its page reads whole, the size tiers of 2026-12-12), of its size and time past.
    if (isText(docId)) return (await fileVersion(store.fileOf(docId) ?? "", TEXT_LIMITED_LIMIT)) ?? "";
    if (isData(docId)) return dataDocs?.version(docId) ?? (await fileVersion(store.fileOf(docId) ?? "")) ?? "";
    // An Excel workbook's of its bytes (its hash) once read, of its size, time and inode before (./folder-sheets.mjs), never read here.
    if (isSheet(docId)) {
      const stat = await fs.stat(store.fileOf(docId) ?? "").catch(() => null);
      return sheetDocs?.version(docId) || (stat ? largeVersion(stat) : "");
    }
    // A Gallery document too large to edit: of its file's size and time, as its read-only page's (documentPage), never parsed.
    const big = isGallery(docId) && store.fileOf(docId) ? await fs.stat(store.fileOf(docId)).catch(() => null) : null;
    if (big && big.size > GALLERY_EDIT_LIMIT) return largeVersion(big);
    const report = await engineOf(docId).read(docId, source ?? undefined).catch(() => null);
    if (report) return report.version;
    const file = store.fileOf(docId);
    return (file && (await fileVersion(file))) || "";
  }
  // A document's pages told its version now, when it is not the one told last (one gone: told "" — its page then shows again, and says so).
  // A text that is not the service's own last write of the file (someone else's) is said so ("other"): a page takes it for
  // no late word of a write of its own, though it reads as one it made a moment ago (docs/editor.md "Someone else's writes");
  // one told while its writer writes on (`early`: ./announce.mjs, a run of writes told before its file was quiet) "other early"
  // ("early" when it is the service's own),
  // which a page takes in only as far as it can without committing first (src/editor/page/autosave.mjs heardEarly).
  async function tell(docId, source = undefined, { early = false, closing = false } = {}) {
    void folderSource?.tell(docId); // its source pages (A5): told by their own stream
    if (![...listeners].some((listener) => listener.slug === docId)) return;
    const version = store.fileOf(docId) ? await versionNow(docId, source) : "";
    const other = typeof source === "string" && version !== "" && !isLegacy(docId) && engineOf(docId).writerOf(docId, source) === null;
    // Someone else's text is told even when it is the version told last: the page may have written a newer one since,
    // whose word never came (an old copy written right after it, the one announcement reading the old copy), as a
    // workspace's announcement tells every write (a page knowing that version already takes it as known). So is the telling that
    // closes a run told early (`closing`, ./announce.mjs), whoever's: its pages, told early, wait for it (autosave.mjs heardEarly),
    // though one of them read that version meanwhile (its pull serves it: editorPage sets `told`), the run ended by its commit.
    if (told.get(docId) === version && !other && !closing) return;
    told.set(docId, version);
    // The reader's write of the file's source (B3, its source view: rewriteFile kind "source") said so ("source"): a page of the
    // document open meanwhile (another window, another computer) forgets its undo (Q13: no step of it knows what the source changed).
    const sourced = !other && typeof source === "string" && version !== "" && engineOf(docId).wroteAs?.(docId, source) === "source";
    // (One of the service's own told early, the reader's commit the file's newest as the run goes on, "early" alone: a page
    // takes only a telling that is not early for the run's end, autosave.mjs runOver.)
    for (const listener of listeners) if (listener.slug === docId) listener.response.write(`data: report ${version}${other ? (early ? " other early" : " other") : sourced ? " source" : early ? " early" : ""}\n\n`);
    // A Gallery document's author's look (its <head>'s gallery:look: an Agent's, 保存为文档版式's) its pages are told as a
    // workspace's doc.json's look is (5a-O): the look they show now, with every "report" (someone else's text, or a version
    // told anew), never only when it differs from one told before: a page served between the write and this (演示视图, the
    // editing page in another tab) would have made the pages open before it miss it (5a-O's review). A page showing that
    // look already does nothing (the kit's ui.js: setLookOn changes nothing, nothing laid out again). Its page takes the write
    // in place (source/units.mjs frameShell: the look is no part of the frame).
    if (isGallery(docId) && typeof source === "string" && version !== "") tellLook(docId, lookOfDoc(await metaOf([docId]), docId, source));
  }

  // ---------- plain .html (stage P5: docs/folders.md "Plain HTML", 2.10 and 3.10 of the plan) ----------
  // A document of the web-html format is shown as it is, on the folder's content source (./content-source.mjs: started at
  // its first page, closed with the runtime), in a page of Gallery's that holds its sandboxed frame (./folder-web.mjs
  // hostPage, src/editor/page/web-page.mjs). Its version (what its stream tells) is of its file's bytes, how many times a
  // file its page loaded changed since this runtime started (the content source's Referers say which: a sheet, a script,
  // its data, a picture, a sheet's font) and the folder's trust: any of them changed, its page is shown again where the
  // reader is. Its history is the file's own text (folder-web.mjs createWebHistory), kept as its page is served and as the
  // file changes once it was opened; never the edit service's (edited() above).
  const isWeb = (docId) => store?.recordOf(docId)?.format === "web-html";
  const webGen = new Map(); // doc id -> how many times a file its page loaded changed
  const usedBy = new Map(); // relative path -> the relative paths of the pages and sheets that loaded it
  const usedAs = new Map(); // relative path -> the file it was then (statAt's: nearLook holds it against the one there now)
  const webPut = new Map(); // relative path -> the picture 换图 put there (webUpload), as it was then (statAt's)
  // Whether `relative` is such a picture, that very file still: the watcher's news of it comes once the page has loaded it (D34: never loaded again for it).
  async function asPut(relative) {
    const now = await statAt(relative);
    if (now && !differs(webPut.get(relative), now)) return true;
    webPut.delete(relative);
    return false;
  }
  const webOpened = new Set(); // doc ids whose page was served: its file's changes kept among its versions from then on
  const webHashes = new Map(); // doc id -> the hash of the text last kept of it
  let content = null;
  let webHistory = null;
  const webHistoryOf = () => (webHistory ??= createWebHistory({ historyOf: (docId) => states.for(docId).history, token: edits.token, base, textOf: webText, write: webWrite }));
  // The folder's trust as settings.json says it now (文件夹设置… writes it while the server runs: the next answer takes it).
  const trustNow = () => {
    try {
      return trustOf(JSON.parse(readFileSync(settingsFile, "utf8"))?.trust);
    } catch {
      return "restricted";
    }
  };
  // The text of a plain page as its history keeps it: the file's own, strictly UTF-8 and 2 MB at most; else null (none kept).
  async function webText(docId) {
    const got = await textOf(docId);
    return got && !got.problem ? got.text : null;
  }
  // A restore's write (the store's fence: a document it knows): false when the file is not `expect` any more, or not written;
  // what the disk refused said as it is (writeRefused: a hard link, another program's open…, the review of MF-3, its third).
  // The reader's own: the watcher's news of it is no one else's write (no sidebar dot).
  async function webWrite(docId, text, expect) {
    const file = store.fileOf(docId);
    if (!file) return false;
    try {
      const written = await mount.write(docId, text, { expect, file, by: "reader" });
      if (written) webHashes.set(docId, hashOf(text));
      return written;
    } catch (error) {
      logger.warn?.(`[gallery] ${root}: not restored (${error.code ?? error.message})`);
      return writeRefused(error) ?? false;
    }
  }
  async function webVersion(docId) {
    const file = store.fileOf(docId);
    const bytes = file ? await fileVersion(file) : null;
    return bytes ? `${bytes}-${webGen.get(docId) ?? 0}-${trustNow() === "trusted" ? "t" : "r"}` : "";
  }
  // The plain pages a change of file `relative` shows again: each that loaded it, or a sheet or a script that did.
  function webUsing(relative) {
    const pages = new Set();
    const seen = new Set([relative]);
    const queue = [relative];
    while (queue.length) {
      for (const from of usedBy.get(queue.shift()) ?? []) {
        if (seen.has(from)) continue;
        seen.add(from);
        queue.push(from);
        const docId = store.idOf(path.join(root, ...from.split("/")));
        if (docId && isWeb(docId)) pages.add(docId);
      }
    }
    return pages;
  }
  // The content source served `relative`, asked for by `from` (a page or a sheet of the folder; null: the frame's own page).
  function served(from, relative) {
    if (!from || from === relative) return;
    if (usedBy.size > 20_000) {
      usedBy.clear();
      usedAs.clear();
    }
    void statAt(relative).then((seen) => { if (seen) usedAs.set(relative, seen); });
    if (!usedBy.has(relative)) usedBy.set(relative, new Set());
    usedBy.get(relative).add(from);
  }
  // Whether the content source may serve `relative` (requestedPath's: no dot name, no ".."): the folder's rules say nothing
  // against it (a tool's folder, a .gitignore, the settings' exclude), it is in no workspace inside the folder, and its real
  // path is still in the folder, every part of that real path as clean (a link, a Windows short name like GIT~1, a case
  // written otherwise: what is read is what is checked). The real path, or null.
  // A file opened by itself (2b: `looseOne`) grants its content source the file itself and the assets/
  // beside it alone (its places' resource root), never another file of the folder it is in: that folder was never added
  // (Astra's security review of 2026-12-12, its high: the source served the whole folder by its rules). By real paths: the
  // file's own, or one inside the real assets/ (a link of the folder's to elsewhere in it is still the folder's, held below).
  // assets/ itself must be the folder's own directory of that name, its real path the real folder's assets: assets/ a link or a
  // junction (to the folder itself, `assets -> .`, or to another folder in it, `assets -> private/`) grants nothing under it,
  // or every file beside the page would be read as assets/<name> (the review of 2026-12-12).
  // Its folder added, the folder's runtime takes the file in (projects.mjs resolveFolder, adoptLoose) and its rules apply.
  async function grantedAlone(relative, real) {
    if (relative !== single.name && !relative.startsWith("assets/")) return false;
    const [file, assets, base] = await Promise.all([fs.realpath(path.join(root, single.name)).catch(() => null), fs.realpath(resourceRoot).catch(() => null), realRoot()]);
    const key = folderKey(real);
    if (file && key === folderKey(file)) return true;
    if (!assets || folderKey(assets) !== folderKey(path.join(base, "assets"))) return false;
    const outer = folderKey(assets);
    return key.startsWith(outer.endsWith(path.sep) ? outer : outer + path.sep);
  }
  async function servable(relative) {
    if (rules.check(relative, false) || (await inWorkspace(relative)) === true) return null;
    nearby?.asked(relative); // FA4: one the next line refuses noted
    if (looseOne && relative !== single.name && !relative.startsWith("assets/")) return null;
    const real = await inFolder(path.join(root, ...relative.split("/")));
    if (!real) return null;
    if (looseOne && !(await grantedAlone(relative, real))) return null;
    const inner = path.relative(await realRoot(), real).split(path.sep).join("/");
    if (!inner || inner.startsWith("../") || inner === "..") return null;
    if (inner !== relative && (inner.split("/").some((part) => part.startsWith(".")) || rules.check(inner, false) || (await inWorkspace(inner)) === true)) return null;
    return real;
  }
  // The ports the other folders' content sources keep (their content.json): a port given at random is never one of them, whose
  // origin holds that folder's pages' localStorage.
  const portsKept = async () => {
    const kept = new Set();
    const parent = path.dirname(state);
    for (const name of await fs.readdir(parent).catch(() => [])) {
      if (path.join(parent, name) === state) continue;
      const port = await fs.readFile(path.join(parent, name, "content.json"), "utf8").then((text) => Number(JSON.parse(text)?.port), () => 0).catch(() => 0);
      if (port) kept.add(port);
    }
    return kept;
  };
  const contentSource = () => (content ??= createContentSource({ id, servable, trust: trustNow, onServed: served, portFile: path.join(state, "content.json"), avoid: portsKept, logger }));
  // A plain page's file taken (the watcher's news of it, or of a file its page loaded): its text kept among its versions once
  // it was opened (someone else's write: 外部), the sidebar's dot when it changed, its pages told.
  async function webTaken(docId) {
    if (webOpened.has(docId) || [...listeners].some((listener) => listener.slug === docId)) {
      const text = await webText(docId);
      if (text !== null) {
        const hash = hashOf(text);
        if (webHashes.has(docId) && webHashes.get(docId) !== hash) onUpdated(docId);
        webHashes.set(docId, hash);
        await webHistoryOf().keep(docId, text);
      }
    }
    await tell(docId);
  }
  // The folder's trust changed (settings.json): every plain page open shown again under its new policy.
  const trustChanged = () => {
    for (const docId of new Set([...listeners].map((listener) => listener.slug))) if (isWeb(docId)) void tell(docId);
  };
  // A plain page's page of Gallery's (above): its frame's address on the content source (framed by the origin this request
  // came to), its title (the file's <title>, else its name), its icon, its version; served under hostPolicy.
  async function webPage(docId, request) {
    const record = factsOf(docId);
    const file = record && store.fileOf(docId);
    if (!file || !(await fs.stat(file).catch(() => null))) return null;
    const source = contentSource();
    const src = await source.address(record.path, `http://127.0.0.1:${request.socket.localPort}`);
    const text = await webText(docId);
    webOpened.add(docId);
    if (text !== null) {
      webHashes.set(docId, hashOf(text));
      void webHistoryOf().keep(docId, text, { kind: "write" });
    }
    const title = (text !== null ? webTitleOf(text) : "") || nameOf(record.path).replace(/\.html?$/i, "");
    const version = await webVersion(docId);
    told.set(docId, version);
    const [editor, meta] = await Promise.all([editorStamp(), metaOf([docId])]);
    const trust = trustNow();
    // Its one script (web-page.mjs) by a nonce of the answer's: nothing of the file's is in its markup but its title, as text.
    const nonce = freshNonce();
    // Its words changed where they stand (W3's 改字, W5's 换图): a file of 2 MB at most, the token the live preview's requests carry
    // with it; none past it (the top bar says the page is only shown: web-page.mjs barOf's readOnly).
    const size = (await fs.stat(file).catch(() => null))?.size ?? Infinity;
    // A file in a version store's own folder (.git: A3's readOnlyOf "vcs") none either: shown and noted, never written (hi-title's
    // review: its title, like its words, asked as editable and refused at the mount), its page saying so (`held`).
    const held = readOnlyOf(docId);
    const edit = size <= EDIT_MOST && !held ? { token: edits.token, name: nameOf(record.path).replace(/\.html?$/i, "") } : null;
    const body = hostPage({ docId, title, icon: iconOf(meta, docId), src, origin: source.origin, trust, version, lang: htmlLang(fileLanguage()), module: `/__gallery/edit/v/${editor}/src/editor/page/web-page.mjs`, nonce, edit, held, notes: { token: edits.token, version: (await mount.version(docId).catch(() => null))?.source ?? "" } });
    return { body, policy: `${hostPolicy(trust, source.origin)}; script-src 'nonce-${nonce}'; object-src 'none'; base-uri 'none'; form-action 'none'` };
  }

  // ---------- a plain page's 批注 (MF-12: docs/folders.md "Notes on a plain page", ./web-notes.mjs) ----------
  // Kept in its state (documents/<file id>/annotations.json), read and written through /__gallery/edit/annotations as a Gallery
  // document's are (its page's requests, the workbench's, gallery notes'), where its file is read for where their words are in
  // it (the folder's parse worker for notes, a lane apart from its editing's: placesInWorker), its version the mount's of the same
  // bytes (read again where another program wrote between the two reads).
  let webNotes = null;
  const webNotesOf = () => (webNotes ??= createWebNotes({
    fileOf: (docId) => states.for(docId).annotations,
    read: async (docId) => {
      if (!isWeb(docId) || !store.fileOf(docId)) return null;
      for (let attempt = 0; attempt < 3; attempt++) {
        const before = await mount.version(docId);
        if (!before) return null;
        const text = await webText(docId);
        const after = await mount.version(docId);
        if (after?.source === before.source) return { text, version: before.source };
      }
      return { text: null, version: (await mount.version(docId))?.source ?? "" };
    },
    places: (text, anchors) => placesInWorker(text, anchors, { lane: `${folderId}#notes` }),
    titleOf: async (docId) => {
      const text = await webText(docId);
      return (text !== null ? webTitleOf(text) : "") || nameOf(store.recordOf(docId)?.path ?? "").replace(/.html?$/i, "");
    },
    pathOf: (docId) => store.fileOf(docId) ?? "",
    valid: (docId) => DOC_ID.test(docId) && isWeb(docId),
    // Its recent versions (folder-web.mjs createWebHistory, read only here): 待你确认's 对比 and the reader's own edits of 复制批注 (W6).
    history: {
      keep: (docId, text) => webHistoryOf().keep(docId, text, { kind: "write" }),
      list: (docId) => listVersionsIn(states.for(docId).history),
      read: (docId, id) => readVersionIn(states.for(docId).history, id),
    },
  }));

  // ---------- 批注 of every format that keeps them (./folder-notes.mjs) ----------
  // Its routes (/__gallery/edit/annotations, /__gallery/edit/settle), a command's ask (askedHere), the check after a write (the
  // announcer's tell) and the pages told (the events' listeners), by the kind of the format its record says: a Gallery document's
  // its engine's, a plain page's its store's above, a Markdown file's the Markdown engine's (md-notes-server: the .md never
  // written by them). A format with none keeps no 批注 here.
  const folderNotes = createFolderNotes({
    kinds: { "gallery-html": galleryNotesKind(() => galleryEdits), "web-html": webNotesKind(webNotesOf, () => edits.token), markdown: markdownNotesKind(() => edits) },
    formatOf: (docId) => store?.recordOf(docId)?.format,
    detect: detectOpened,
    check: (request, limit) => edits.check(request, limit),
    token: () => edits.token,
    states,
    listeners,
    watch,
    closed: () => closed,
    logger,
    root,
  });

  // ---------- a plain page's words changed where they stand (W3: docs/folders.md "Words changed where they stand") ----------
  // Its page (web-page.mjs, web-inplace.mjs) shows the file as it is (its scripts running, the live preview); its host page alone
  // (Gallery's origin, the token: OWN above; never the frame, whose words are the page's) asks POST /__gallery/folder/web-edit
  //   target { slug, shown, anchor: { quote, prefix, suffix, hint }, run? }  what words the reader selected are in the file and whether
  //                        they edit (src/formats/web-html/target.mjs webTarget, in the folder's worker: a page too costly to parse
  //                        refused, never the server held): the anchor cleaned as a note's is, looked for in the file as it is
  //                        now, the version the page shows (`shown`, the mount's source) its: { ok, version, target } (target
  //                        { editable: false, reason: "changed" } when the page shows another version than the file is now);
  //                        `run` the frame's word of the paragraph the selection starts in (W4b: ../shared/web-run.mjs cleanRun;
  //                        none that is not one), whether the page shows it as the file has it (the whole paragraph's card)
  //   target { slug, target: "title", shown }  the page's <title> (hi-title: 「···」 › 修改网页标题): whether it edits, its words as the
  //                        file has them (webTitleQuery below), of the version the page shows alone
  //   write { slug, version, request, edits: [one operation] }  one text (op "text", its ordinal), the <title> (op "title"), one paragraph's texts (op
  //                        "paragraph", its first text's ordinal, its signature, each text's words before and after: W4, put.mjs;
  //                        it may drop its emptied inline elements: `drop`, their places among its elements)
  //                        or one picture's address (op "attribute", kind "image": W5's 换图) written by the DocumentService's
  //                        commit (its version held to the file's: another version, a conflict, nothing written; the plan made in
  //                        the worker of the file as it is, src/formats/web-html/put.mjs, the projection's table its own, nothing
  //                        of the frame's offsets taken; the history kept before and after it), its pages told: { ok, wrote,
  //                        version, sse } — `sse` the version the stream tells of the file as written (null when the file is not
  //                        those bytes any more, or a file the page loads or the folder's trust changed meanwhile: the page shows
  //                        itself again, never taking another's write for its own) — or { ok, wrote: false, conflicts } or
  //                        { ok: false, reason }
  // Any other action: 400 operation (the old edit mode's open, edit, state and close among them: it is gone).
  const sourceHash = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);
  const validVersion = (version) => Boolean(version) && typeof version === "object" && !Array.isArray(version) && VERSION_PARTS.every((part) => typeof version[part] === "string" && version[part].length <= 200);
  const EDIT_REQUEST = /^[\w-]{8,64}$/;
  // Whether doc `docId` is a plain page for sure: detected by reading the file (never by its first 8 KB alone), web-html still.
  async function webSettled(docId) {
    const file = store.fileOf(docId);
    if (!file || !isWeb(docId)) return false;
    await detectOpened(docId);
    if (!isWeb(docId)) return false;
    const found = await detection.detect(docId, file, { limit: GALLERY_READ_LIMIT, plainLimit: FOLDER_READ_LIMIT });
    return found.sure === true && found.format === "web-html";
  }
  // Doc `docId` read for editing: its bytes and its version of those bytes (read again when another program wrote between the two
  // reads), projected in the worker: { ok: true, html, table, title, page, editable, based, version }, or { ok: false, reason }
  // (a picture's upload asks it whether the page has a <base href>: webUpload).
  async function webProjected(docId) {
    const file = store.fileOf(docId);
    if (!file) return { ok: false, reason: "missing" };
    for (let attempt = 0; attempt < 4; attempt++) {
      const bytes = await fs.readFile(file).catch(() => null);
      if (!bytes) return { ok: false, reason: "missing" };
      if (bytes.length > EDIT_MOST) return { ok: false, reason: "large" };
      const version = await mount.version(docId);
      if (!version) return { ok: false, reason: "missing" };
      if (version.source !== `h:${sourceHash(bytes)}`) continue;
      const projected = await projectInWorker(new Uint8Array(bytes), { lane: folderId });
      if (!projected.ok) return projected;
      if (projected.html === null) return { ok: false, reason: projected.page ?? "unstable" };
      return { ...projected, version };
    }
    return { ok: false, reason: "busy" };
  }
  async function webEditRoute(body, request) {
    if (!request || !body || typeof body !== "object") return [400, { ok: false, reason: "body" }];
    const slug = body.slug;
    if (typeof slug !== "string" || !DOC_ID.test(slug) || !store.recordOf(slug)) return [404, { ok: false, reason: "missing" }];
    if (body.action === "target") return webEditTarget(slug, body, request);
    if (body.action === "write") return webEditLive(slug, body, request);
    return [400, { ok: false, reason: "operation" }];
  }
  // The edit target of words selected in doc `slug`'s live preview (W3, above): never of the frame's word alone (its anchor is
  // the page's words, looked for in the file), of the version the page shows alone.
  /** How much of a page is read for a script of its own before the frame's (pageScriptFirst): its head, as the content source reads it. */
  const PAGE_FIRST_SCAN = 1024 * 1024;
  async function webEditTarget(slug, body, request) {
    if (typeof request.headers.origin !== "string" || !GALLERY_ORIGIN.test(request.headers.origin)) return [403, { ok: false, reason: "origin" }];
    if (!isWeb(slug)) return [409, { ok: false, reason: "format" }];
    if (body.target === "title") return webTitleQuery(slug, body);
    const raw = body.anchor && typeof body.anchor === "object" ? body.anchor : null;
    if (!raw || typeof raw.quote !== "string" || raw.quote.length > QUOTE_MOST * 4 || typeof body.shown !== "string") return [400, { ok: false, reason: "body" }];
    const anchor = cleanWebAnchor({ ...raw, kind: "web" }, { page: true });
    if (!anchor) return [400, { ok: false, reason: "body" }];
    const run = cleanRun(body.run);
    if (run) anchor.run = run;
    const refused = (version, reason) => [200, { ok: true, version, target: { editable: false, reason } }];
    // Words past a note's quote are none the card edits (cleanWebAnchor would cut them: a part of them taken for the whole).
    if (tidyLines(raw.quote).length > QUOTE_MOST) return refused(await mount.version(slug), "long");
    const file = store.fileOf(slug);
    if (!file) return [404, { ok: false, reason: "missing" }];
    for (let attempt = 0; attempt < 4; attempt++) {
      const bytes = await fs.readFile(file).catch(() => null);
      const version = bytes ? await mount.version(slug) : null;
      if (!bytes || !version) return [404, { ok: false, reason: "missing" }];
      if (bytes.length > EDIT_MOST) return refused(version, "large");
      if (version.source !== `h:${sourceHash(bytes)}`) continue;
      if (version.source !== body.shown) return refused(version, "changed");
      if (readOnlyOf(slug)) return refused(version, "readonly"); // .git's (A3): shown, never written (hi-title's review)
      if (!(await webSettled(slug))) return refused(version, "unsure");
      // Words of a page whose own script runs before the frame's (D30): never edited in place, whatever its frame says.
      if (anchor.target !== "element" && pageScriptFirst(bytes.subarray(0, PAGE_FIRST_SCAN).toString("latin1"))) return refused(version, "first");
      return [200, { ok: true, version, target: await targetInWorker(new Uint8Array(bytes), anchor, { lane: folderId }) }];
    }
    return [409, { ok: false, reason: "busy" }];
  }
  // The page's <title> (hi-title: the top bar's 「···」 › 修改网页标题; target { slug, target: "title", shown }): whether it edits and
  // its words as the file has them (src/formats/web-html/target.mjs webTitleTarget, in the worker), of the file as it is now and
  // only where that is the version the page shows (`shown`, else `changed`: the words the reader sees in the breadcrumb are of
  // another version's title, never written over one the reader never saw), 2 MB at most (`large`): { ok, version, target }.
  async function webTitleQuery(slug, body) {
    if (typeof body.shown !== "string") return [400, { ok: false, reason: "body" }];
    const refused = (version, reason) => [200, { ok: true, version, target: { kind: "title", editable: false, reason } }];
    const file = store.fileOf(slug);
    if (!file) return [404, { ok: false, reason: "missing" }];
    for (let attempt = 0; attempt < 4; attempt++) {
      const bytes = await fs.readFile(file).catch(() => null);
      const version = bytes ? await mount.version(slug) : null;
      if (!bytes || !version) return [404, { ok: false, reason: "missing" }];
      if (bytes.length > EDIT_MOST) return refused(version, "large");
      if (version.source !== `h:${sourceHash(bytes)}`) continue;
      if (version.source !== body.shown) return refused(version, "changed");
      if (readOnlyOf(slug)) return refused(version, "readonly"); // .git's (A3): shown, never written (hi-title's review)
      if (!(await webSettled(slug))) return refused(version, "unsure");
      return [200, { ok: true, version, target: await targetInWorker(new Uint8Array(bytes), { target: "title" }, { lane: folderId }) }];
    }
    return [409, { ok: false, reason: "busy" }];
  }
  // One text written from doc `slug`'s live preview (W3, above), one paragraph's (W4b: the whole paragraph's card), one picture's
  // address (W5's 换图) or the page's <title> (hi-title), or one link's (hi-pick's 改链接: a relative one held to the folder the preview serves, put.mjs addressProblem's
  // `inside`, refused before anything is read), by webEditWrite.
  async function webEditLive(slug, body, request) {
    if (typeof request.headers.origin !== "string" || !GALLERY_ORIGIN.test(request.headers.origin)) return [403, { ok: false, reason: "origin" }];
    const operations = webOperations(body);
    // One text (改字), one paragraph (W4b), the title, or one picture's or link's address (换图, W5; 改链接, hi-pick).
    const one = operations?.length === 1 ? operations[0] : null;
    if (!one || !(one.op === "text" || one.op === "paragraph" || one.op === "title" || (one.op === "attribute" && (one.kind === "image" || one.kind === "link")))) return [400, { ok: false, reason: "operation" }];
    if (one.op === "attribute" && one.kind === "link") {
      const record = store.recordOf(slug);
      const problem = addressProblem("link", one.after, depthOf({ relativePath: record?.path ?? "" }), { inside: true });
      if (problem) return [409, { ok: false, reason: "refused", refused: [{ block: null, unit: null, reason: problem }] }];
    }
    return webEditWrite(slug, body, operations);
  }
  // The version the stream tells of doc `docId` as Gallery just wrote it (webVersion's of the very bytes of version source
  // `source`), or null: the file another's bytes now, past FOLDER_READ_LIMIT (its version of its size and time), or a file the
  // page loads or the folder's trust changed since `gen` and `trust` were read (the stream told, or will tell, that too).
  async function ownVersion(docId, source, gen, trust) {
    const file = store.fileOf(docId);
    const bytes = file ? await fs.readFile(file).catch(() => null) : null;
    if (!bytes || bytes.length > FOLDER_READ_LIMIT || `h:${sourceHash(bytes)}` !== source) return null;
    if ((webGen.get(docId) ?? 0) !== gen || trustNow() !== trust) return null;
    return `${versionOf(bytes)}-${gen}-${trust === "trusted" ? "t" : "r"}`;
  }
  // Gallery's own write of plain page `docId`'s words (of version source `source`): what it is said for sure of the file as it is
  // now (html-detect.mjs remember), so that the next open or write reads and parses nothing for its detection (MF-5b's review,
  // its seventh). A text's words make no declaration (put.mjs escapes each < it writes): a plain page it was, one it stays.
  // Only of the very bytes written (their hash the answer's, the file's size and time the same before and after the read), and
  // the hash kept: the watcher's news of the write leaves the detection sure only while the file holds those bytes (take above).
  async function rememberWritten(docId, source) {
    const file = store.fileOf(docId);
    const stat = file ? await fs.stat(file).catch(() => null) : null;
    if (!stat) return;
    const bytes = await fs.readFile(file).catch(() => null);
    const again = await fs.stat(file).catch(() => null);
    if (!bytes || !again || again.size !== stat.size || again.mtimeMs !== stat.mtimeMs || `h:${sourceHash(bytes)}` !== source) return;
    detection.remember(docId, "web-html", stat, { written: source });
  }
  // The operations of a write's body (its `edits`, at most EDITS_MOST; or the one of its own fields, MF-5b's form), each of its
  // own fields alone (never the frame's offsets: put.mjs finds a text by its ordinal in its own reading, a picture or a link by
  // its ordinal among its kind), or null for one that is not such.
  const EDITS_MOST = 4;
  // A paragraph's words (W4: one string a text, RUN_TEXTS_MOST at most, as many after as before, EDIT_MOST each and in all).
  const paragraphWords = (before, after) => {
    if (!Array.isArray(before) || !Array.isArray(after) || before.length < 1 || before.length > RUN_TEXTS_MOST || after.length !== before.length) return false;
    let total = 0;
    for (let index = 0; index < before.length; index++) {
      if (typeof before[index] !== "string" || typeof after[index] !== "string") return false;
      total += before[index].length + after[index].length;
    }
    return total <= EDIT_MOST * 2;
  };
  function webOperations(body) {
    const given = Array.isArray(body.edits) ? body.edits : [body];
    if (!given.length || given.length > EDITS_MOST) return null;
    const out = [];
    for (const each of given) {
      if (!each || typeof each !== "object") return null;
      const { op, ordinal, before, after, kind, signature, drop } = each;
      if (op === "paragraph") {
        if (!Number.isSafeInteger(ordinal) || ordinal < 0 || typeof signature !== "string" || !signature || signature.length > RUN_SIGNATURE_MOST || !paragraphWords(before, after)) return null;
        // Its emptied inline elements dropped (hi-put: put.mjs's `drop`), places among its elements, ascending, each once.
        if (drop !== undefined && !dropShaped(drop)) return null;
        out.push({ op, ordinal, signature, before: [...before], after: [...after], ...(drop?.length ? { drop: [...drop] } : {}) });
        continue;
      }
      if (typeof before !== "string" || typeof after !== "string" || before.length > EDIT_MOST || after.length > EDIT_MOST) return null;
      const counted = Number.isSafeInteger(ordinal) && ordinal >= 0;
      if (op === "title") out.push({ op, before, after });
      else if (op === "text" && counted) out.push({ op, ordinal, before, after });
      else if (op === "attribute" && counted && Object.hasOwn(ELEMENT_KINDS, kind)) out.push({ op, kind, ordinal, before, after });
      else return null;
    }
    return out;
  }
  // What a conflict of an operation is said of: the title, a text's ordinal, a picture's or a link's ("image:2"), a paragraph's
  // ("paragraph:" its first text's ordinal).
  const operationKey = (operation) => (operation.op === "title" ? "title" : operation.op === "attribute" ? `${operation.kind}:${operation.ordinal}` : operation.op === "paragraph" ? `paragraph:${operation.ordinal}` : operation.ordinal);
  // Operations `operations` (webOperations' of `body`) written to doc `slug` as the live preview asked (webEditLive).
  async function webEditWrite(slug, body, operations) {
    const { version, request: requestId } = body;
    if (!validVersion(version) || typeof requestId !== "string" || !EDIT_REQUEST.test(requestId)) return [400, { ok: false, reason: "body" }];
    if (!isWeb(slug)) return [409, { ok: false, reason: "format" }];
    if (!(await webSettled(slug))) return [409, { ok: false, reason: "unsure" }];
    // Of another version of the file than the one it is now (its bytes or its reading): a conflict, nothing planned, never a guess
    // (the DocumentService holds a write to it all the same, under the file's lock).
    const current = await mount.version(slug);
    if (!current) return [404, { ok: false, reason: "missing" }];
    if (current.source !== version.source || current.interpretation !== version.interpretation) return [200, { ok: true, wrote: false, version: current, conflicts: operations.map((operation) => ({ key: operationKey(operation), status: "conflict", reason: "changed" })) }];
    const gen = webGen.get(slug) ?? 0;
    const trust = trustNow();
    const answer = await service.commit({ fileId: slug, version, requestId, operations: { settled: true, edits: operations }, by: "reader" });
    if (!answer.ok) return [answer.reason === "missing" ? 404 : 409, answer];
    if (!answer.wrote) return [200, { ok: true, wrote: false, version: answer.version, conflicts: answer.conflicts ?? [] }];
    // The reader's own write: the watcher's news of it no one else's (no sidebar dot), its text among the versions already (the
    // commit's), its pages told, the version the stream tells of these very bytes the page's (its own write known as its own).
    const text = await webText(slug);
    if (text !== null) webHashes.set(slug, hashOf(text));
    webOpened.add(slug);
    const sse = await ownVersion(slug, answer.version.source, gen, trust);
    await rememberWritten(slug, answer.version.source);
    await tell(slug);
    return [200, { ok: true, wrote: true, version: answer.version, sse }];
  }

  // ---------- CSV and JSONL (stage P7: docs/folders.md "CSV and JSONL", 2.11 of the plan) ----------
  // A document of the csv or jsonl format is shown by the data viewer (src/editor/page/data-view/), its rows read a window
  // at a time by ./folder-data.mjs, never written (sorting and filtering are the page's view alone). Its version is of its
  // index's generation, size and time; the watcher's news of its file has it go on from its last row (appended: a log
  // followed) or read it anew, its pages told. Its history keeps the file's own text up to 2 MB (as a plain page's: the
  // text kept as its page is served and, at most every DATA_KEEP_EVERY ms, as it changes while it was opened).
  const isData = (docId) => DATA_FORMATS.has(store?.recordOf(docId)?.format);
  // A plain text file (MF-1: the text, json and yaml formats): its version of its file's bytes (versionNow), its pages told by the
  // text surface's (./folder-text.mjs taken), no engine's announcement.
  const isText = (docId) => formatById(store?.recordOf(docId)?.format)?.planner === "text";
  // A JSON (a text of its own planner whose page has a tree: MF-7), whose tree's 展开层级 its page is given and told (0.5.2).
  const isJson = (docId) => store?.recordOf(docId)?.format === "json";
  // One whose text edits on its page (MF-3: a .txt or .log), whose versions are kept and restored.
  const textEdits = (docId) => isText(docId) && formatById(store?.recordOf(docId)?.format)?.textEdit === true;
  // An Excel workbook (the registry's row of bytes: docs/folders.md "Excel workbooks"): shown by ./folder-sheets.mjs, written by its edits alone.
  const isSheet = (docId) => formatById(store?.recordOf(docId)?.format)?.binary === true;
  const SHEET_READ_ONLY = "这个工作簿只能看，不能改";
  // A refusal of a route of the engines that writes document `docId`'s content, for a plain text file (its own routes write it) and
  // an Excel workbook (its one route writes it: sheetEdit), or null.
  const refuseText = (docId) => (typeof docId === "string" && DOC_ID.test(docId) && isSheet(docId) ? [400, { ok: false, reason: "format", ...saying(SHEET_READ_ONLY) }]
    : typeof docId === "string" && DOC_ID.test(docId) && isText(docId) ? [400, { ok: false, reason: "format", ...saying("这种文件在 Gallery 里只能看，不能改") }] : null);
  // A refusal of request `pathname` of the runtime's own (OWN_ROUTES) whose body names an Excel workbook, but those SHEET_ROUTES allows; or null.
  const refuseUnwritten = (pathname, body) => ([body?.slug, body?.doc].some((named) => typeof named === "string" && DOC_ID.test(named) && isSheet(named)) && !SHEET_ROUTES.has(pathname)
    ? [400, { ok: false, reason: "format", ...saying(SHEET_READ_ONLY) }] : null);
  // The text surface (./folder-text.mjs), once the folder is read (its store, its mount).
  let folderText = null;
  const textDocs = () => (folderText ??= createFolderText({
    service,
    mount: { version: (docId, options) => mount.version(docId, options), write: (docId, text, options) => mount.write(docId, text, options) },
    store: { fileOf: (docId) => store.fileOf(docId), recordOf: (docId) => store.recordOf(docId) },
    states, textOf, tell, told: (docId, version) => told.set(docId, version), onUpdated, token: edits.token, base, keepEvery: DATA_KEEP_EVERY, platform: store.platform, logger,
    held: (docId) => readOnlyOf(docId), // A3: shown, never edited (.git's, sniffed text's)
    rawOf: (docId, options) => markdownRaw(docId, options), // A6: a Markdown shown as its raw text
    sourceEdits: (docId, read) => sourceDocs().editsOf(docId, read), // B3: whether a source page edits its file
  }));
  // The surface's address (kit/surface/surface.js, src/render/surface-build.mjs), stamped by its files (the release's: release.json's).
  const surfaceAddress = async () => `/kit/surface/surface.js?v=${packageStamps?.surface ?? (await stampOf(surfaceFiles(kitPublicDirectory)))}`;
  // A plain text file's page (./folder-text.mjs textPage: three scripts), or null.
  async function textViewPage(docId) {
    const record = factsOf(docId);
    if (!record) return null;
    const [editor, surface] = await Promise.all([editorStamp(), surfaceAddress()]);
    const look = await textSizeOf(docId);
    const levels = isJson(docId) ? await jsonLevelOfDoc(docId) : null;
    const page = await textDocs().page(docId, { surface, module: `/__gallery/edit/v/${editor}/src/editor/page/text-view/index.mjs`, streamModule: `/__gallery/edit/v/${editor}/src/editor/page/text-view/stream.mjs`, lang: htmlLang(fileLanguage()), name: record.name, path: record.path, ref: await refPathOf({ root, relative: record.path, loose: looseOne, roots: () => libraryOf().roots() }), look, levels });
    return page ? nonced(page, 3) : null;
  }
  // The source view (A5, ./folder-source.mjs): a document's file as it is, on the text page read only; nothing of it written.
  let folderSource = null;
  const sourceDocs = () => (folderSource ??= createFolderSource({
    store: { fileOf: (docId) => store.fileOf(docId), recordOf: (docId) => store.recordOf(docId) },
    textOf,
    // A Markdown's view as its pages see it now (its shadow ids as the engine's table has them, nothing of it settled: no `file`).
    viewOf: async (docId, read) => (markdown && !read.problem ? markdown.view(read.text, docId).view : null),
    logger,
    // B3: a Markdown's source edited (./markdown-source-edit.mjs) in its file's queue, its requests' receipts the DocumentService's.
    // B4: a CSV's or JSONL's raw lines (./folder-data-source.mjs rawSourceEditor), written as a data file's edit is (editData: its
    // versions before and after, its table pages told), in its own queue inside the file's (folder-data.mjs rawEdit).
    editors: { markdown: markdownSourceEditor({ engineOf, rawOf: (docId) => markdownRaw(docId), heldOf: readOnlyOf }), csv: rawLines(), jsonl: rawLines() },
    queue: (docId, run) => mount.queue(docId, run),
    receipts: {
      answered: (docId, id, digest) => mount.answered(docId, id, digest, states.for(docId).receipts),
      keep: (docId, id, digest, answer) => mount.keep(docId, id, digest, answer, states.for(docId).receipts),
    },
    versionOf: (docId, bytes) => mount.version(docId, { bytes }),
    after: (docId) => sourceWritten(docId),
  }));
  // A document's source written by its source view (B3): its search index, and its document pages told at once (the announcer: a
  // write of the service's own, its pages told "report <version> source", tell below: their undo forgotten, Q13), as the watcher
  // would tell them a moment later.
  // A data file's (B4) was told its table pages by its edit (editData: tell, its stream's "report"): never the announcer, the edit
  // engine's documents' (a data file's page listens among the document's listeners all the same).
  function sourceWritten(docId) {
    docChanged(docId);
    if (isData(docId)) return;
    if ([...listeners].some((listener) => listener.slug === docId)) announce(docId);
    else folderNotes.afterWrite(docId); // its 批注 checked all the same, its source page open alone (announce's tell checks them else)
  }
  // The writer of a data file's raw lines (B4: the source-edit route's, which holds the file's queue: editData taken in it, never
  // mount.coordinate again, which would wait for itself).
  function rawLines() {
    return rawSourceEditor({
      heldOf: readOnlyOf,
      dialectOf: (docId) => dataOf().rawEditable(docId),
      edit: (docId, batch) => editData({ slug: docId, ...batch }, "rawEdit"),
    });
  }
  // Whether Markdown document `docId` is shown as its raw text, never as a document (A6; docs/folders.md "A file shown as its text"):
  // { reason, limit? } or null. `large`: past FOLDER_READ_LIMIT (2 MB), not one byte of it read; `encoding`: not UTF-8; `slow`: the worker took
  // longer than its limit to read it, or ran out of its heap (`limit`: the seconds; md-parse-bound); `heavy`: its view is read but its page
  // would weigh past what the server makes (bounded.mjs pageMost). `cheap`: the first two alone, by its size and its bytes, no parse (a
  // source page asking again as its file changes: it opens nothing of the engine's); the other two read its view, which the editor's
  // page reads at once for a file that is not one of them.
  // The full check's last answer of each document, by its text's hash (B3): a file too costly to read has its view parsed again each
  // time it is asked (a view past the weight kept is never kept), and its page, its source page's reads and the source edit's writer
  // (markdownSourceEditor's why) each ask it; once per text. A file changed is checked again (its page reads it again as it changes).
  // Kept only where the answer is the text's alone: none, or `heavy` (its view's weight). `slow` is the machine's moment as much as the
  // text's (a busy machine's worker past its time): never kept here, the bounded reader's own memory of the text (COSTLY_FOR, 10 min)
  // answers it at once meanwhile, and a quiet machine reads it as a document again after (the review of B3: kept by the hash, one busy
  // moment left the file its raw text and its source read only, `costly`, until the file changed or the server restarted).
  const rawChecked = new Map(); // doc id -> { hash, answer }
  async function markdownRaw(docId, { cheap = false } = {}) {
    const record = factsOf(docId);
    if (!record || record.format !== "markdown") return null;
    const read = await textOf(docId).catch(() => null);
    if (!read) return null;
    if (read.problem === "large" || read.problem === "encoding") return { reason: read.problem };
    if (cheap || !markdown) return null;
    const hash = createHash("sha256").update(read.text).digest("hex");
    const checked = rawChecked.get(docId);
    if (checked?.hash === hash) return checked.answer;
    const costlyOf = markdown.view(read.text, docId).view.costly;
    const answer = !costlyOf ? null : costlyOf.weight !== undefined ? { reason: "heavy" } : { reason: "slow", limit: Math.round((costlyOf.limit ?? 0) / 1000) };
    rawChecked.delete(docId);
    if (answer?.reason === "slow") return answer;
    rawChecked.set(docId, { hash, answer });
    if (rawChecked.size > 64) rawChecked.delete(rawChecked.keys().next().value);
    return answer;
  }
  // Doc `docId`'s source page (?view=source or ?view=raw: its face, the one its format has), or null. `fallback`: markdownRaw's answer where
  // the caller has it (the document's own page: the file shown as its raw text); else the cheap one for a Markdown file.
  async function sourceViewPage(docId, face, fallback = undefined) {
    const record = factsOf(docId);
    if (!record || sourceDocs().faceOf(docId) !== face) return null;
    const raw = fallback === undefined ? await markdownRaw(docId, { cheap: true }) : fallback;
    const [editor, surface] = await Promise.all([editorStamp(), surfaceAddress()]);
    const look = await textSizeOf(docId);
    // Its 批注 (md-notes-source; docs/folders.md "Notes on a Markdown file"): a Markdown file read as a document takes them on its
    // source too, `any` whether it has some (D14: none, its page asks nothing of them); a file shown as its text (`raw`, md-notes-raw:
    // D6) has those it has listed, copied, located and handled there, none made (its page says why by its fallback's reason).
    const notes = record.format === "markdown" ? { any: await fs.stat(states.for(docId).annotations).then((stat) => stat.isFile(), () => false) } : null;
    const page = await textDocs().page(docId, { surface, module: `/__gallery/edit/v/${editor}/src/editor/page/text-view/index.mjs`, streamModule: `/__gallery/edit/v/${editor}/src/editor/page/text-view/stream.mjs`, lang: htmlLang(fileLanguage()), name: record.name, path: record.path, ref: await refPathOf({ root, relative: record.path, loose: looseOne, roots: () => libraryOf().roots() }), look, source: true, fallback: raw, notes });
    return page ? nonced(page, 3) : null;
  }
  // Whether a CSV's, a JSONL's or a workbook's file is reached through no link, as every text is read (textOf). What the disk does not say
  // is left to the reading of it, which says why.
  const plainlyThere = (file) => reachedPlainly(root, file, { platform: store.platform, unsaid: true });
  let dataDocs = null;
  let longText = null; // MF-10: the Markdown worker, made when a page first asks
  const dataOf = () => (dataDocs ??= createDataDocs({
    fileOf: (docId) => store.fileOf(docId),
    recordOf: (docId) => store.recordOf(docId),
    reached: plainlyThere,
    // A splice plan of a cell, a row, a line written by the DocumentService (the folder's mount: in the queue the route holds).
    write: (docId, plan, options) => mount.writePlan(docId, plan, options),
    receipts: {
      answered: (docId, id, digest) => mount.answered(docId, id, digest, states.for(docId).receipts),
      keep: (docId, id, digest, answer) => mount.keep(docId, id, digest, answer, states.for(docId).receipts),
    },
    meta,
    tables,
    say: (docId, line) => {
      for (const listener of listeners) if (listener.slug === docId && !listener.response.destroyed) listener.response.write(`data: ${line}\n\n`);
    },
    logger,
  }));
  let dataHistory = null;
  const dataHistoryOf = () => (dataHistory ??= createWebHistory({
    historyOf: (docId) => states.for(docId).history, token: edits.token, base, textOf: webText, write: webWrite,
    extension: (docId) => (store.recordOf(docId)?.format === "jsonl" ? ".jsonl" : ".csv"),
  }));
  const dataOpened = new Set(); // doc ids whose page was served: their file's changes kept among their versions from then on
  const dataKept = new Map(); // doc id -> { at (when its text was last kept), timer (a keep put off) }
  // Its text kept among its versions (strictly UTF-8 and 2 MB at most: else none), at most once every DATA_KEEP_EVERY ms.
  function keepData(docId, meta = {}) {
    const kept = dataKept.get(docId) ?? { at: 0, timer: null };
    dataKept.set(docId, kept);
    const now = Date.now();
    const run = async () => {
      kept.timer = null;
      kept.at = Date.now();
      const text = await webText(docId);
      if (text !== null) await dataHistoryOf().keep(docId, text, meta);
    };
    if (meta.kind === "write" && !meta.by && kept.at === 0) return void run().catch(() => {}); // as its page is first served
    if (kept.timer) return;
    const wait = Math.max(0, DATA_KEEP_EVERY - (now - kept.at));
    if (!wait) return void run().catch(() => {});
    kept.timer = setTimeout(() => void run().catch(() => {}), wait);
    kept.timer.unref?.();
  }
  // The reader's own edits of a data file kept among its versions, by "reader": at once the first time, then at most once
  // every DATA_KEEP_EVERY ms, the last edit of a run kept when the time comes.
  // One not kept (Medium 1 of Astra's review of 2026-12-12): `failed`, what the next edit's answer says (historyNote "after"),
  // and the text it left no longer the reader's to skip (readerWrote forgotten: the next edit keeps it as it was before).
  const readerKept = new Map(); // doc id -> { at, timer, failed? }
  const readerWrote = new Map(); // doc id -> the hash of the text the reader's last edit left (2 MB at most)
  function keepReaderData(docId) {
    const kept = readerKept.get(docId) ?? { at: 0, timer: null };
    readerKept.set(docId, kept);
    const run = async () => {
      kept.timer = null;
      kept.at = Date.now();
      const text = await webText(docId);
      const told = text !== null ? await dataHistoryOf().keepTold(docId, text, { by: "reader", kind: "commit" }) : null;
      if (told?.error) {
        kept.failed = told.error;
        if (readerWrote.get(docId) === hashOf(text)) readerWrote.delete(docId);
      }
    };
    if (kept.timer) return;
    const wait = Math.max(0, DATA_KEEP_EVERY - (Date.now() - kept.at));
    if (!wait) return void run().catch(() => {});
    kept.timer = setTimeout(() => void run().catch(() => {}), wait);
    kept.timer.unref?.();
  }
  // The watcher's news of a data file: appended or rewritten, its index follows (folder-data.mjs noticed), the sidebar's
  // dot once it was opened, its text kept among its versions, its pages told.
  async function dataTaken(docId) {
    const said = dataDocs ? await dataDocs.noticed(docId).catch((error) => {
      logger.warn?.(`[gallery] ${root}: ${error.message}`);
      return null;
    }) : null;
    if (said === "same") return;
    if (dataOpened.has(docId)) {
      onUpdated(docId);
      keepData(docId);
    }
    await tell(docId);
  }
  // A data file's page: the viewer's module, its first window (folder-data.mjs opened), the token its 文件格式 card writes
  // with (the edit service's checks: Host, Origin, token), its icon (told again on its stream as it changes).
  // `held` (B4: heldAsked's, the address's ?hold=raw&why=…): its table read only while its 原文 view's words wait in this browser.
  async function dataViewPage(docId, { held = null } = {}) {
    const record = factsOf(docId);
    if (!record) return null;
    const shown = await dataOf().opened(docId);
    if (!shown) return null;
    dataOpened.add(docId);
    keepData(docId, { kind: "write" });
    told.set(docId, shown.version);
    const [editor, meta] = await Promise.all([editorStamp(), metaOf([docId])]);
    const got = await fs.stat(store.fileOf(docId)).catch(() => null);
    const config = { ...shown, slug: docId, path: record.path, icon: iconOf(meta, docId), token: edits.token, base, history: Boolean(got && got.size <= FOLDER_READ_LIMIT), ...(held ? { held } : {}) };
    // A table's page starts at data-view/table.mjs (its parts fetched with the page's modules), a JSONL's records at index.mjs.
    const entry = shown.format === "jsonl" ? "index.mjs" : "table.mjs";
    return nonced(dataPage({ config, module: `/__gallery/edit/v/${editor}/src/editor/page/data-view/${entry}`, lang: htmlLang(fileLanguage()) }), 2);
  }

  // ---------- Excel workbooks (docs/folders.md "Excel workbooks"; ./folder-sheets.mjs) ----------
  // Shown a sheet at a time; written by the edits of their cells alone (sheetEdit), where they may be (`sheetEditing`); never read as text
  // (textOf), no history, no review. Their pages' stream tells
  // "sheet {…}" (how far a sheet has read, a new version, an old one kept while the new one does not read).
  let sheetDocs = null;
  const sheetsOf = () => (sheetDocs ??= createFolderSheets({
    fileOf: async (docId) => {
      const file = isSheet(docId) ? store.fileOf(docId) : null;
      return file && (await plainlyThere(file)) ? file : null; // (behind a link: none)
    },
    say: (docId, line) => {
      for (const listener of listeners) if (listener.slug === docId && !listener.response.destroyed) listener.response.write(`data: ${line}\n\n`);
    },
    listening: (docId) => [...listeners].some((listener) => listener.slug === docId),
    lang: () => fileLanguage(),
    // The plan of an edit written by the DocumentService (the folder's mount: in the queue the route holds).
    // (made whether or not the page may edit: gallery cells writes through it too, sheetEdit; a page's row marks only where it may)
    editing: { write: (docId, plan, options) => mount.writePlan(docId, plan, options), data, platform: store.platform, marked: sheetEditing },
    logger,
  }));
  const sheetOpened = new Set(); // doc ids whose page was served: the sidebar's dot as their file changes
  // The watcher's news of a workbook: read again where a page has it open (its pages told by the sheets' own lines), the sidebar's dot.
  async function sheetTaken(docId) {
    const said = sheetDocs ? await sheetDocs.noticed(docId).catch((error) => {
      logger.warn?.(`[gallery] ${root}: ${error.message}`);
      return null;
    }) : null;
    if (said === "same") return;
    if (sheetOpened.has(docId)) onUpdated(docId);
  }
  // A workbook's page (src/editor/page/sheet-view/): its catalog and first window, or its problem said on a page of its own.
  async function sheetViewPage(docId, { sheet = null } = {}) {
    const record = factsOf(docId);
    if (!record) return null;
    const view = randomBytes(12).toString("hex");
    const shown = await sheetsOf().page(docId, { sheet, view });
    if (!shown) return null;
    sheetOpened.add(docId);
    told.set(docId, shown.version);
    // Whether its cells may be edited here at all (what the file itself does not let is said by the first `ready`: ./sheet-writes.mjs),
    // and whether it is kept as it was before an edit (「另存一份改之前的…」).
    const editing = sheetEditing && !readOnlyOf(docId);
    const [editor, meta, original] = await Promise.all([editorStamp(), metaOf([docId]), editing ? sheetsOf().originalKept(docId) : false]);
    // The token for its posts (an edit, 表格设置's frozen rows and columns: sheet-freeze, the data folder's), what the reader chose of them.
    const config = { ...shown, view, editing, original, slug: docId, name: record.name, path: record.path, file: store.fileOf(docId), icon: iconOf(meta, docId), base, format: record.format, token: edits.token, freeze: sheetFreezeOf(meta[docId]) };
    return nonced(dataPage({ config, module: `/__gallery/edit/v/${editor}/src/editor/page/sheet-view/index.mjs`, lang: htmlLang(fileLanguage()) }), 2);
  }
  // ---------- a workbook's frozen panes (表格设置 › 固定行, 固定列: docs/folders.md "Excel workbooks" "表格设置") ----------
  // What the reader chose of the frozen rows and columns of a workbook's sheets: meta.json's sheet.freeze, by the sheet's name, each
  // { rows, cols } a count of the rows or columns as shown or null for the file's own (as a CSV's 固定列 is table.json's: Gallery's
  // data folder, never the file, every tab of it).
  function sheetFreezeOf(own) {
    const said = own?.sheet?.freeze;
    const out = {};
    if (!said || typeof said !== "object") return out;
    for (const [sheet, chosen] of Object.entries(said)) {
      const rows = freezeCount(chosen?.rows);
      const cols = freezeCount(chosen?.cols);
      if (rows !== null || cols !== null) out[sheet] = { rows, cols };
    }
    return out;
  }
  // POST /__gallery/folder/sheet-freeze { slug, sheet, rows, cols }: sheet `sheet` (its name) of workbook `slug` frozen as the reader
  // chose (rows and cols each a count, or null: the file's own), kept in meta.json (the file never touched: SHEET_ROUTES), its
  // pages told ("sheet {"kind":"freeze",…}"); answers { ok, freeze } (every sheet's).
  async function setSheetFreeze({ slug, sheet, rows, cols }) {
    if (!known(slug) || !isSheet(slug)) return failure(404, "missing", "找不到这个文件");
    if (typeof sheet !== "string" || !sheet || sheet.length > SHEET_NAME_MOST) return failure(400, "sheet", "工作表不对");
    const counts = [rows, cols].map((n) => (n === null || n === undefined ? null : freezeCount(n)));
    if ((rows !== null && rows !== undefined && counts[0] === null) || (cols !== null && cols !== undefined && counts[1] === null)) return failure(400, "freeze", "固定的行或列不对");
    const docs = await metaOf([slug]);
    const freeze = sheetFreezeOf(docs[slug]);
    delete freeze[sheet];
    if (counts[0] !== null || counts[1] !== null) freeze[sheet] = { rows: counts[0], cols: counts[1] };
    // (A workbook's sheets at most: their names kept, the oldest let go.)
    const names = Object.keys(freeze);
    for (const old of names.slice(0, Math.max(0, names.length - SHEET_FREEZE_MOST))) delete freeze[old];
    await keepSheetFreeze(slug, freeze);
    return [200, { ok: true, freeze }];
  }
  async function keepSheetFreeze(slug, freeze) {
    await meta.change(slug, { sheet: Object.keys(freeze).length ? { freeze } : null });
    for (const listener of listeners) if (listener.slug === slug && !listener.response.destroyed) listener.response.write(`data: sheet ${JSON.stringify({ kind: "freeze", freeze })}\n\n`);
  }
  // A sheet has another name (sheetEdit): what the reader froze of it goes with it.
  async function freezeRenamed(slug, { from, to }) {
    const { [from]: own, [to]: stale, ...freeze } = sheetFreezeOf((await metaOf([slug]))[slug]);
    if (own || stale) await keepSheetFreeze(slug, { ...freeze, ...(own ? { [to]: own } : {}) });
  }
  // POST /__gallery/folder/sheet-edit { slug, op, agent } (docs/folders.md "Editing a workbook"; ./sheet-writes.mjs says what `op` is and
  // what it answers): the cells of workbook `slug` changed, in the queue commits run in, its other pages told its version; a refusal 409
  // with its sentence, the file not touched. The one route that writes a workbook. `agent` (gallery cells, src/cli/cells.mjs): its cells
  // are written against the file as it is (`current`, which no page's request is given), with looks, widths and sheets more in one call
  // ("several"), and the sidebar's dot is told of a workbook opened before, as of another program's write.
  async function sheetEdit({ slug, op, agent = false }) {
    if (typeof slug !== "string" || !DOC_ID.test(slug) || !isSheet(slug)) return failure(404, "missing", "找不到这个文件");
    const command = agent === true && ["cells", "rename-sheet", "several"].includes(op?.kind);
    if ((!sheetEditing && !command) || readOnlyOf(slug)) return failure(400, "format", SHEET_READ_ONLY);
    const answer = await sheetsOf().edit(slug, !op || typeof op !== "object" ? op : command && op.kind === "several" ? { ...op, current: true } : command ? op : { ...op, current: false });
    if (!answer.ok) return [{ missing: 404, body: 400, format: 400 }[answer.reason] ?? 409, answer];
    if (answer.version) told.set(slug, answer.version);
    if (answer.renamed) await freezeRenamed(slug, answer.renamed).catch((error) => logger.warn?.(`[gallery] ${root}: ${error.message}`)); // (the file is written)
    if (command && !answer.same && sheetOpened.has(slug)) onUpdated(slug);
    // (a copy put beside it: taken in at once, as a watcher's news of it would be)
    if (answer.name) settling = settling.then(() => settle(new Set([path.posix.join(parentOf(store.recordOf(slug).path), answer.name)]))).catch((error) => logger.warn?.(`[gallery] ${root}: ${error.message}`));
    return [200, answer];
  }
  // GET /__gallery/folder/sheet-rows|sheet-cell|sheet-find ?slug=<doc id>&…: a workbook's window, a cell, a find (./folder-sheets.mjs).
  async function sheetGet(pathname, url, request) {
    const site = request.headers["sec-fetch-site"];
    if (site !== undefined && site !== "same-origin" && site !== "none") return [403, { ok: false, reason: "origin" }];
    const slug = url.searchParams.get("slug") ?? "";
    if (!DOC_ID.test(slug) || !isSheet(slug)) return [404, { ok: false, reason: "missing" }];
    const query = Object.fromEntries([...url.searchParams].filter(([key]) => key !== "slug").map(([key, value]) => [key, value]));
    if (query.catalog !== undefined) query.catalog = query.catalog === "1";
    const sheets = sheetsOf();
    try {
      return pathname === "/__gallery/folder/sheet-rows" ? await sheets.rows(slug, query) : pathname === "/__gallery/folder/sheet-cell" ? await sheets.cell(slug, query) : await sheets.find(slug, query);
    } catch (error) {
      logger.warn?.(`[gallery] ${root}: a workbook's ${pathname} not answered: ${error.message}`);
      return [500, { ok: false, reason: "read", message: error.message }];
    }
  }

  // ---------- the routes ----------
  // What Gallery keeps of the folder's documents beside them (./folder-meta.mjs: each document's in documents/<file id>/meta.json,
  // { version: 1, icon?, look?, csv? }; its folders' icons in <state>/meta.json): read when asked, written by the icon picker
  // and 字体与布局 (stage P2c).
  const meta = createFolderMeta({
    state, write: (file, text) => store.write(file, text), keyOf: (relative) => relativeKey(relative),
    docFile: (docId) => (isFileId(docId) ? states.for(docId).meta : null), ids: () => (store ? store.list().map((doc) => doc.id) : []),
  });
  // The same, by a name no function shadows (moveEntry and unmoveEntry have a `meta` of their own: the documents' meta they answer with).
  const folderMeta = meta;
  // What Gallery keeps of a data file's columns (./folder-table.mjs: documents/<file id>/table.json, by its id): their kinds
  // guessed as it is opened, the reader's choices; written by the server alone, a document's one change at a time.
  const tables = createFolderTables({ fileOf: (docId) => (isFileId(docId) ? states.for(docId).table : null), write: (file, text) => store.write(file, text), logger });
  // The reader's own order of a folder's rows (stage P6, ./folder-order.mjs: <state>/order.json), read as the runtime starts.
  const order = createFolderOrder({ state, write: (file, text) => store.write(file, text) });
  // What is kept of documents `ids` (each one's documents/<file id>/meta.json, read again when it changed): { <id>: { icon?, look?, csv? } }.
  const metaOf = (ids) => meta.read(ids);
  const iconOf = (meta, docId) => (iconKind(meta[docId]?.icon) ? meta[docId].icon : null);
  const metaDirIcon = (icons, dir) => folderMeta.dirIconIn(icons, dir);
  // The look document `docId` shows: its own choices (meta.json) over the default of every document (appearance.json).
  // A Gallery HTML document's (6.5, 2a): three layers, the default of every document, its author's (<head>'s gallery:look:
  // `source`, its file's text), the reader's own over both (meta.json, never the file).
  const lookOfDoc = (meta, docId, source = null) => {
    const global = workspaceLook(root);
    const author = isGallery(docId) && typeof source === "string" ? authorLook(source) : null;
    return effectiveLook(meta[docId]?.look ?? null, author ? effectiveLook(author, global) : global);
  };
  // An author's look in a Gallery document's head, as the look's choices (those LOOK knows, with values it knows, each as LOOK keeps
  // it: knownLook, 字体大小's size=15 as small), or null.
  const authorLook = (source) => {
    const own = knownLook(headOf(source).look);
    return Object.keys(own).length ? own : null;
  };
  // What its page's big title says when empty (its file's name, no extension), and whether that is 新建's name still.
  const untitledOf = (docId) => {
    const record = store.recordOf(docId);
    return record ? bareName(nameOf(record.path)) : null;
  };
  const factsOf = (docId, meta = null) => {
    const record = store.recordOf(docId);
    if (!record || record.gone) return null;
    const icon = meta ? iconOf(meta, docId) : null;
    // An old Gallery document (2b) as its column lists it: its folder's path and name (its record's path is its doc.html); an
    // .html not opened yet that its first 8 KB declare a Gallery document shown as one (hints), its record as it is.
    const listed = listedPath(record.path, record.format);
    const unlisted = unlistedOf(docId, record);
    return { id: docId, name: nameOf(listed), path: listed, dir: parentOf(listed), format: shownFormat(docId, record.format), ...(icon ? { icon } : {}), ...(unlisted ? { unlisted: unlisted.why, ...(unlisted.at ? { unlistedAt: unlisted.at } : {}) } : {}), ...looseFacts() };
  };
  // What factsOf says of one of the documents the folder lists (`doc`: { id, path }), one with no record (./folder-light.mjs) its name, place
  // and format alone, no id; null for one there no more.
  const factsHere = (doc, meta = null) => {
    const docId = isFileId(doc.id) ? doc.id : store.idOf(path.join(root, ...doc.path.split("/")));
    if (docId) return factsOf(docId, meta);
    const format = store.light?.formatOf(doc.path);
    return format ? { name: nameOf(doc.path), path: doc.path, dir: parentOf(doc.path), format, light: true } : null;
  };
  // FA4: a file opened by itself whose page asked for a file beside it and was refused (./loose-refused.mjs): its facts and its
  // row say so (looseBlocked; never which), the workbench's line over its page.
  const looseFacts = () => (nearby?.any() ? { looseBlocked: true } : {});
  // A3: why the column does not list document `docId` (its record `record`: store.recordOf's), or null (it lists it): for one opened
  // by its path where the scan does not reach, as folder-scan.mjs exclusionOf says it ("vcs", "dot", "dependency", "gitignore",
  // "exclude", "lockfile"), else "open" (a format registered only when opened) or "unknown" (a file of no format of Gallery's, shown as
  // the text it sniffed to be); "hidden" for a format 文件夹设置…'s 显示的格式 leaves out (one made so: 新建, Q7). `at`: the part of
  // its path that decides, where there is one. The workbench says it once at the bottom and at the foot of its ··· (DocNotice.tsx).
  const unlistedOf = (docId, record) => {
    if (single) return null;
    if (store.isExplicit(docId)) {
      const part = exclusionOf(rules, record.path);
      if (part) return { why: part.why, at: part.at };
      if (customShown(record.path)) return null; // 0.5.2: a file of the folder's own formats, 文档 lists it (a file row)
      const row = formatOf(record.path);
      return !row ? { why: "unknown" } : row.register === "open" ? { why: "open" } : null;
    }
    if (leftover(record.path)) return { why: "leftover" };
    return listedAt(record.path, record.format) ? null : { why: "hidden" };
  };
  // A3: why document `docId` is shown and never written here, by where it is or how it was told (null: neither): "vcs", a file in a
  // version control system's own folder (.git, .hg, .svn: Q5); "unknown", a file of no format of Gallery's shown as the text it
  // sniffed to be (Q8: its format a guess). Its pages say so (a text page's 只读, a document's page shown, not edited), and the
  // DocumentService refuses a write of it all the same (the mount's readOnly: READONLY, 409 "readonly").
  const readOnlyOf = (docId) => {
    const record = store?.recordOf(docId);
    if (!record) return null;
    if (inVersionStore(record.path)) return "vcs";
    return store.isExplicit(docId) && !formatOf(record.path) ? "unknown" : null;
  };
  // `icons`: the folders' icons (meta.json's dirs: folderMeta.dirIcons()), each folder's said by its row (`icon`); the
  // documents' icons theirs (metaOf of that level's documents alone). Its rows the tree's index's (ensureIndex, ②): the first full
  // read done or not (C1: before it, the registry's records as they are), the level's own and nothing else of the folder read.
  const tree = async (dir, icons = {}) => {
    const index = ensureIndex();
    // None of a format the settings hide (listedFormat: an .html by what it is shown as).
    const here = index.docsIn(dir);
    const meta = await metaOf(here.map((doc) => doc.id));
    // A folder's row has no count since 0.5.2 (the user's of 2026-12-21: the number beside a folder shown shut, the user's of
    // 2026-12-13, counted 文档's documents alone, 全部文件 none; counting what 全部文件 lists would read every folder the scan passes
    // over, so it went). A page's subpages' folder is counted (withSubpages: its `kids`).
    const level = [...new Set([...index.foldersIn(dir), ...levelNames.folders(dir)])].map((folder) => {
      const icon = metaDirIcon(icons, folder);
      return { name: nameOf(folder), path: folder, ...(icon ? { icon } : {}) };
    }).sort(byName);
    const documents = (await Promise.all(here.map((doc) => (doc.light ? lightRow(doc) : docRow(doc, meta))))).sort(byName);
    // The reader's order (stage P6: order.json) over the names': what it names first, the rest by name after.
    return withSubpages(dir, order.sort(dir, { folders: level, documents }));
  };
  // The pairs of level `dir` (`level`: { folders, documents } as tree() lists them): pairLevel's, by the names first, then each folder
  // that may be one looked at once (subfolderFacts). [{ doc, folder }]
  const pairsIn = async (dir, level) => (await pairsSeen(dir, level)).pairs;
  // The pairs of level `dir` and what they were found by (④, the level's pages keep it: pairsStill): { pairs, candidates (pairCandidates':
  // by the names), refusals (each candidate's folder's path -> why its facts refuse it, folderFactsRefusal's, or null) }.
  const pairsSeen = async (dir, level) => {
    const place = attachmentPlace({ docPath: dir ? `${dir}/-.md` : "-.md", settings, app: obsidianApp(root) });
    const asked = { dir, folders: level.folders, documents: level.documents, platform: store?.platform ?? process.platform, attachments: place ? [place.dir] : [], passed: (relative) => Boolean(rules.check(relative, true)) };
    const candidates = pairCandidates(asked);
    if (!candidates.length) return { pairs: [], candidates, refusals: new Map() };
    const refusals = new Map(await Promise.all(candidates.map(async ({ folder }) => [folder.path, folderFactsRefusal(await subfolderFacts(folder.path))])));
    return { pairs: candidates.filter(({ folder }) => !refusals.get(folder.path)), candidates, refusals };
  };
  // Subpages (docs/folders.md "Subpages", shared/subpages.mjs): in level `dir` of the column, a page (a Gallery document, Markdown)
  // and the folder beside it of its name are a pair: the page's row given `kids` ({ dir: the folder's path, count: the documents the
  // column lists in it at any depth, none in an assets/ folder: the tree's index's }), the folder's `paired: true` and that `count`, both
  // left where they are (the sidebar draws the pair as one row: S3 of the plan). None where the
  // folder's settings turn 同名文件夹作为子页面 off (`subpages: false`), nor of a file opened by itself. Worked out each time, never
  // kept: by the names first (pairCandidates: the column's own rules, `passed`, and the attachments' place for a page of this level),
  // then each folder that may be one looked at once (subfolderFacts). A pair's folder that holds no document the column lists (count 0)
  // but folders it lists (the index's: a 新建文件夹 made under the page, S3) says how many, `kids.folders`: the page's arrow opens them too.
  const withSubpages = async (dir, level) => {
    // Off by the settings (同名文件夹作为子页面): the level says so (`subpages: false`), so that the sidebar offers a page no ＋ and no
    // middle to drop on (what it would make, `under`, is refused as `off`).
    if (!single && settings.subpages === false) return { ...level, subpages: false };
    if (single || !level.folders.length) return level;
    const pairs = await pairsIn(dir, level);
    if (!pairs.length) return level;
    const index = ensureIndex();
    const counted = new Map(pairs.map(({ folder }) => [folder.path, index.count(folder.path)]));
    const inside = new Map();
    for (const { folder } of pairs) if (!counted.get(folder.path)) inside.set(folder.path, index.foldersIn(folder.path).length);
    const kidsOf = new Map(pairs.map(({ doc, folder }) => [doc.path, { dir: folder.path, count: counted.get(folder.path), ...(inside.get(folder.path) ? { folders: inside.get(folder.path) } : {}) }]));
    return {
      ...level,
      folders: level.folders.map((folder) => (counted.has(folder.path) ? { ...folder, paired: true, count: counted.get(folder.path) } : folder)),
      documents: level.documents.map((doc) => (kidsOf.has(doc.path) ? { ...doc, kids: kidsOf.get(doc.path) } : doc)),
    };
  };
  // 移动到…'s list (folder/dirs, ./folder-batch.mjs dirs; S3 of the subpages' plan): of the folders `dirs` (paths it lists), those a page
  // is paired with as the tree pairs them (withSubpages, level by level): { [dir]: { id, name, format, icon? } } (the page's row's
  // id, file name, format and icon), so that the list shows such a folder as its page (moving into it makes a subpage).
  const pagesOf = async (dirs) => {
    if (single || settings.subpages === false || !dirs.length) return {};
    const parents = new Set(dirs.map(parentOf));
    const levels = new Map([...parents].map((dir) => [dir, { folders: [], documents: [] }]));
    // Of the levels asked alone (②: the index's, by parent): their folders, and their documents that are pages.
    const index = ensureIndex();
    for (const [dir, level] of levels) {
      for (const folder of columnFolders(dir)) level.folders.push({ name: nameOf(folder), path: folder });
      for (const doc of index.docsIn(dir)) {
        const format = shownFormat(doc.id, doc.format);
        if (doc.light || !isPageFormat(format)) continue;
        const listed = listedPath(doc.path, doc.format);
        level.documents.push({ id: doc.id, name: nameOf(listed), path: listed, format });
      }
    }
    const pages = {};
    const found = [];
    for (const [dir, level] of levels) {
      if (!level.documents.length || !level.folders.length) continue;
      const paired = await withSubpages(dir, level);
      for (const doc of paired.documents) if (doc.kids) { pages[doc.kids.dir] = { id: doc.id, name: doc.name, format: doc.format }; found.push(doc); }
    }
    const meta = found.length ? await metaOf(found.map((doc) => doc.id)) : {};
    for (const doc of found) {
      const icon = doc.format === "gallery-html" ? await headerIconOf(doc.id) : iconOf(meta, doc.id);
      if (icon) pages[doc.kids.dir].icon = icon;
    }
    return pages;
  };
  // 移动到…'s list in the order the sidebar draws its folders (sub-tree's check: 归档 among the pages, a Latin name last, where the tree
  // shows the folder first and Latin names before Han ones): of each level the folders it shows as folders first, then those a page is
  // paired with, where their pages stand among its documents, each as tree() sorts it (byName, then the reader's order.json); each
  // folder's own right under it. Paired as the tree pairs them (pairsIn: a folder that may be one looked at once). `dirs` the paths
  // of the column's folders; those under none of them after, as they came.
  const treeOrdered = async (dirs) => {
    const under = new Map(); // a folder ("" the root) -> its folders of `dirs`
    for (const dir of dirs) {
      const parent = parentOf(dir);
      if (!under.has(parent)) under.set(parent, []);
      under.get(parent).push({ name: nameOf(dir), path: dir });
    }
    const pages = new Map(); // a folder -> its documents that are pages (②: of the levels holding `dirs` alone, the index's)
    if (!single && settings.subpages !== false) {
      const index = ensureIndex();
      for (const parent of under.keys()) for (const doc of index.docsIn(parent)) {
        const format = shownFormat(doc.id, doc.format);
        if (doc.light || !isPageFormat(format)) continue;
        const listed = listedPath(doc.path, doc.format);
        if (!pages.has(parent)) pages.set(parent, []);
        pages.get(parent).push({ id: doc.id, name: nameOf(listed), path: listed, format });
      }
    }
    const out = [];
    const walk = async (parent) => {
      const level = [...(under.get(parent) ?? [])].sort(byName);
      if (!level.length) return;
      const documents = [...(pages.get(parent) ?? [])].sort(byName);
      const pairs = documents.length ? await pairsIn(parent, { folders: level, documents }) : [];
      const folderOf = new Map(pairs.map(({ doc, folder }) => [doc.id, folder]));
      const paired = new Set(pairs.map(({ folder }) => folder.path));
      const sorted = order.sort(parent, { folders: level.filter((folder) => !paired.has(folder.path)), documents: documents.filter((doc) => folderOf.has(doc.id)) });
      for (const folder of [...sorted.folders, ...sorted.documents.map((doc) => folderOf.get(doc.id))]) {
        out.push(folder.path);
        await walk(folder.path);
      }
    };
    await walk("");
    if (out.length < dirs.length) {
      const placed = new Set(out);
      for (const dir of dirs) if (!placed.has(dir)) out.push(dir);
    }
    return out;
  };
  // What of folder `relative` (posix, of the root) tells whether it may be a page's subpages' folder (shared/subpages.mjs
  // folderFactsRefusal): { link, names (its first level's), legacy (an old Gallery document by the registry's records, as 全部文件
  // tells one), unread }, or null when no folder is there. One lstat and one read of its names; the tree's and the lifecycle's.
  const subfolderFacts = async (relative) => {
    const target = path.join(root, ...relative.split("/"));
    const stat = await fs.lstat(target).catch(() => null);
    if (!stat || (!stat.isDirectory() && !stat.isSymbolicLink())) return null;
    if (stat.isSymbolicLink()) return { link: true, names: [] };
    const names = await fs.readdir(target).catch(() => null);
    const legacy = LEGACY_PAIRS.some(([html]) => {
      const docId = store?.idOf(path.join(target, html));
      return docId ? store.recordOf(docId)?.format === "gallery-legacy" : false;
    });
    return { link: false, names: names ?? [], unread: names === null, legacy };
  };
  // The row of a file with no record (./folder-light.mjs), as the column lists it: its name, path and format, no id and no icon of its own.
  const lightRow = ({ path: relative, format }) => ({ name: nameOf(relative), path: relative, format, light: true });
  // A document's row as the column lists it (tree's; 「全部文件」's too, A4): { id, name, path, format, icon?, large? }.
  const docRow = async (doc, meta) => {
    // A Gallery document's icon is its header's (2b; its file read once for each size and time: one opened or made, and one
    // its first 8 KB show as one, the hint the row's kind and name go by too), else meta.json's.
    const format = shownFormat(doc.id, doc.format);
    const icon = format === "gallery-html" ? await headerIconOf(doc.id) : iconOf(meta, doc.id);
    const listed = listedPath(doc.path, doc.format);
    // A Gallery document past GALLERY_EDIT_LIMIT, read-only (2a's mid 4): `large`, the topbar's 只读 as an old document's.
    // A Markdown or plain text file past TEXT_CONVERT_LIMIT (2 MB, by the size its record last saw: no stat of each): `large`,
    // its row's menu with no 转换为 › (MF-18a; the conversion refuses any other such file). MF-18b: a CSV, a JSONL, a JSON and a
    // YAML past it too (the conversion reads the whole file; a CSV and a JSONL that big still edit, and since the size tiers of
    // 2026-12-12 a .txt, .log, JSON and YAML up to 20 MB: `large` says only that 转换为 does not take them).
    const large = format === "gallery-html"
      ? ((await fs.stat(store.fileOf(doc.id) ?? "").catch(() => null))?.size ?? 0) > GALLERY_EDIT_LIMIT
      : TEXT_SIZED.has(format) && (files.get(doc.id)?.evidence?.size ?? 0) > TEXT_CONVERT_LIMIT;
    return { id: doc.id, name: nameOf(listed), path: listed, format, ...(icon ? { icon } : {}), ...(large ? { large: true } : {}), ...looseFacts() };
  };
  const goodDir = (dir) => dir === "" || (typeof dir === "string" && !dir.startsWith("/") && !dir.includes(String.fromCharCode(92)) && dir.split("/").every((part) => part && part !== "." && part !== ".."));

  // ---------- 0.5.2, ④ of the file tree's plan: a level a page at a time (docs/folders.md "A level by pages") ----------
  // GET /__gallery/folder/level, /where, /first; the snapshots, their cuts and their finds are ./folder-level-pages.mjs's. A level's
  // version (levelVersion) is what its rows' order was worked out of: 文档's, the level's members (the tree's index's revision: a document
  // or a folder come, gone, renamed, shown as another format; never a count, an icon, a title), its order (order.json's lists and anchors
  // of that folder), the settings and rules a pair goes by, and how many times its pairs were found otherwise than its snapshot's
  // (pairsStill); 全部文件's, the news of that level (./folder-entries.mjs stamp), its order (新建's anchors) and its members the registry
  // knows (a file registered: its row a document's). Each begins with this runtime's own word (`levelEpoch`), so that a version of a
  // server of before never passes for one of now.
  const levelPages = createLevelPages();
  const FILE_ROW = "file"; // the kind of a row of a file no document is (src/shared/selection.mjs's key kind), beside "dir" and "doc"
  const levelEpoch = randomBytes(4).toString("hex");
  const levelPairs = new Map(); // dir -> how many times its pairs were found otherwise than its snapshot's
  const levelVersion = (view, dir) => {
    const index = ensureIndex();
    return view === "all"
      ? `${levelEpoch}.a${allFiles.stamp(dir)}.${order.versionOf(dir)}.${index.revision(dir)}`
      : `${levelEpoch}.${index.revision(dir)}.${order.versionOf(dir)}.${levelSettings}.${levelPairs.get(dir) ?? 0}${levelNames.stamp(dir) ? `.n${levelNames.stamp(dir)}` : ""}${customs.size || customVersion ? `.c${customListing().revision(dir)}` : ""}`;
  };
  // The record of the file at `relative` (posix) the registry knows (gone ones none).
  const entryRecord = (relative) => {
    const docId = store.idOf(path.join(root, ...relative.split("/")));
    const record = docId ? store.recordOf(docId) : null;
    return record && !record.gone ? record : null;
  };
  // The old Gallery document of folder `relative` (its doc.html and doc.json: LEGACY_PAIRS), as 全部文件 lists it: a file of that document.
  const legacyIn = (relative) => LEGACY_PAIRS.map(([html]) => entryRecord(`${relative}/${html}`)).find((record) => record?.format === "gallery-legacy") ?? null;
  // 文档's level `dir` in the column's order, its rows the light ones (each row's key, kind, name, path; a document's id, format and
  // record; a page's subpages' folder `kids`; `cand`, the folder a pair was looked for by), as tree() orders them: folders then documents,
  // each by name, then the reader's order (order.json's lists, 新建's anchors), the pairs made over the whole level. What the column does
  // not draw as a row of its own is none: a page's subpages' folder (drawn as its page, the page's `kids`) and an attachments' folder
  // (assets/, any case: tree-rows.mjs, firstFolderDoc pass it over). `folderRows`: how many rows are folders; `walk`: the paths of the
  // folders the workbench's firstIn went into, in order (a page's subpages' folder too, no assets/: folder/first's).
  const buildDocumentsLevel = async (dir) => {
    const index = ensureIndex();
    const own = customListing(); // 0.5.2: the files of the folder's own formats, and the folders holding them
    const folders = [...new Set([...columnFolders(dir), ...levelNames.folders(dir)])].map((folder) => ({ name: nameOf(folder), path: folder })).sort(byName);
    const documents = index.docsIn(dir).map((record) => {
      const listed = listedPath(record.path, record.format);
      return record.light ? { name: nameOf(listed), path: listed, format: record.format } : { id: record.id, name: nameOf(listed), path: listed, format: shownFormat(record.id, record.format), record };
    });
    documents.push(...(await namedDocs(dir, documents, folders)));
    documents.sort(byName);
    const sorted = order.sort(dir, { folders, documents });
    const off = single || settings.subpages === false || !sorted.folders.length;
    const seen = off ? { pairs: [], candidates: [], refusals: new Map() } : await pairsSeen(dir, sorted);
    const kidsOf = new Map(seen.pairs.map(({ doc, folder }) => [doc.path, folder.path]));
    const paired = new Set(seen.pairs.map(({ folder }) => folder.path));
    const candDocs = new Map(seen.candidates.map(({ doc, folder }) => [doc.path, folder.path]));
    const candFolders = new Set(seen.candidates.map(({ folder }) => folder.path));
    const rows = [];
    for (const folder of sorted.folders) {
      if (paired.has(folder.path) || folder.name.toLowerCase() === "assets") continue;
      rows.push({ key: `dir:${folder.path}`, kind: "dir", name: folder.name, path: folder.path, ...(candFolders.has(folder.path) ? { cand: folder.path } : {}) });
    }
    const folderRows = rows.length;
    for (const doc of sorted.documents) {
      const kids = kidsOf.get(doc.path);
      const cand = candDocs.get(doc.path);
      const known = doc.record ? { key: `doc:${doc.id}`, id: doc.id, record: doc.record } : { key: `${FILE_ROW}:${doc.path}`, light: true };
      rows.push({ ...known, kind: "doc", name: doc.name, path: doc.path, format: doc.format, ...(kids !== undefined ? { kids } : {}), ...(cand !== undefined ? { cand } : {}) });
    }
    // 0.5.2: the files of the folder's own formats, after its documents, by name (全部文件's file rows: no order of the reader's, no pair)
    for (const file of own.byDir.get(dir) ?? []) rows.push({ key: `${FILE_ROW}:${file.path}`, kind: FILE_ROW, name: file.name, path: file.path });
    const walk = sorted.folders.filter((folder) => folder.name.toLowerCase() !== "assets").map((folder) => folder.path);
    return { ok: true, rows, folderRows, walk, refusals: seen.refusals };
  };
  // 0.5.4 (levelNames): the documents of level `dir` by their names, those the registry (`documents`, its rows) has not yet: { name, path,
  // format, id? }, no `record` (their rows `light`: keyed by their paths, no icon of their own; the id one gone had, which the reader's order
  // may name). An .html beside a folder of its name (`folders`) looked at once (its first 8 KB: headHint), since a Gallery document and that
  // folder are one row (its subpages), and the folder's row would go once it is registered.
  const namedDocs = async (dir, documents, folders) => {
    const named = levelNames.files(dir);
    if (!named.length) return [];
    const have = new Set(documents.map((doc) => doc.record?.path ?? doc.path));
    const beside = new Set(folders.map((folder) => folder.path.toLowerCase()));
    return Promise.all(named.filter(([relative]) => !have.has(relative)).map(async ([relative, format]) => {
      const file = path.join(root, ...relative.split("/"));
      const shown = format === "web-html" && beside.has(relative.replace(/\.[^./]+$/, "").toLowerCase()) && (await headHint(file).catch(() => null))?.gallery ? "gallery-html" : format;
      const id = store.idOf(file);
      return { name: nameOf(relative), path: relative, format: shown, ...(id ? { id } : {}) };
    }));
  };
  // Whether the pairs of `rows` (a page of `snapshot`, 文档's) are still those it was worked out with: each folder a pair was looked for
  // by on this page (`cand`, the page's or the folder's row) looked at again (subfolderFacts: a .git or a gallery.json come into it or
  // gone, a link). tree() looked at every one of the level's each time; a page looks at its own.
  const pairsStill = async (snapshot, rows) => {
    const asked = [...new Set(rows.map((row) => row.cand).filter((at) => at !== undefined))];
    const now = await Promise.all(asked.map(async (at) => folderFactsRefusal(await subfolderFacts(at))));
    return asked.every((at, index) => now[index] === (snapshot.refusals.get(at) ?? null));
  };
  // 全部文件's level `dir` whole (./folder-entries.mjs whole: every name up to LEVEL_READ_MOST, sorted as listEntries sorts) in the
  // order entriesAnswer lists it: its folders, then its files (an old Gallery document's folder among them, as a file of that document:
  // `legacy`, its id), 新建's anchors put in. A refusal of the read ({ ok: false, status, reason }) as listEntries says it.
  const buildAllLevel = async (dir) => {
    watchBefore(dir); // 0.5.2 (Linux): watched before it is read (a .gitignore'd folder the discovery never reads)
    const read = await allFiles.whole(dir);
    if (!read.ok) return read;
    const folders = [];
    const files = read.files.map((file) => ({ kind: FILE_ROW, name: file.name, path: file.path, ...(file.link ? { link: true } : {}) }));
    let legacies = false;
    for (const folder of read.folders) {
      const legacy = read.dim ? null : legacyIn(folder.path);
      if (legacy) {
        files.push({ kind: FILE_ROW, name: folder.name, path: folder.path, legacy: legacy.id });
        legacies = true;
      } else folders.push({ kind: "dir", name: folder.name, path: folder.path, ...(folder.dim ? { dim: folder.dim } : {}) });
    }
    if (legacies) files.sort(entryOrder);
    // 新建's anchors go by the rows' documents (entriesAnswer's `doc`): a file the registry knows (not an old document's own file), an old document's folder.
    const idOf = (row) => row.legacy ?? (row.link ? undefined : (() => { const record = entryRecord(row.path); return record && record.format !== "gallery-legacy" ? record.id : undefined; })());
    return { ok: true, rows: [...folders, ...order.placed(dir, files, idOf)], folderRows: folders.length, dim: read.dim, cut: read.cut, more: Boolean(read.more) };
  };
  // Level `dir`'s snapshot in view `view` at its version now (built again where the version moved while it was built: what it was built
  // of is then that version's, at most twice).
  // Two snapshots of a level alike (folder-level-pages.mjs `same`: the newer one answers for the older one's version): the same rows in the
  // same order, each what a page or a find goes by (文档's key, path, format, a page's subpages' folder, the folder a pair was looked for by;
  // 全部文件's kind, path, a link, an old document's id, a greyed folder's why), and the same facts. A file's words written (its level's
  // news: 全部文件's version moves) or a pair's folder refused for another reason change none; nor does a document's row given its id
  // (0.5.4: `light` until the registry has its file, the format it was found to be with it).
  const sameRow = {
    documents: (a, b) => a.path === b.path && a.kids === b.kids && a.cand === b.cand && (a.key === b.key ? a.format === b.format : a.kind === "doc" && b.kind === "doc" && Boolean(a.light) !== Boolean(b.light)),
    all: (a, b) => a.kind === b.kind && a.path === b.path && a.link === b.link && a.legacy === b.legacy && a.dim === b.dim,
  };
  const levelsAlike = (view) => (before, built) => before.rows.length === built.rows.length && before.folderRows === built.folderRows && before.dim === built.dim
    && before.cut === built.cut && before.more === built.more && before.rows.every((row, at) => sameRow[view](row, built.rows[at]));
  const levelSnapshot = async (view, dir) => {
    for (let tries = 0; ; tries++) {
      const version = levelVersion(view, dir);
      const snapshot = await levelPages.snapshot(view, dir, version, () => (view === "all" ? buildAllLevel(dir) : buildDocumentsLevel(dir)), levelsAlike(view));
      if (!snapshot.ok || tries >= 2 || levelVersion(view, dir) === version) return snapshot;
    }
  };
  // A row of 全部文件 (a snapshot's) as the registry knows it now: { record } of the document it is (a file it knows, an old document's
  // folder), or {} (a folder, a file it does not know, an old document's own file).
  const allRecord = (row) => {
    if (row.kind === "dir") return {};
    if (row.legacy) {
      const record = store.recordOf(row.legacy);
      return record && !record.gone ? { record } : {};
    }
    const record = row.link ? null : entryRecord(row.path);
    return record && record.format !== "gallery-legacy" ? { record } : { plain: Boolean(record) };
  };
  // A row's key (src/shared/selection.mjs pickKey): 全部文件's is the registry's word now (a file it knows is its document).
  const rowKey = (view, row) => {
    if ((view === "documents" && row.kind !== FILE_ROW) || row.kind === "dir") return row.key ?? `dir:${row.path}`;
    const { record } = allRecord(row);
    return record ? `doc:${record.id}` : `file:${row.path}`;
  };
  // The rows of a page with only what a choice goes by (fields=keys: src/shared/tree-rows.mjs pickFact's): key, kind, name, path; a
  // document's format; a page's subpages' folder (`kids`); a greyed folder's why; a link. 全部文件's asks the registry of each file (about
  // 5 µs a row): the server given its turn every LEVEL_KEYS_SLICE rows (50,001 at once held it 340 ms, the probe's wide case).
  const LEVEL_KEYS_SLICE = 2000;
  const levelKeys = async (view, rows) => {
    if (view === "documents") return rows.map((row) => {
      if (row.light) return { key: row.key, kind: "doc", name: row.name, path: row.path, format: row.format };
      if (row.kind === FILE_ROW) { // 0.5.2: a file of the folder's own formats, its document's once registered (全部文件's way)
        const { record } = allRecord(row);
        return record ? { key: `doc:${record.id}`, kind: "doc", name: row.name, path: row.path, format: shownFormat(record.id, record.format) } : { key: row.key, kind: FILE_ROW, name: row.name, path: row.path };
      }
      return { key: row.key, kind: row.kind, name: row.name, path: row.path, ...(row.format ? { format: row.format } : {}), ...(row.kids !== undefined ? { kids: row.kids } : {}) };
    });
    const out = [];
    for (let at = 0; at < rows.length; at++) {
      if (at && at % LEVEL_KEYS_SLICE === 0) await new Promise((resolve) => setImmediate(resolve));
      const row = rows[at];
      if (row.kind === "dir") { out.push({ key: `dir:${row.path}`, kind: "dir", name: row.name, path: row.path, ...(row.dim ? { dim: row.dim } : {}) }); continue; }
      const { record } = allRecord(row);
      const light = record || row.link ? undefined : store.light?.formatOf(row.path);
      out.push(record
        ? { key: `doc:${record.id}`, kind: "doc", name: row.name, path: row.path, format: shownFormat(record.id, record.format) }
        : light ? { key: `file:${row.path}`, kind: "doc", name: row.name, path: row.path, format: light }
        : { key: `file:${row.path}`, kind: FILE_ROW, name: row.name, path: row.path, ...(row.link ? { link: true } : {}) });
    }
    return out;
  };
  // 文档's rows of a page with their looks, as tree() gives them: a folder's icon, `partial` (a folder not read below it; no count since
  // 0.5.2, tree()); a document's row (docRow: its icon, `large`), a page's `kids` ({ dir, count, folders?, partial? }).
  const documentsPage = async (rows, coverage) => {
    const index = ensureIndex();
    const icons = rows.some((row) => row.kind === "dir") ? await folderMeta.dirIcons() : {};
    const owned = rows.map((row) => (row.kind === FILE_ROW ? allRecord(row) : null)); // 0.5.2: a file of its own formats, registered or not
    const meta = await metaOf([...rows.filter((row) => row.record).map((row) => row.id), ...owned.filter((each) => each?.record).map((each) => each.record.id)]);
    const partial = coverage?.state === "partial" ? gapBelow : () => false;
    return Promise.all(rows.map(async (row, at) => {
      if (row.kind === FILE_ROW) {
        // 0.5.2 (添加新格式): a file of the folder's own formats, as 全部文件 has it: its document's row once it is registered (opened by its
        // path: its menu, its rename), else a file's, its format by its name (its icon).
        const { record } = owned[at];
        if (record) return { key: `doc:${record.id}`, kind: "doc", ...(await docRow(record, meta)), name: row.name, path: row.path };
        const format = formatOf(row.name);
        return { key: row.key, kind: FILE_ROW, name: row.name, path: row.path, ...(format ? { format: format.id } : {}) };
      }
      if (row.kind === "dir") {
        const icon = metaDirIcon(icons, row.path);
        return { key: row.key, kind: "dir", name: row.name, path: row.path, ...(icon ? { icon } : {}), ...(partial(row.path) ? { partial: true } : {}) };
      }
      const own = row.light ? { name: row.name, path: row.path, format: row.format } : await docRow(row.record, meta);
      if (row.kids === undefined) return { key: row.key, kind: "doc", ...own };
      const count = index.count(row.kids) + (customListing().below.get(row.kids) ?? 0);
      // (one listed by its name alone, what it holds not known yet: its arrow there, as any folder's)
      const folders = count ? 0 : index.foldersIn(row.kids).length || (levelNames.has(row.kids) ? 1 : 0);
      return { key: row.key, kind: "doc", ...own, kids: { dir: row.kids, count, ...(folders ? { folders } : {}), ...(partial(row.kids) ? { partial: true } : {}) } };
    }));
  };
  // 全部文件's rows of a page with their looks, as entriesAnswer gives them: a folder's `dim`, `listed` (文档 lists it too), icon; a file
  // the registry knows its document's row (`doc`: docRow and why 文档 does not list it), one 文档 lists with no record its row there
  // (`doc` with no id: lightRow), another its format by its name.
  const allPage = async (rows) => {
    const icons = rows.some((row) => row.kind === "dir") ? await folderMeta.dirIcons().catch(() => ({})) : {};
    const listed = shownDirs();
    const known = rows.map(allRecord);
    const meta = await metaOf(known.filter((each) => each.record).map((each) => each.record.id));
    return Promise.all(rows.map(async (row, at) => {
      if (row.kind === "dir") {
        const icon = metaDirIcon(icons, row.path);
        return { key: `dir:${row.path}`, kind: "dir", name: row.name, path: row.path, ...(row.dim ? { dim: row.dim } : {}), ...(listed.has(row.path) ? { listed: true } : {}), ...(icon ? { icon } : {}) };
      }
      const { record, plain } = known[at];
      if (record) {
        const unlisted = unlistedOf(record.id, record);
        return { key: `doc:${record.id}`, kind: "doc", name: row.name, path: row.path, doc: { ...(await docRow(record, meta)), ...(unlisted ? { unlisted: unlisted.why, ...(unlisted.at ? { unlistedAt: unlisted.at } : {}) } : {}) } };
      }
      const light = plain || row.legacy || row.link ? undefined : store.light?.formatOf(row.path);
      if (light) return { key: `file:${row.path}`, kind: "doc", name: row.name, path: row.path, doc: lightRow({ path: row.path, format: light }) };
      const format = plain || row.legacy ? null : formatOf(row.name);
      return { key: `file:${row.path}`, kind: FILE_ROW, name: row.name, path: row.path, ...(row.link ? { link: true } : {}), ...(format ? { format: format.id } : {}) };
    }));
  };
  // The place of the row of key `key` in `snapshot` (-1 for none): 文档's by its key (a page's subpages' folder is its page's row);
  // 全部文件's by the path the key names (a document's, the path its column lists it by: an old document's folder).
  const levelFind = (view, snapshot, key) => {
    const kind = keyKind(key);
    if (!kind) return -1;
    const value = key.slice(kind.length + 1);
    if (view === "documents") {
      const found = levelPages.indexOf(snapshot, "key", key);
      if (found >= 0) return found;
      if (kind === "dir") return levelPages.indexOf(snapshot, "kids", value);
      // A file's row, by its path: one of the folder's own formats opened since (0.5.2), one registered since it was listed by its name (0.5.4)
      const record = kind === "doc" ? store.recordOf(value) : null;
      const file = kind === FILE_ROW ? value : record && !record.gone ? record.path : null;
      return file === null ? -1 : levelPages.indexOf(snapshot, "path", file);
    }
    if (kind !== "doc") return levelPages.indexOf(snapshot, "path", value);
    const record = store.recordOf(value);
    return record && !record.gone ? levelPages.indexOf(snapshot, "path", listedPath(record.path, record.format)) : -1;
  };
  // C1, the column's wait (as folder/tree's): the first full read waited for TREE_WAIT ms at most, a folder the index does not know yet
  // for the read; whether `dir` is a level of 文档's now.
  const levelWait = async (dir) => {
    if (!scanned) await Promise.race([ready.catch(() => {}), new Promise((resolve) => setTimeout(resolve, TREE_WAIT).unref?.())]);
    if (dir !== "" && !shownDirs().has(dir) && !scanned && !scanEnded) await ready.catch(() => {});
    return dir === "" || shownDirs().has(dir);
  };
  // The front of folder/tree's answer for 文档, and of folder/level's (0.5.2, ④: the same words said a page at a time): a level is read
  // before anything else and answered as soon as it is (0.5.4, docs/folders.md "A level from its names": levelNames.front, its waits
  // there), never waiting for the whole read: its rows the registry's and the names'. One the discovery could not read, or has not in
  // time, one a folder above it is still to be read, answered as such (`coverage.direct`, no rows but the registry's); none there, or read
  // and holding no document (and nothing not read), and no row of the level above it, none (404). `pending`: the first read on its way; ①:
  // one whose first read failed (`ready` rejected) answers what the registry has, no longer `pending`, its root said not read.
  // { listed, pending }, or null for a level that is none.
  const documentsFront = async (dir) => {
    await treeFeed.made();
    askedLevel(dir); // 0.5.2 (③ watching): a level the column shows, kept watched where the folder is watched in part (Linux, out of watches)
    const said = await levelNames.front(dir, { taken: () => (scanned ? absorbing : ready.catch(() => {})) });
    if (said === null && !scanned) await Promise.race([ready.catch(() => {}), new Promise((resolve) => setTimeout(resolve, TREE_WAIT).unref?.())]);
    const listed = dir === "" || shownDirs().has(dir);
    const found = single || !discovery ? null : discovery.stateOf(dir);
    if (!listed && !(found === "pending" || found === "held" || found === "failed" || (found === "read" && discovery.openAt(dir)) || (found === null && said === "waiting"))) return null;
    return { listed, pending: !scanned && !scanEnded };
  };
  const levelRefused = (read) => failure(read.status ?? 404, read.reason ?? "dir", read.reason === "access" ? "这个文件夹读不了：系统不让读" : "找不到这个文件夹");

  // GET /__gallery/folder/level?view=documents|all&dir=&start=0&limit=200[&version=][&fields=keys][&find=<key>]: rows `start` on of level
  // `dir` ("" the root) of view `view` (文档's, 全部文件's), in the order the column draws them, as one list (folders first): { ok, dir, view,
  // version, total, start, rows, stale? } and the level's facts (文档: pending?, coverage, subpages?, the first level's extras; 全部文件: dim?,
  // cut, more?). A row { key, kind ("dir", "doc", "file"), name, path, … }: 文档's a folder's row of tree() or a document's (its `kids`), 全部文件's
  // a folder's or a file's of folder/entries (a file the registry knows `doc`); `fields=keys` only the key and what a choice goes by
  // (levelKeys). `version` asked and another now: the page of now, `stale: true` (pages of two versions are never one list), unless the
  // snapshot of now answers for it (built again to the same rows: levelsAlike), its version then said back as asked. `find` (several of
  // them: the first that is there, 0.5.4): the place of that key instead ({ ok, dir, view, version, total, index, key }; 404 "key" for none). 400 for a request that is not one, 404 for a
  // folder that is not there; 全部文件's read refused as folder/entries' is.
  async function levelAnswer(params) {
    const asked = levelAsked(params);
    if (!asked.ok) return failure(400, asked.reason, "这一页要的不对");
    const { view, dir, start, limit, keys, version, find } = asked;
    if (!goodDir(dir)) return failure(400, "dir", "找不到这个文件夹");
    let pending = false;
    if (view === "documents") {
      const front = await documentsFront(dir);
      if (!front) return failure(404, "dir", "找不到这个文件夹");
      ({ pending } = front);
    } else {
      if (!allFiles) return failure(404, "dir", "找不到这个文件夹");
      // A greyed level (a version store's, a dependency's: nothing watches it) asked afresh (no version): read again.
      if (version === null && entryDim(dir)) allFiles.touch(dir);
    }
    let snapshot = await levelSnapshot(view, dir);
    if (!snapshot.ok) return levelRefused(snapshot);
    let rows = find === null ? levelPages.slice(snapshot, start, limit) : [];
    // A pair of this page found otherwise (its folder's facts changed): the level worked out again, its version another.
    if (view === "documents" && !keys && rows.length && !(await pairsStill(snapshot, rows))) {
      levelPairs.set(dir, (levelPairs.get(dir) ?? 0) + 1);
      snapshot = await levelSnapshot(view, dir);
      rows = levelPages.slice(snapshot, start, limit);
    }
    const coverage = view === "documents" ? levelCoverage(dir, pending) : null;
    // The version asked still names these rows (the snapshot's, or one it answers for: built again to the same rows): said back as it
    // was, so that the workbench's pages keep one version; another: the snapshot's, stale.
    const named = version !== null && levelPages.names(snapshot, version);
    const head = {
      ok: true, dir, view, version: named ? version : snapshot.version, total: snapshot.rows.length, ...(version !== null && !named ? { stale: true } : {}),
      ...(view === "documents"
        ? { ...(pending ? { pending: true } : {}), ...(levelNames.unsettled(dir) ? { unsettled: true } : {}), coverage, ...(!single && settings.subpages === false ? { subpages: false } : {}), ...(dir === "" && !single ? { extras: extrasNow() } : {}) }
        : { ...(snapshot.dim ? { dim: snapshot.dim } : {}), cut: snapshot.cut, ...(snapshot.more ? { more: true } : {}) }),
    };
    if (find !== null) {
      const key = find.find((each) => levelFind(view, snapshot, each) >= 0);
      return key === undefined ? failure(404, "key", "这一层里没有这一项") : [200, { ...head, index: levelFind(view, snapshot, key), key }];
    }
    const shown = keys ? await levelKeys(view, rows) : view === "documents" ? await documentsPage(rows, coverage) : await allPage(rows);
    return [200, { ...head, start, rows: shown }];
  }

  // POST /__gallery/folder/settle { window, levels: [{ dir, rest, open }] } (0.5.4, docs/folders.md "A level from its names"): what
  // `window` (a workbench's own word for itself) says of levels whose answer says `unsettled`: whether nobody is at work in them (`rest`), and the paths of their folders it has
  // open. Their empty folders go once every window that said something is at rest (levelNames.word). Answers { ok }.
  function settleRoute({ window = "", levels = [] } = {}) {
    if (typeof window !== "string" || !window || window.length > 64 || !Array.isArray(levels) || levels.length > 500 || !levels.every((level) => typeof level?.dir === "string" && goodDir(level.dir))) return failure(400, "levels", "这一页要的不对");
    for (const { dir, rest, open } of levels) levelNames.word(window, dir, { rest: rest === true, open: Array.isArray(open) ? open.filter((each) => typeof each === "string").slice(0, 5000) : [] });
    return [200, { ok: true }];
  }

  // GET /__gallery/folder/where?view=documents|all&key=<key>: where the row of `key` (a document's `doc:<id>`, a folder's `dir:<path>`, 全部文件's
  // `file:<path>`) is in view `view`: { ok, view, key, path, levels: [{ dir, version, total, index, key }] }, from the column's first level down,
  // each level's row on the way (a folder, or the page a subpages' folder is drawn as) and the last its own. 404 "missing" for a key of no row
  // (a document 文档 does not list: "unlisted"; one below a folder the column does not draw, assets/); 400 for no key.
  async function whereAnswer(params) {
    const view = params.get("view") ?? "documents";
    const key = params.get("key") ?? "";
    const kind = keyKind(key);
    if ((view !== "documents" && view !== "all") || !kind) return failure(400, "key", "要找的不对");
    // (A file 文档 lists: one of the folder's own formats, 0.5.2, or a document's by its path, as its row had it before it was registered)
    const fileListed = (relative) => customShown(relative) || (formatOf(relative)?.register === "scan" && listedAt(relative, formatOf(relative).id));
    if (view === "documents" && kind === FILE_ROW && !fileListed(key.slice(kind.length + 1))) return failure(400, "key", "要找的不对");
    if (view === "all" && !allFiles) return failure(404, "missing", "找不到这一项");
    const value = key.slice(kind.length + 1);
    let relative;
    if (kind === "doc") {
      if (!isFileId(value)) return failure(400, "key", "要找的不对");
      let record = store.recordOf(value);
      if ((!record || record.gone) && !scanned) {
        await ready.catch(() => {});
        record = store.recordOf(value);
      }
      if (!record || record.gone) return failure(404, "missing", "找不到这一项");
      if (view === "documents" && !shownDoc(record)) return failure(404, "unlisted", "侧栏不列这一项");
      relative = listedPath(record.path, record.format);
    } else {
      if (!value || !goodDir(value)) return failure(400, "key", "要找的不对");
      relative = value;
    }
    if (view === "documents") await levelWait("");
    const parts = relative.split("/");
    const levels = [];
    for (let at = 0; at < parts.length; at++) {
      const dir = parts.slice(0, at).join("/");
      const step = parts.slice(0, at + 1).join("/");
      const snapshot = await levelSnapshot(view, dir);
      if (!snapshot.ok) return failure(404, "missing", "找不到这一项");
      const index = levelFind(view, snapshot, at === parts.length - 1 ? key : `dir:${step}`);
      if (index < 0) return failure(404, "missing", "找不到这一项");
      levels.push({ dir, version: snapshot.version, total: snapshot.rows.length, index, key: rowKey(view, snapshot.rows[index]) });
    }
    return [200, { ok: true, view, key, path: relative, levels }];
  }

  // GET /__gallery/folder/first?dir=[&skip=<path>…]: the first document of folder `dir` ("" the root) as the column draws it (the workbench's
  // firstFolderDoc, which asked level after level: its firstIn): the first document of that level, else the first one of its first folder that
  // holds one, depth first (32 levels at most; assets/ passed over, a page's subpages' folder gone into as firstIn went into it), none of the
  // rows on their way to the bin (`skip`: paths, what is in them too). { ok, dir, doc } (doc a row of 文档's level, with its looks), { ok, doc: null } for none; 404 for a folder not there.
  async function firstAnswer(params) {
    const dir = params.get("dir") ?? "";
    if (!goodDir(dir)) return failure(400, "dir", "找不到这个文件夹");
    if (!(await levelWait(dir))) return failure(404, "dir", "找不到这个文件夹");
    const skips = params.getAll("skip").filter(Boolean).slice(0, 500);
    const skipped = (at) => skips.some((skip) => at === skip || at.startsWith(`${skip}/`));
    // (one with no record is used by this: it is asked for to be opened)
    // (one that may be a document's of a folder still being read is none of it yet, as one with no record was: passed over)
    const usedRow = async (row) => {
      const docId = row.record || row.kind !== "doc" ? null : await usedAt(row.path, { defer: !scanned });
      return docId ? { ...row, key: `doc:${docId}`, id: docId, record: store.recordOf(docId), light: false } : row;
    };
    const seek = async (at, depth) => {
      const snapshot = await levelSnapshot("documents", at);
      for (let index = snapshot.folderRows; index < snapshot.rows.length; index++) {
        const row = skipped(snapshot.rows[index].path) ? null : await usedRow(snapshot.rows[index]);
        if (row?.record) return { row, dir: at };
      }
      if (depth >= 32) return null;
      for (const folder of snapshot.walk) {
        if (skipped(folder)) continue;
        const found = await seek(folder, depth + 1);
        if (found) return found;
      }
      return null;
    };
    const found = await seek(dir, 0);
    if (!found) return [200, { ok: true, doc: null }];
    const [doc] = await documentsPage([found.row], coverageAt(found.dir));
    return [200, { ok: true, dir: found.dir, doc }];
  }

  // A document's text as its page reads it: { text, problem (null, "large", "encoding"), bytes, stat }, or null. Read whole up to
  // its format's limit: a Gallery document's GALLERY_READ_LIMIT, a plain text file's TEXT_LIMITED_LIMIT (20 MB: the size tiers of
  // 2026-12-12, src/shared/text-tiers.mjs), any other's FOLDER_READ_LIMIT; "large" past it, none of its bytes read. Its size,
  // its hash and its tier are those of the very bytes read (`stat.size` theirs): a file another program grew between its stat
  // and its read (past the limit: "large" as one its stat found so) is never its stat's size with more bytes than that, which
  // took a Markdown file of 2,000,001 bytes into the engine and gave a text page the tier of the bytes before (GPT's
  // cross-check S4-9b, 2026-12-13: tests/unit/text-tiers.mjs).
  // `limit`: another than its format's (the source view's: 20 MB whatever the format, ./folder-source.mjs).
  // `dirs`: one question's over many documents (./texts-read.mjs).
  // `said`: one there that does not read now is told from one that is not (docs/folders.md "Three answers"): { text: "", problem: "unread",
  // known } instead of null, `known` that another program holds it or that it was read before (else one there is no right to, for all time).
  async function textOf(docId, { held = false, limit: asked = null, dirs = null, said: telling = false } = {}) {
    // (Its own file at another place, it may be, nobody knows yet where, and another one at its place: that one never read as this document's,
    // nor taken for it: store.touch below. One opened by its path is listed nowhere, and read.)
    if (isAway(docId) && !explicitNow.has(store.recordOf(docId)?.path)) return telling ? { text: "", problem: "unread", known: true, bytes: null, stat: null } : null;
    const file = store.fileOf(docId);
    const unread = (error = null) => (telling && !saysGone(error) ? { text: "", problem: "unread", known: error?.code === "EBUSY" || Boolean(files.get(docId)?.evidence?.sha256), bytes: null, stat: null } : null);
    // Reached through a link (a folder of its path swapped for a junction to one outside, before the watcher's batch: the review
    // of MF-3, its first): none, nothing of that file read, its inode never taken for this record's (store.touch below).
    const plainly = file ? await reachedPlainly(root, file, { platform: store.platform, dirs, unsaid: null }) : false;
    if (!plainly) return plainly === null ? unread() : null;
    // A file of bytes (an Excel workbook): never read as text, whoever asks (a page of another kind, 隔离预览, 演示视图, a command's
    // route, the search, an export): its stat alone, said "binary" (docs/folders.md "Excel workbooks").
    if (isSheet(docId)) {
      const stat = await fs.stat(file).catch(() => null);
      return stat ? { text: "", problem: "binary", bytes: null, stat } : null;
    }
    let failed = null;
    const stat = await fs.stat(file).catch((error) => { failed = error; return null; });
    if (!stat) return unread(failed);
    const limit = asked ?? (isGallery(docId) ? GALLERY_READ_LIMIT : isText(docId) ? TEXT_LIMITED_LIMIT : FOLDER_READ_LIMIT);
    if (stat.size > limit) return { text: "", problem: "large", bytes: null, stat };
    // `held`: there but not to be read now (another program holds it so): an error, not null.
    const bytes = await fs.readFile(file).catch((error) => {
      if (held && ["EBUSY", "EPERM", "EACCES"].includes(error.code)) throw Object.assign(new Error(`${file} cannot be read now (another program holds it)`), { code: "EBUSY" });
      failed = error;
      return null;
    });
    if (!bytes) return unread(failed);
    stat.size = bytes.length;
    if (bytes.length > limit) return { text: "", problem: "large", bytes: null, stat };
    // What it was read as is evidence of who it is (its hash: a file moved outside is told by it, ./file-registry.mjs).
    // Another known document at its path now (two files swapped before the watcher's batch: ./file-registry.mjs touch): none
    // of this record's, gone for whoever reads it by this id (a page, a commit), until the batch pairs them (the reviews' F1 M1).
    // Its inode with it (a bigint stat's: statEvidence), so that a file swapped in before the watcher's batch is told by it too,
    // whatever its Native ID or none (the recheck's mid 1).
    const sure = await fs.stat(file, { bigint: true }).catch(() => null);
    if (!store.touch(docId, { ...(sure ? statEvidence(sure) : {}), ...contentEvidence(bytes, store.recordOf(docId)?.path ?? "") })) return telling ? { ...unread(), known: true } : null;
    try {
      // Its BOM kept (ignoreBOM: the decoder would take it off), as the file's text: what a write compares with and puts back.
      return { text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes), problem: null, bytes, stat };
    } catch {
      return { text: "", problem: "encoding", bytes, stat };
    }
  }
  // Document `docId`'s view (its format's, with the folder's dialect), or null. A Markdown file the edit service reads is
  // its view (the shadow ids its table keeps: the ids its page shows, which a link's heading is found by).
  async function viewOf(docId, read = null) {
    const record = factsOf(docId);
    const got = read ?? (await textOf(docId));
    if (!record || !got) return null;
    if (!got.problem && markdown && record.format === "markdown") return markdown.view(got.text, docId).view;
    if (!got.problem && gallery && record.format === "gallery-html") {
      // Its hint line none of its view (2b: what a plain browser shows of the draft; its search, its 隔离预览 never show it).
      const shown = gallery.view(withoutDraftNote(got.text));
      return { ...(await loadFormat(formatById("gallery-html"))).view(shown.text), text: shown.text };
    }
    const adapter = await loadFormat(formatById(record.format) ?? formatOf(record.name));
    return adapter.view(got.problem ? "" : got.text, viewOptions(record));
  }

  // Whether document `docId` (read: textOf's) is edited on its page: a format that edits (Markdown), its file read
  // (not too large, UTF-8) and of one name (a hard link is never written: the store refuses it).
  // A Gallery document past GALLERY_EDIT_LIMIT is read-only (its page says so, ./folder-page.mjs: the recheck's mid 4).
  const tooLarge = (record, read) => record.format === "gallery-html" && read.stat.size > GALLERY_EDIT_LIMIT;
  // Edited by an engine of its own (engineFormat: its row's `engine`), never by its row's `edit` alone (MF-1: a plain text file's
  // page is read only, whatever it says from MF-3).
  // A Markdown file too costly to read as Markdown (its view's `costly`: src/formats/markdown/bounded.mjs, a job of it past its time
  // or the worker's heap) is read only too: its page its text as it is, a line on top saying why (data-folder-banner="md-costly").
  const costly = (record, read) => record.format === "markdown" && Boolean(markdown?.view(read.text, record.id).view.costly);
  const editable = (record, read) => formatById(record.format)?.engine != null && !read.problem && read.stat.nlink <= 1 && !tooLarge(record, read) && !costly(record, read) && !readOnlyOf(record.id);

  // An edited document's page (stage P2a-1): the text its pages see (the edit service's, never of a file half written:
  // what was last taken of it meanwhile), the editor put on it (the service's preview: its edit map, profile
  // "markdown"), its pictures and icon served (./folder-view.mjs, on the instrumented page: the text its version is of
  // stays the service's), through the shared pipeline, with the live script (the editor saves by itself and takes a write
  // in where it stands) and the module that follows the folder's links.
  // Where a document's page reads its files (src/core/documents/place.mjs): its stand-in place, <state>/<file id>/doc.html, where
  // nothing is (its file is in the user's folder, where the folder store says): no reference of the page reads a file there (its
  // pictures and icon are served by ./folder-view.mjs, servedView; a Gallery document's own files by its resource place,
  // galleryPlaces below), no link of it names a document (a Gallery document's page blocks are resolved by chipPlaces), and the
  // look is the default of every document (none of its own: the user's) under the one withLook puts on. Made once, with the
  // runtime. (5a-G: core/documents/workspace-places.mjs folderPlaces and workspaceLooks were the old layout's resolver and look
  // service of the state folder, which gave the same; they went with the workspaces.)
  const places = standInPlaces({ folderId: id, state });
  // A Gallery document's own files where its page names them (2a, 6.4): resolved by its place (the relative rule, the folder's
  // root held: src/render/report-html.mjs showOwnFiles, its databases' option icons among them), served by the media routes (handle: src/server/media-route.mjs
  // serveMedia, the places below), before servedView, which leaves a picture shown so as it is.
  // A Markdown page's file blocks and embeds (052-md-links: `[报告.pdf](附件/报告.pdf)<!-- gallery:file -->`, src/formats/markdown/cards.mjs)
  // the same way, by its place (the relative rule): their files handed out by the file route, an embed's HTML or PDF by the embed
  // route (servingHeaders: an HTML file under the embed's sandbox), its pictures servedView's as ever.
  const markdownDoc = (docId) => store.recordOf(docId)?.format === "markdown";
  const galleryPlaces = Object.freeze({ placeOf: (docId) => ((isGallery(docId) || markdownDoc(docId)) && store.fileOf(docId) ? resourcePlace(docId, store.fileOf(docId)) : null), resolveLink: () => null });
  const galleryFiles = (docId, html) => {
    const place = galleryPlaces.placeOf(docId);
    if (!place) return html;
    if (isGallery(docId)) return showOwnFiles(html, { place, mode: "preview" });
    return embedFrames(embedFiles(html, { place, mode: "preview" }), { place, mode: "preview" });
  };
  const looks = defaultLooks(state);

  // What a Markdown document's page is made of besides its text (keptPages): the folder's news so far, the stamps of the
  // editor's modules and the kit's files, its version, its file's path and location revision (a rename: its references'
  // rule, the name its empty title shows), its meta.json (its icon, its look), whether 新建 named it, the folder's settings
  // (pictures of the web, the dialect), the catalog's stamp (the blocks its menu offers, those hidden), the default look and
  // its own, its dialect and the ids its page takes for guesses, and whether it has 批注 (the cards' room, made in its head:
  // service.mjs earlyMarginScript; one kept from before the first of them moved its column as they came). A page whose key and
  // text are those of one kept is that page, byte for byte. Only while the folder is watched (its news drops them): a file
  // opened by itself, a folder of the tests with no watcher, keeps none.
  // A Gallery document's too (0.5.4; before, each opening of an unchanged one made it again: 80 to 370 ms, where a Markdown
  // page kept took 15): its key says besides what its page blocks read (chipPlaces `told`: their targets' titles and icons, a
  // document of another folder's among them, of which this folder has no news), and it is served while the files its making
  // looked at are what they were (`files`, below).
  const keepsPage = (docId, record) => Boolean(watcher) && (isGallery(docId) ? engineOf(docId) === galleryEdits : record?.format === "markdown" && engineOf(docId) === edits && Boolean(markdown));
  const pageKeyOf = (docId, record, meta, editor, kit, report, chips) => JSON.stringify([
    newsTold, editor, kit, report.version, placeWord(docId, record, meta, report.source),
    ...(isGallery(docId) ? ["gallery", chips.told ?? null] : [markdown.dialectOf(docId), markdown.guessed(docId, report.text)]), existsSync(states.for(docId).annotations),
  ]);
  // What a document's page shows besides its text that is not the folder's news: where its file is, what Gallery keeps of it (its icon,
  // its look), the folder's settings, the catalog of blocks. A page kept out of sight is weighed by it too (restRoute).
  const placeWord = (docId, record, meta, source) => JSON.stringify([
    record.path, files.get(docId)?.revision ?? null, meta[docId] ?? null, untitledOf(docId),
    store.placeholder(docId) ?? null, settings, currentCatalog().stamp, looks.shown(null), lookOfDoc(meta, docId, source),
  ]);
  // What the page blocks of a Gallery document show (`chips`: chipPlaces, its `told`) as a word, "" for a document with none: what a
  // page kept out of sight is weighed by. A document renamed elsewhere changes it, which no page that links to it is told.
  const chipsWord = (chips) => (chips.told?.length ? versionOf(JSON.stringify(chips.told)) : "");
  // A Gallery document's page kept is { html, files }: `files` what its making asked of the disk (shared/disk-files.mjs
  // lookingAt: the files it names, for their stamps, and those its checks say are not there). Its folder's news tell of most
  // of them, not of all (what the watcher passes over by name, a build's output or a dot folder; a folder watched in part),
  // so each is looked at again, and one that is not what it was has the page made anew.

  // `served`: told `kept` when the page is one kept (the route says so: x-gallery-page); `ahead`: made before the reader opened it
  // (aheadRoute, a row pressed: ?ahead), which is no opening: the page says so once it is one (POST folder/keep: src/editor/page/ahead.mjs).
  async function editorPage(docId, record, served = {}) {
    const engine = engineOf(docId);
    const own = isGallery(docId);
    const report = await engine.readTaken(docId);
    if (!report) return null;
    const ahead = served.ahead === true;
    if (!ahead) {
      engine.noteTaken(docId, report.source).then((moved) => moved && changesTold(docId), () => {}); // a write of someone else's no announcement told yet: a version of its own, under review
      knownEdit(docId, report).catch(() => {});
      told.set(docId, report.version); // (made ahead: no page of it was told anything, one open elsewhere still is)
    }
    const [editor, kit, meta] = await Promise.all([editorStamp(), Promise.all(ASSETS.map(kitStamp)), metaOf([docId])]);
    const stamps = new Map(ASSETS.map((asset, index) => [asset, kit[index]]));
    const kitAddress = (asset) => `${publicPathOf(asset)}?v=${stamps.get(asset)}`;
    // A Markdown document's page kept, for its text and key (keepsPage), served again: the workbench mounting its frame twice,
    // the document opened again, its page loaded again made it anew each time (seconds for a file of 700 KB, 2026-12-12). Its
    // version is kept as preview() keeps it (engine.opened: the merge base its commits name), as a page made would have it.
    const seen = newsTold;
    // A Gallery document's page blocks resolved across folders first (3e: chipPlaces), and its cards' query route (its blocks'
    // context.workspace: this runtime's, the library's documents); a Markdown document has neither.
    const chips = own ? await chipPlaces(docId, report.text) : places;
    const keptKey = keepsPage(docId, record) ? pageKeyOf(docId, record, meta, editor, kit, report, chips) : null;
    const kept = keptKey ? keptPages.get(docId, keptKey, report.text) : null;
    if (kept && (!own || unchangedFiles(kept.files))) {
      engine.opened(report.text, ahead ? null : docId);
      served.kept = true;
      return own ? kept.html : kept;
    }
    // A Gallery document whose <select> Chrome reads past where parse5 closes it (render/report-tree.mjs selectsReadAlike: a
    // <title>, an <xmp>, a <plaintext> in it running over the paragraphs after it) is no editing page either: the editor's map,
    // made by parse5's reading, would name blocks the browser's page does not have (select-end's review, 2026-12-13).
    if (own && !selectsReadAlike(report.text)) {
      logger.warn?.(`[gallery] ${record.path}: shown read only: Chrome reads a <select> of it past where parse5 closes it`);
      return null;
    }
    // Its steps from here to the page made all synchronous, the trees of the page's texts each read once (render/report-tree.mjs sharingTrees).
    // A page whose end takes no tag of Gallery's even settled (placeAll's `reason` "place": a <frameset>'s, which has no body) is
    // no editing page: null, and documentPage shows it read only (select-end, 2026-12-13; it was a 500 before).
    const made = (make) => {
      try {
        return sharingTrees(make);
      } catch (error) {
        if (error?.reason !== "place") throw error;
        logger.warn?.(`[gallery] ${record.path}: shown read only: ${error.message}`);
        return null;
      }
    };
    const { result: editing, files: lookedAt } = lookingAt(() => made(() => {
      // Its editor's map held apart until the page is made (./page-pipeline.mjs holdMapApart), put back last (putMapBack).
      const { html, snippet, whole, apart } = pageHtml(report.text, {
        place: places.placeOf(docId), places: chips, looks, kit: kitAddress, workspace: own, apart: true,
        instrument: (text) => {
          const made = engine.preview(docId, text, { editor: `/__gallery/edit/v/${editor}/src/editor/page/editor.mjs`, kitTags: (ids) => assetTags(ids, kitAddress, { trusted: true }), ahead });
          // A Gallery document's icon and title are its own file's (its header): none of meta.json's; its file id on its main
          // (data-doc-file: the kit's namespace of a reader's state on this computer, never written into the file).
          const served = servedView(galleryFiles(docId, made.html), { docId, icon: own ? null : iconOf(meta, docId), untitled: own ? null : untitledOf(docId), placeholder: store.placeholder(docId), remote: settings.remoteImages });
          return { ...made, html: own ? withFileId(withBar(docId, served, text), docId) : served };
        },
        live: (shown) => liveReloadScript(docId, report.version, currentCatalog().stamp, servedStamps(shown, docId), { chips: own ? chipsWord(chips) : "" }), // the stamps it names its files by (assets-live.mjs)
        failed: (error) => logger.warn?.(`[gallery] ${record.path}: text editing unavailable: ${error.message}`),
      });
      // A Gallery document's fast checks that fail, as a note at the bottom of its page (render/preview-checks.mjs, 5a-T: as a
      // workspace's document's page had it), found as gallery check <file> finds them (./gallery-checks.mjs) and named by the command
      // that runs them all; the note also lists the kit's layout notes that fail as the page draws them (a chart whose table is gone).
      // Its place the file's own (its folder's references from beside it: resourcePlace), as the command's.
      let checks = "";
      const file = own ? store.fileOf(docId) : null;
      if (file) {
        try {
          checks = checkPanel(checkWord(file), "", {}, {
            base: versionOf(report.source), relative: record.path,
            failures: galleryQuickFailures(report.source, { slug: record.path, place: resourcePlace(docId, file), file }),
          });
        } catch (error) {
          logger.warn?.(`[gallery] ${record.path}: checks unavailable: ${error.message}`);
        }
      }
      // Its look (字体与布局: meta.json's, stage P2c; a Gallery document's author's under it, 2a) on its <html>, as a workspace's document's doc.json's is
      // (a write that changes a Gallery document's author's look told its pages with its "report": tell, 5a-O).
      const shown = placeAll(html, [...(checks ? [{ where: "body-end", text: nonced(checks, 1) }] : []), ...(snippet ? [{ where: "body-end", text: snippet }] : [])]);
      return { page: putMapBack(projectHtml(withLook(shown, lookOfDoc(meta, docId, report.source)), base), apart, base), whole };
    }));
    if (!editing) return null;
    const { whole } = editing;
    // A vault's page in Obsidian's look from its first paint (vaultLook), kept so: news of the folder drops it (news), as any kept page.
    const page = await vaultLook(docId, editing.page);
    // Kept when it is whole (the editor on it: a page shown without, its instrument failed, is made again next time) and no news
    // came while it was made.
    if (keptKey && whole && seen === newsTold) keptPages.set(docId, keptKey, report.text, own ? { html: page, files: lookedAt } : page);
    return page;
  }

  // POST /__gallery/folder/rest { slug, version, chips, reads, notes } (./page-rest.mjs; docs/folders.md "Kept pages"): the page of
  // document `slug` put away by its workbench, at `version` (the one it saved or took in last), its page blocks showing `chips` (as
  // served: chipsWord), its blocks reading the kinds `reads` of the workspace's data, its 批注 at `notes`. Listened for from before
  // anything is compared, so that nothing between is missed; refused where the page is not what the file is now.
  const restable = (slug) => known(slug) && (isGallery(slug) || store.recordOf(slug)?.format === "markdown");
  const strings = (value) => (Array.isArray(value) ? value.filter((each) => typeof each === "string").slice(0, 20) : []);
  async function restRoute({ slug, version, chips = "", reads = [], notes = null } = {}) {
    if (!restable(slug)) return [404, { ok: false, reason: "missing" }];
    if (typeof version !== "string" || !version) return [400, { ok: false, reason: "version" }];
    const page = resting.rest(slug, { version, reads: strings(reads), notes: typeof notes === "string" ? notes : null, chips: String(chips ?? "") });
    const now = await restFacts(slug, { chips: true }).catch(() => null);
    if (!now || now.version !== version || now.chips !== page.chips || page.moved) {
      resting.take(page.key, slug);
      return [200, { ok: false, reason: !now ? "missing" : now.version !== version ? "version" : now.chips !== page.chips ? "chips" : page.moved }];
    }
    Object.assign(page, { hash: now.hash, place: now.place, names: saysName(now.text ?? "", { html: true }) }); // (a Markdown file's text here is its view, HTML too)
    return [200, { ok: true, key: page.key }];
  }
  // What a page kept is weighed by: the hash of its file's bytes, taken before its version is read (a write between: the version
  // another); where it is and what Gallery keeps of it (placeWord); and with `chips` its version and what its page blocks show.
  async function restFacts(slug, { chips = false } = {}) {
    const [record, file] = [factsOf(slug), store.fileOf(slug)];
    const hash = file ? await fileVersion(file) : null;
    if (!record || !hash) return null;
    const read = chips ? await engineOf(slug).read(slug) : null;
    if (chips && !read) return null;
    return {
      hash, version: read?.version ?? null, text: read?.text ?? null, place: placeWord(slug, record, await metaOf([slug]), read?.source),
      chips: chips && isGallery(slug) ? chipsWord(await chipPlaces(slug, read.text)) : "",
    };
  }
  // POST /__gallery/folder/rested { slug, key }: { ok, fresh, reason }. Not fresh: the page is loaded anew, and its rest let go.
  // `drop`: the page is taken away (its time over, its room needed), its rest let go.
  async function restedRoute({ slug, key, drop = false } = {}) {
    if (!restable(slug)) return [404, { ok: false, reason: "missing" }];
    const page = typeof key === "string" ? resting.look(key, slug) : null;
    if (drop === true) {
      if (page) resting.take(key, slug);
      return [200, { ok: true, fresh: false, reason: "dropped" }];
    }
    if (!page) return [200, { ok: true, fresh: false, reason: "unknown" }];
    const why = page.moved ?? (await (async () => {
      // An Obsidian vault's note shown in it, the folder's news not taken in yet: what it shows now is not known.
      if (pending.size && embedReaders.has(slug)) return "news";
      const now = await restFacts(slug, { chips: page.chips !== "" }).catch(() => null);
      return !now ? "missing" : now.hash !== page.hash ? "version" : now.place !== page.place ? "place" : now.chips !== page.chips ? "chips" : page.moved;
    })());
    if (why) resting.take(key, slug);
    return [200, { ok: true, fresh: !why, ...(why ? { reason: why } : {}) }];
  }
  // POST /__gallery/folder/ahead { slug }: the page of a document whose row the reader's pointer rests on, made and kept (keptPages) for
  // the opening likely next, which is served it. No opening: nothing kept of its history, its edits' record or its format, no byte of its
  // file touched. One at a time, whoever asks (the making holds the server's thread), none of a file past AHEAD_LIMIT.
  let makingAhead = false;
  async function aheadRoute({ slug } = {}) {
    const no = (reason) => [200, { ok: true, made: false, reason }];
    if (!restable(slug)) return [404, { ok: false, reason: "format" }];
    if (makingAhead) return no("busy");
    makingAhead = true;
    try {
      if (!scanned && !(await stillAtItsPath(slug))) return no("missing");
      const record = factsOf(slug);
      const stat = await fs.stat(store.fileOf(slug) ?? "").catch(() => null);
      if (!stat || stat.size > AHEAD_LIMIT) return no(stat ? "large" : "missing");
      if (!(await sureAhead(slug, record))) return no("format");
      const read = await textOf(slug);
      if (!read || !keepsPage(slug, record) || !editable(record, read)) return no("format");
      return [200, { ok: true, made: (await editorPage(slug, record, { ahead: true })) !== null }];
    } finally {
      makingAhead = false;
    }
  }
  // POST /__gallery/folder/opened { slug }: the page of a row pressed was loaded with ?ahead (made as no opening of it), and the reader let
  // the button go on the row: what its opening does (detectOpened, editorPage), done now.
  async function openedRoute({ slug } = {}) {
    if (!restable(slug)) return [404, { ok: false, reason: "missing" }];
    await detectOpened(slug);
    const engine = engineOf(slug);
    const report = await engine.read(slug).catch(() => null);
    if (!report) return [200, { ok: false, reason: "missing" }];
    engine.opened(report.text, slug);
    engine.noteTaken(slug, report.source).then((moved) => moved && changesTold(slug), () => {});
    knownEdit(slug, report).catch(() => {});
    return [200, { ok: true }];
  }
  // Whether document `docId`'s record says the format its file has (an .html looked at as its opening looks: detectOpened, which would
  // write the record): its page may then be made with nothing written.
  async function sureAhead(docId, record) {
    if (record?.format === "markdown") return true;
    if (record?.format !== "gallery-html") return false;
    const found = await detection.detect(docId, store.fileOf(docId), { limit: GALLERY_READ_LIMIT, plainLimit: FOLDER_READ_LIMIT }).catch(() => null);
    return Boolean(found) && (!found.sure || found.format === record.format);
  }

  // The served page `html` of a document of the folder with its file id on its main (data-doc-file, 6.1): what the kit keeps a
  // reader's state under on this computer; the file's own data-doc-id (its Native ID) is not written by it.
  // Its first real main, by a parse tree (src/core/documents/identity.mjs: a "<main" in a script, a style or a comment is none).
  // Always the server's, never one the file's author wrote (5a-Q: another document's file id there would be that document's
  // reading state, its pictures' page): written first of the tag's attributes, which a parser keeps over any later one of
  // the name (a duplicate attribute is dropped), whatever the file says after it.
  // The served page `html` of a Gallery document with the bar of its properties under its big title, drawn of `text` (the view it
  // is served of: its head's script, src/formats/gallery-html/property-table.mjs), as a Markdown file's view has its front
  // matter's (render.mjs frontBar): its page's property table (editor/page/front-bar/), read only on a read-only page.
  const withBar = (docId, html, text) => (isGallery(docId) && galleryProperties ? galleryProperties.withPropertiesBar(html, galleryProperties.galleryPropertiesBar(text)) : html);
  const withFileId = (html, docId) => {
    const { main } = identityParts(html);
    if (!main) return html;
    return `${html.slice(0, main.start + 5)} data-doc-file="${docId}"${html.slice(main.start + 5)}`;
  };

  // ---------- an old Gallery document (2b; 9.5's 6 and 9.7 of the unified-folders work) ----------
  // A folder below the root holding doc.html and doc.json, its .html one (./legacy-source.mjs: the scan's rule), listed as
  // one document of the format gallery-legacy, its record's path its doc.html. Shown read only (never written here: the
  // migration into a single .html is an Agent's, gallery migrate, 4a), as the old layout drew it: its natural HTML made the
  // kit's in memory, its place its own folder (the old rule: assets/<flat name> beside its doc.html), its look its doc.json's
  // over the default; a line on top (the folder-page module's words: data-folder-legacy, the folder's absolute path) saying it
  // is an old document an Agent migrates, with 复制给 Agent 的话.
  const isLegacy = (docId) => store?.recordOf(docId)?.format === "gallery-legacy";
  // Its place and the resolver of its page (itself alone: a link to another old document leads nowhere here).
  const legacyPlaces = (docId, file) => {
    const place = makePlace({ fileId: docId, folderId, sourcePath: file, baseDir: path.dirname(file), resourceRoot: path.dirname(file), locationRevision: String(files.get(docId)?.revision ?? "0") });
    const none = Object.freeze({ address: null, workbench: false, fileId: null, name: null, block: null, place: null, stray: false });
    return { place, places: Object.freeze({ placeOf: (id) => (id === docId ? place : null), resolveLink: () => none }) };
  };
  // Its text as its page shows it (the kit's), or one that says why there is none (too large, not UTF-8).
  const legacyText = (docId, read) => {
    if (!read.problem) return shownSource(read.text, { finish: withNeededKitTags }).text;
    const name = escapeAttribute(factsOf(docId)?.name ?? "");
    return `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<title>${name}</title>\n</head>\n<body>\n<main class="doc-page">\n<header class="doc-header"><h1 class="doc-title">${name}</h1></header>\n<p data-folder-problem="${read.problem}" data-folder-size="${read.stat.size}"></p>\n</main>\n</body>\n</html>\n`;
  };
  async function legacyPage(docId) {
    const file = store.fileOf(docId);
    const read = file && (await textOf(docId));
    if (!read) return null;
    const [editor, kit] = await Promise.all([editorStamp(), Promise.all(ASSETS.map(kitStamp))]);
    const stamps = new Map(ASSETS.map((asset, index) => [asset, kit[index]]));
    const version = read.bytes ? versionOf(read.bytes) : versionOf(`${read.stat.size} ${read.stat.mtimeMs}`);
    told.set(docId, version);
    const { place, places: own } = legacyPlaces(docId, file);
    const { html } = pageHtml(legacyText(docId, read), {
      place, places: own, looks, kit: (asset) => `${publicPathOf(asset)}?v=${stamps.get(asset)}`, workspace: false,
      view: (source) => servedView(source, { docId, remote: settings.remoteImages }).replace(/<main\b[^>]*>/i, (tag) => `${tag}\n<div data-folder-legacy="${escapeAttribute(path.dirname(file))}" contenteditable="false"></div>`),
      live: () => liveScript(docId, version, { pictures: false }), // (an old document: its pictures by the old rule, not followed)
    });
    const shown = placeAll(html, [{ where: "head-end", text: presentStyle }, { where: "head-end", text: nonced(`<script type="module" src="/__gallery/edit/v/${editor}/src/editor/page/folder-page.mjs" data-doc-dev></script>`, 1) }]);
    return projectHtml(withLook(shown, looks.shown(place)), base);
  }

  // A document's page: its format's view, served (./folder-view.mjs), through the shared pipeline; read-only unless it
  // is edited (above). A file too big, or not UTF-8, is a page that says so (the folder-page module says it in the UI's
  // language: data-folder-problem). An old Gallery document's is its own (legacyPage).
  async function documentPage(docId, served = {}) {
    if (isLegacy(docId)) return legacyPage(docId);
    const record = factsOf(docId);
    const read = record && (await textOf(docId));
    if (!read) return null;
    // A Gallery document too large to edit: its long data: URLs (inlined pictures) out of the text the page is made of, and
    // back in the page made (cutData).
    const large = !read.problem && tooLarge(record, read) ? cutData(read.text) : null;
    // Held read only by a handover (B2, ./folder-source.mjs heldAsked: `served.held`): its read-only page, never the editor's.
    const held = served.held ?? null;
    if (editable(record, read) && !held) {
      const page = await editorPage(docId, record, served);
      if (page) return page;
    }
    const { problem, bytes, stat } = read;
    const [editor, kit, meta] = await Promise.all([editorStamp(), Promise.all(ASSETS.map(kitStamp)), metaOf([docId])]);
    const stamps = new Map(ASSETS.map((asset, index) => [asset, kit[index]]));
    // Its version as its stream tells it (versionNow): the edit service's for a file it reads (a hard link's, read but
    // never written), else of the file's bytes; one of its own here would have the page shown again and again.
    const version = large ? largeVersion(stat) : (!problem && edited(docId) && (await engineOf(docId).read(docId, read.text).catch(() => null))?.version) || (bytes ? versionOf(bytes) : versionOf(`${stat.size} ${stat.mtimeMs}`));
    told.set(docId, version);
    const made = (await viewOf(docId, large ? { ...read, text: large.text } : read)).text;
    const { html } = pageHtml(made, {
      place: places.placeOf(docId), places, looks, kit: (asset) => `${publicPathOf(asset)}?v=${stamps.get(asset)}`,
      view: (source) => {
        // A Gallery document's with the server's file id on its main, as its editing page's (withFileId, 5a-O: never the author's).
        // Its footnotes numbered by the server (render/footnotes.mjs): no script of the editor's runs on a page read only.
        const shown = withFootnoteNumbers(servedView(galleryFiles(docId, source), { docId, icon: iconOf(meta, docId), untitled: untitledOf(docId), remote: settings.remoteImages }));
        const served = isGallery(docId) ? withFileId(withBar(docId, shown, source), docId) : shown;
        // Where the text would be, an empty paragraph saying why there is none (the folder page's module puts the words in).
        if (problem) return served.replace(/<\/main>/i, () => `  <p data-folder-problem="${problem}" data-folder-size="${stat.size}"></p>\n  </main>`);
        // A Gallery document too large to edit: a line first in its main saying so (its words the folder page's module's).
        const main = tooLarge(record, read) || held ? identityParts(served).main : null;
        // Held by a handover (B2): a line first in its main saying why, the way to the source view (the folder page's module's words).
        if (held && main) return `${served.slice(0, main.end)}<div data-folder-banner="held" data-folder-held="${held.why}" data-folder-from="${held.from}"></div>${served.slice(main.end)}`;
        return main ? `${served.slice(0, main.end)}<div data-folder-banner="edit-large" data-folder-size="${stat.size}"></div>${served.slice(main.end)}` : served;
      },
      live: () => liveScript(docId, version), workspace: false,
    });
    const shown = placeAll(html, [{ where: "head-end", text: presentStyle }, { where: "head-end", text: nonced(`<script type="module" src="/__gallery/edit/v/${editor}/src/editor/page/folder-page.mjs" data-doc-dev></script>`, 1) }]);
    const page = await vaultLook(docId, projectHtml(withLook(shown, lookOfDoc(meta, docId)), base));
    return large ? large.put(page) : page;
  }

  // A page of document `docId` as a reader sees it, no editor: 历史版本's of a version (?version=), the page under review's of the
  // document as it was before (?review=), 演示视图's (?present) and 下载为图片's. `text` (as its pages see it, a view's HTML) through
  // the same pipeline as its page, its pictures and icon served as its page's, a Gallery document's page blocks drawn as its
  // editing page draws them (chipPlaces: their targets' titles and icons now, 5a-O), its look as its page shows it (lookOfDoc: the
  // default, its author's, the reader's own; 0.4.3's pages showed doc.json's), and frozen (routes.mjs versionScript: no live
  // script, its storage its own); `marked`: what it changed of the one before it, or what someone else took out, drawn by the
  // editor's module (editor/page/changes/version.mjs), unless the address says marks=off. `present`: 演示视图's, its links
  // followed in the presentation (editor/page/present-links.mjs: a document of a registered folder by the folder's resolve, its
  // page ?present too; a web address in a tab of its own); with `version` (the version its stream tells, versionNow of the text
  // shown) it follows the document as 0.4.3's 演示视图 did (routes.mjs render: liveReloadScript, no versionScript, the browser's
  // storage the page's own; the main session's 2026-12-09, 5a-O): shown again when someone writes the document (the frame
  // reloads where the reader is, as any reload does), when a package it shows changes or the settings do (./app-routes.mjs
  // onCatalog, tellCatalog), its look told (`look`), and frozen no more.
  async function frozenPage(docId, text, { marked = false, ghosts = [], present = false, version = null } = {}) {
    const [editor, kit, meta] = await Promise.all([editorStamp(), Promise.all(ASSETS.map(kitStamp)), metaOf([docId])]);
    const stamps = new Map(ASSETS.map((asset, index) => [asset, kit[index]]));
    const chips = isGallery(docId) ? await chipPlaces(docId, text) : places;
    const live = present && typeof version === "string";
    if (live) told.set(docId, version);
    // Composed as a page of no folder is (./page-compose.mjs, which a snapshot's page shares): the folder's own parts handed in; a
    // vault's in Obsidian's look as its page is (vaultLook: its links that lead to nothing as the folder has them now).
    return vaultLook(docId, composeFrozenPage(text, {
      place: places.placeOf(docId), places: chips, looks, kit: (asset) => `${publicPathOf(asset)}?v=${stamps.get(asset)}`,
      // A Gallery document's with the server's file id on its main, as its editing page's (withFileId: never the author's, 5a-O):
      // the kit's reading state the reader's of that document (a tab chosen, a database's view), as 0.4.3's pages shared the slug's.
      // Its footnotes numbered by the server (render/footnotes.mjs), as its editing page numbers them: none of the editor runs here.
      view: (source) => {
        const served = withFootnoteNumbers(servedView(galleryFiles(docId, source), { docId, icon: iconOf(meta, docId), remote: settings.remoteImages }));
        return isGallery(docId) ? withFileId(withBar(docId, served, source), docId) : served;
      },
      live: live ? (shown) => liveReloadScript(docId, version, currentCatalog().stamp, servedStamps(shown, docId)) : null,
      look: lookOfDoc(meta, docId, text), base,
      head: [
        ...(marked ? [nonced(`<script type="module" src="/__gallery/edit/v/${editor}/src/editor/page/changes/version.mjs" data-doc-dev></script>`, 1)] : []),
        ...(present ? [nonced(`<script type="module" src="/__gallery/edit/v/${editor}/src/editor/page/present-links.mjs" data-doc-dev></script>`, 1)] : []),
      ],
      body: marked && ghosts?.length ? [nonced(ghostsTag(ghosts), 1)] : [],
    }));
  }

  // The front matter's bar of document `docId` as its pages see the file now (stage P2d: the property table drawn again
  // after a write of someone else's): [status, { ok, bar (its HTML, "" for a file with none) }].
  async function propertiesBar(docId) {
    const record = DOC_ID.test(docId) ? factsOf(docId) : null;
    const read = record && (await textOf(docId));
    // A Gallery document's: the bar of its properties in its head (its format's `bar`), "" for none.
    if (read && !read.problem && record.format === "gallery-html" && gallery?.bar) {
      const report = await galleryEdits.read(docId, read.text).catch(() => null);
      return [200, { ok: true, bar: gallery.bar(read.text), version: report?.version ?? null }];
    }
    if (!read || read.problem || record.format !== "markdown") return [404, { ok: false, reason: "missing" }];
    const report = await edits.read(docId, read.text).catch(() => null);
    return [200, { ok: true, bar: markdown.bar(read.text, docId), version: report?.version ?? null }];
  }

  // A file of the folder at absolute `target`, by its real path still in the folder: that real path, or null.
  const realRoot = () => fs.realpath(root).catch(() => root);
  async function inFolder(target) {
    const real = await fs.realpath(target).catch(() => null);
    if (!real) return null;
    const [inner, outer] = [folderKey(real), folderKey(await realRoot())];
    return inner.startsWith(outer.endsWith(path.sep) ? outer : outer + path.sep) ? real : null;
  }
  // The files of the folder of a name, looked for once and kept until the folder changes (an embed's picture by its name).
  const named = new Map();
  const finder = createNameFinder(root, () => ({ settings, rules }));
  const filesCalled = (name) => {
    const key = name.toLowerCase();
    if (!named.has(key)) named.set(key, finder(name));
    return named.get(key);
  };
  // The place of document `docId` (its file `file`) as the ResourceResolver reads its references (src/core/resources.mjs:
  // the relative rule, a path from the document's folder that stays in the folder's root). Its folder the folder id and its
  // location revision its record's, the FileRegistry's (stage 1b: a move, a rename, a file taken back gives a new one).
  const resourcePlace = (docId, file) => makePlace({
    fileId: docId, folderId, sourcePath: file, baseDir: path.dirname(file), resourceRoot,
    locationRevision: files.get(docId)?.revision ?? createHash("sha256").update(file).digest("hex").slice(0, 12),
    // Its path from the root (a root's doc.html or report.html goes by the folder's rule too: resourceRule, MF-16d).
    relativePath: path.relative(root, file).split(path.sep).join("/"),
  });
  // A picture document `docId` names (`src`, as the file writes it), { path, target } or null: a reference of the document's, found as
  // the folder serves one (./markdown-picture.mjs: the ResourceResolver's relative rule, "/…" from the folder's root, with `wiki`
  // an Obsidian embed's own places after that); null for none.
  async function pictureOf(docId, src, wiki = false) {
    const file = store.fileOf(docId);
    if (!file || typeof src !== "string" || !src) return null;
    return markdownPicture({ place: resourcePlace(docId, file), root, dialect, filesCalled }, src, wiki);
  }

  // A link of document `from` the library resolves (3e, ./document-library.mjs): a page block's (`nativeId`, its
  // data-doc-target: the document of that Native ID found wherever it went) and one that leads out of the folder (another
  // registered folder's document; a file: URL of another drive's): [status, body], or null for the folder's own rule.
  // { ok, kind: "doc", doc, block, folder } (folder: the project id of the folder it is in), 409 ambiguous with its
  // candidates ({ id, folder, title, path, place: its folder's name }), 404 missing, or outside (no registered folder's).
  async function acrossAnswer(from, record, href, nativeId) {
    let session = null;
    const sessionOf = () => (session ??= libraryOf().session());
    const read = await acrossRead(sessionOf, from, record.path, href, nativeId);
    if (!read) return null;
    const { answer, leaves } = read;
    const ownerOf = async (doc) => (doc.project === id ? api : (await sessionOf().folderOf(doc.project))?.runtime ?? null);
    if (answer.candidates) {
      const candidates = [];
      for (const doc of answer.candidates.slice(0, 20)) {
        const shown = await (await ownerOf(doc))?.describe(doc.fileId).catch(() => null);
        candidates.push({ id: doc.fileId, folder: doc.project, title: shown?.title || doc.path, path: doc.path, place: (await sessionOf().folderName(doc.project)) ?? "" });
      }
      return [409, { ok: false, reason: "ambiguous", paths: candidates.map((each) => each.path), candidates, block: answer.block }];
    }
    if (answer.gone) return leaves ? [404, { ok: false, reason: answer.inFolder ? "missing" : "outside" }] : null;
    const doc = answer.found;
    const owner = await ownerOf(doc);
    const facts = owner ? await owner.factsOf(doc.fileId).catch(() => null) : null;
    if (!facts) return [404, { ok: false, reason: "missing" }];
    // A Gallery document's #fragment is a block id, as it is written. A Markdown document's is a heading's anchor, which the folder
    // it is in knows the block of (resolve's own rule: anchorIn): the id of that heading's block, "top" for the title, none (`anchor:
    // "missing"`) for a heading not there, so that the page shows it as it does one of a document of its own folder.
    if (answer.block && doc.format === "markdown" && typeof owner?.anchorOf === "function") {
      const placed = await owner.anchorOf(doc.fileId, answer.block).catch(() => null);
      if (placed) return [200, { ok: true, kind: "doc", doc: facts, ...placed, folder: doc.project }];
    }
    return [200, { ok: true, kind: "doc", doc: facts, block: answer.block, folder: doc.project }];
  }
  // What the library says of link `href` of document `from` (its path in this folder `fromPath`) that may lead out of the folder, asked
  // of the session `sessionOf()` gives (document-library.mjs; made when first asked): { answer, leaves } (`leaves`: the link goes out of the folder as a path or a file: URL, not by
  // `nativeId` alone), or null for one that leads nowhere else (a folder of a vault added alone reads a path from the root from the
  // vault's, resolve's own rule: never another folder's; a file opened by itself has no other folder).
  async function acrossRead(sessionOf, from, fromPath, href, nativeId = null) {
    const reading = readReference(href);
    if (reading.kind === "path" && reading.rooted && innerOfVault()) return null;
    const leaves = reading.kind === "file" || (reading.kind === "path" && linkTarget(fromPath, href).kind === "outside");
    if ((!nativeId && !leaves) || looseOne) return null;
    const file = store.fileOf(from);
    if (!file) return null;
    const answer = await sessionOf().resolve(resourcePlace(from, file), { href, target: nativeId });
    return answer ? { answer, leaves } : null;
  }

  // A file of the folder that is no document, at `relative` (posix, from the root), as a link of document `from` leads to it: a picture,
  // a PDF, a sound, a video of a registered folder (the media plan's P7) its kind, that the page opens it in the workbench's file view
  // (editor/page/folder-links.mjs openFile; a file opened by itself has no file view of its folder), a picture where the media route
  // serves it too; anything else Gallery does not open (the page says so). [status, body].
  const fileAnswer = (from, relative, isFile = true) => {
    const preview = !looseOne && isFile ? previewOf(path.basename(relative))?.id ?? null : null;
    return [200, { ok: true, kind: "other", path: relative, ...(preview ? { preview } : {}), ...(pictureName(relative) ? { picture: `${base}${mediaAddress(from, `/${relative}`)}` } : {}) }];
  };
  // Whether a file of the folder (no folder) is at `relative` (posix, from the root), by its real path still in the folder.
  const fileThere = async (relative) => {
    const real = await inFolder(path.join(root, ...relative.split("/")));
    return Boolean(real && (await fs.stat(real).catch(() => null))?.isFile());
  };

  // The document at the first of `paths` (posix, from the root) that is there while the folder is being read: one it has, else the file
  // on the disk, by the name its folder spells, taken in by itself (earlyTake, as one located); null for none.
  const nearDoc = async (paths) => {
    for (const asked of paths) {
      const there = store.idOf(path.join(root, ...asked.split("/")));
      if (there) return there;
      if (!(await fileThere(asked))) continue;
      const relative = (await spelledOnDisk(asked)) ?? asked;
      const target = path.join(root, ...relative.split("/"));
      if (!(await plainFile(target))) continue;
      if (!scanned) await earlyTake(relative, target);
      else await (settling = settling.then(() => settle(new Set([relative]))).catch(() => {}));
      const taken = store.idOf(target) ?? (await usedAt(relative)); // (listed with no record: ./folder-light.mjs)
      if (taken) return taken;
    }
    return null;
  };
  // Where a link of document `from` leads (./folder-links.mjs): [status, body]. `target`: a page block's data-doc-target.
  async function resolve(from, { href = null, wiki = null, target: nativeId = null }) {
    const facts = factsOf(from);
    if (!facts) return [404, { ok: false, reason: "missing" }];
    // Read from where its file is (an old Gallery document's doc.html in its folder, not the folder it is listed as).
    const record = { ...facts, path: store.recordOf(from)?.path ?? facts.path };
    let targetId = null;
    let anchor = "";
    if (wiki === null) {
      const across = await acrossAnswer(from, record, href, nativeId);
      if (across) return across;
    }
    // The folder still being read (docs/folders.md "Not whole, said"): a name alone decides nothing (the one meant may not be read yet, nor
    // be the only one). What is at the link's own path, beside the document first, is opened, its file taken in where it is not read yet;
    // else "reading", never one of its name elsewhere, nor "missing" (a vault's page makes the note then).
    const near = unreadSaid() === "reading";
    const reading = [409, { ok: false, reason: "reading" }];
    if (wiki !== null) {
      let found = wikiTarget(store.list({ light: true }), record.path, wiki, { inner: innerOfVault(), near });
      if (near && found.missing !== undefined) {
        const taken = await nearDoc(nearPaths(record.path, found.missing, { inner: innerOfVault() }));
        if (taken) found = { doc: { id: taken }, heading: wikiParts(wiki).heading };
      }
      if (found.ambiguous) return [409, { ok: false, reason: "ambiguous", paths: found.ambiguous.slice(0, 20) }];
      if (found.missing !== undefined) {
        // No document of that name: a file of the folder that is none, written with its ending ([[图.png]], [[资料.pdf]]: Obsidian's
        // other files, ./folder-links.mjs wikiFile), opened as a Markdown link to it is (fileAnswer).
        const other = looseOne ? null : await wikiFile(record.path, wiki, { isFile: fileThere, named: filesCalled, inner: innerOfVault() });
        if (other?.ambiguous) return [409, { ok: false, reason: "ambiguous", paths: other.ambiguous.slice(0, 20) }];
        if (other?.path && !(near && formatOf(other.path)?.register === "scan")) return fileAnswer(from, other.path);
        return near ? reading : [404, { ok: false, reason: "missing", target: found.missing }];
      }
      targetId = found.doc ? await usedId(found.doc) : from;
      anchor = found.heading;
    } else {
      const target = linkTarget(record.path, href, { inner: innerOfVault() });
      if (target.kind === "web") return [200, { ok: true, kind: "web", href: target.href }];
      if (target.kind === "unsafe") return [400, { ok: false, reason: "unsafe" }];
      if (target.kind === "outside") return [404, { ok: false, reason: "outside" }];
      anchor = target.anchor;
      if (target.path === "") targetId = from;
      else if (looseOne && target.path !== single.name && !target.path.startsWith("assets/")) return [404, { ok: false, reason: "loose", path: target.path }];
      else {
        targetId = store.idOf(path.join(root, ...target.path.split("/"))) ?? (near ? await nearDoc([target.path]) : null) ?? await usedAt(target.path);
        if (!targetId) {
          // A file of the folder that is no document: a picture opens where the media route serves it; anything else Gallery does not open.
          const real = await inFolder(path.join(root, ...target.path.split("/")));
          const stat = real ? await fs.stat(real).catch(() => null) : null;
          if (stat?.isDirectory()) return [200, { ok: true, kind: "folder", path: target.path }];
          if (stat) return fileAnswer(from, target.path, stat.isFile());
          // Not there: a vault reads the link as Obsidian does, as a wikilink's target (./folder-links.mjs vaultLinkTarget: .md left
          // out, the one of its name in any folder, any case; a file that is no document by its ending), as its page draws it.
          if (near && dialect?.obsidian) {
            const taken = await nearDoc(nearPaths(record.path, linktextOf(href), { inner: innerOfVault() }));
            if (!taken) return reading;
            return [200, { ok: true, kind: "doc", doc: factsOf(taken), ...(anchor ? await anchorIn(taken, anchor) : { block: null }) }];
          }
          const read = dialect?.obsidian && !looseOne ? await vaultLinkTarget(store.list({ light: true }), record.path, href, { isFile: fileThere, named: filesCalled, inner: innerOfVault() }) : null;
          if (read?.ambiguous) return [409, { ok: false, reason: "ambiguous", paths: read.ambiguous.slice(0, 20) }];
          if (read?.path) return fileAnswer(from, read.path);
          if (!read?.doc) return [404, { ok: false, reason: "missing" }];
          targetId = await usedId(read.doc);
        }
      }
    }
    const doc = factsOf(targetId);
    if (!anchor) return [200, { ok: true, kind: "doc", doc, block: null }];
    return [200, { ok: true, kind: "doc", doc, ...(await anchorIn(targetId, anchor, { wiki: wiki !== null })) }];
  }

  // Where `anchor` (a link's #fragment, undone of its escapes) leads in document `targetId` of this folder: { block } (the id of the
  // block it names, "top" for the document's title) and, for one not there, `anchor: "missing"` (the document then opens at its top).
  // resolve's answer for a link into a document of this folder, and, asked of the folder a link of another's leads into (`anchorOf`
  // below, acrossAnswer), the same for a link out of the folder.
  async function anchorIn(targetId, anchor, { wiki = false } = {}) {
    // A Gallery document's #fragment names a block of it by its id (data-block-id, any block, as the kit's reveal and the
    // editor's jump find it), never a heading's anchor as a Markdown file's (5a-D: its view's headings have none, which
    // headingFor read as a Markdown view's and threw: 500 for a link to another Gallery document's block). One written
    // <block id>/<record id> (shared/record-place.mjs) names a record of a database there: there where its database is, the
    // block given whole, the page that opens it saying a record its database has no row for (editor.mjs revealBlock). One this run
    // has not opened yet is a Gallery document too (galleryAt: its record says web-html until its page is opened, 0.5.2: a link to
    // its block went the Markdown way, 500 where it has a heading with no id, a block not there where it has none).
    if (galleryAt(targetId)) {
      const text = (await textOf(targetId, { limit: GALLERY_READ_LIMIT }))?.text ?? "";
      const record = recordPlace(anchor);
      const there = text.includes(`data-block-id="${escapeAttribute(anchor)}"`) || (record !== null && text.includes(`data-block-id="${escapeAttribute(record.block)}"`));
      return { block: there ? anchor : null, ...(there ? {} : { anchor: "missing" }) };
    }
    const view = await viewOf(targetId);
    // A vault's `#^id` a block of the note by its id, `#A#B` a heading under a heading (Obsidian alignment S9: ./folder-links.mjs
    // blockFor, headingFor's `nested`); one not there opens the note at its top, said as a heading not there is.
    if (dialect?.obsidian && blockAnchor(anchor)) {
      const block = view ? blockFor(view, anchor) : null;
      return { block, ...(block ? {} : { anchor: "missing" }) };
    }
    const heading = view?.headings ? headingFor(view.headings, anchor, { wiki, nested: Boolean(dialect?.obsidian) }) : null;
    return { block: heading?.title ? "top" : heading?.id ?? null, ...(heading ? {} : { anchor: "missing" }) };
  }

  // Which links of document `from` lead to nothing (./folder-links.mjs missingLinks), its page's `wiki` (what stands between
  // [[ and ]]) and `href` (its Markdown links' addresses) as it asks (editor/page/folder-links.mjs paintFolderLinks): a vault's
  // Markdown page and a vault's Gallery document draw those paler, as Obsidian draws a link to a note not there. Read only, the
  // file by a click's rule (resolve, above): a document of the folder, or another file of it on the disk. Elsewhere (no vault, a
  // file opened by itself, whose folder's other files are none of this runtime's) none missing. [status, body].
  async function linkStatus(from, { wiki, href }) {
    const facts = factsOf(from);
    if (!facts) return [404, { ok: false, reason: "missing" }];
    const obsidian = Boolean(dialect?.obsidian);
    if (!obsidian || looseOne) return [200, { ok: true, obsidian, missing: { wiki: [], href: [] } }];
    // (The folder still being read: none said missing; the page asks again once it is, linksTold.)
    return [200, { ok: true, obsidian, missing: await missingOf(from, { wiki, href }) }];
  }
  // Which of `wiki` and `href` (link-status's) of document `from` of a vault lead to nothing, by a click's rule (above). A link out of the
  // folder leads somewhere where the library has the document it names in another registered folder (acrossRead: as a click opens
  // it, one session for all the page's links), or several of that name (the click asks which); one to a file of no document there is
  // none (a click says it missing).
  async function missingOf(from, { wiki, href }) {
    if (unreadSaid() === "reading") return { wiki: [], href: [] };
    const exists = async (relative) => {
      const target = path.join(root, ...relative.split("/"));
      if (store.idOf(target)) return true;
      const real = await inFolder(target);
      return Boolean(real && (await fs.stat(real).catch(() => null)));
    };
    const fromPath = store.recordOf(from)?.path ?? factsOf(from)?.path ?? "";
    // The library's answers waited for CHIPS_WAIT at most for all of them (a registered folder slow to read, as a page block's: chipPlaces):
    // one not answered by then leads nowhere, as before the library was asked.
    let session = null;
    let late = null;
    let deadline = null;
    const across = (address) => {
      deadline ??= new Promise((resolve) => {
        late = setTimeout(() => resolve(false), CHIPS_WAIT);
      });
      const asked = acrossRead(() => (session ??= libraryOf().session()), from, fromPath, address).then((read) => Boolean(read?.answer.found || read?.answer.candidates), () => false);
      return Promise.race([asked, deadline]);
    };
    try {
      return await missingLinks({ docs: store.list({ light: true }), from: fromPath, wiki, href, exists, isFile: fileThere, named: filesCalled, inner: innerOfVault(), across });
    } finally {
      clearTimeout(late);
    }
  }
  // A vault's embeds of notes (Obsidian alignment S10: ./folder-embeds.mjs), what its Markdown page shows of them, read only: a note
  // of the folder by a click's rule (wikiTarget), its view as its own page's (viewOf, the folder's dialect), never a file past
  // EMBED_FILE_MOST read for it; its pictures through the folder's media route as the page is served (its base before it), the
  // settings' 显示远程图片 as on its own page. What each page was answered from (the notes it read, its own too) kept for
  // embedsTold, a page's at most, its last answer's.
  const embeds = createEmbeds({
    docs: () => store.list({ light: true }),
    pathOf: (docId) => store.recordOf(docId)?.path ?? null,
    near: () => unreadSaid() === "reading",
    isMarkdown: (docId) => store.recordOf(docId)?.format === "markdown",
    read: async (docId) => {
      const got = await textOf(docId, { limit: EMBED_FILE_MOST }).catch(() => null);
      if (!got || got.problem) return { problem: got?.problem === "large" ? "large" : "unreadable" };
      const view = await viewOf(docId, got);
      if (!view || view.costly) return { problem: view?.costly ? "large" : "unreadable" };
      // Its view with its characters mapped (the format's own, made here: the worker's is light), asked only of a note an embed
      // leaves something out of (a comment, a block id's marker: Obsidian's reading view shows none of them).
      const record = factsOf(docId);
      return { view, full: () => (record ? noteView(got.text, viewOptions(record)) : null) };
    },
    missingOf: (docId, links) => missingOf(docId, links),
    inner: () => innerOfVault(),
    remote: () => settings.remoteImages !== false,
    address: (value) => workspaceAddress(value, base),
  });
  // page doc id -> { ids: the notes its answers read, self: whether one showed a part of that page itself (its `![[本页#小节]]`) }
  const embedReaders = new Map();
  // What a vault's Markdown page `from` shows of its embeds `wiki` (what stands between ![[ and ]]): [status, body]. Elsewhere (no
  // vault, a file opened by itself, a page of another format) none opened.
  async function embedsAnswer(from, wiki) {
    if (!factsOf(from)) return [404, { ok: false, reason: "missing" }];
    const obsidian = Boolean(dialect?.obsidian) && !looseOne;
    if (!obsidian || store.recordOf(from)?.format !== "markdown") return [200, { ok: true, obsidian, embeds: Object.fromEntries(wiki.map((each) => [each, null])), parts: {} }];
    const got = await embeds.answer(from, wiki);
    const before = embedReaders.get(from);
    embedReaders.delete(from);
    embedReaders.set(from, { ids: new Set([...(before?.ids ?? []), ...got.read]), self: Boolean(before?.self || got.self) });
    while (embedReaders.size > 200) embedReaders.delete(embedReaders.keys().next().value);
    return [200, { ok: true, obsidian, embeds: got.embeds, parts: got.parts }];
  }
  // The pages showing a note of `touched` (a settle's: written, by anyone) told so ("embeds <stamp>"): each asks again what its embeds
  // show. A page's own file among them only for a page that shows a part of itself (its words typed there, or written outside: its
  // `![[本页#小节]]` follows them); any other page's own writes tell it nothing.
  function embedsTold(touched) {
    if (!dialect?.obsidian || !embedReaders.size || !touched.size) return;
    for (const listener of listeners) {
      const read = listener.slug ? embedReaders.get(listener.slug) : null;
      if (read && !listener.response.destroyed && [...touched].some((docId) => (docId !== listener.slug || read.self) && read.ids.has(docId))) listener.response.write(`data: embeds ${Date.now()}\n\n`);
    }
  }
  // A vault's page `html` of document `docId` (docs/folders.md "Their looks") as it is served, drawn so from its first paint: its <html>
  // marked data-ge-obsidian ("markdown" a Markdown page's: the kit's obsidian.css draws its internal Markdown links and its wikilinks
  // as Obsidian's; "gallery" a Gallery document's, its wikilinks alone, its own links Gallery's), and the links its main shows that
  // lead to nothing (./folder-links.mjs viewLinks, missingOf) in a sheet of the page's own (<style data-doc-dev data-ge-folder-links>,
  // its data-ge-asked naming what was asked, that the page asks only of links it comes to have: editor/page/folder-links.mjs
  // paintFolderLinks). Neither the view nor the file changes. Another folder's page, another format's, a file opened by itself: as it is.
  // The page made already (megabytes of a big Markdown file's, its editor's map in it) is never read as a tree again: its root's start
  // tag read from its start (withRootAttributes), the sheet put right after its <head> start tag as the parser reads the head alone
  // (identityParts; a page of no <head> tag of its own after its <html> one), where nothing of the page's is drawn yet.
  async function vaultLook(docId, html) {
    const format = store?.recordOf(docId)?.format;
    const kind = format === "markdown" ? "markdown" : format === "gallery-html" ? "gallery" : null;
    if (!dialect?.obsidian || looseOne || !kind || typeof html !== "string") return html;
    const asked = viewLinks(html, { markdown: kind === "markdown" });
    const missing = await missingOf(docId, asked).catch(() => null);
    const marked = withRootAttributes(html, (name) => name === "data-ge-obsidian", [["data-ge-obsidian", kind]]);
    const at = missing ? identityParts(marked).head?.end ?? rootStartTag(marked)?.end ?? null : null;
    if (at === null) return marked;
    const sheet = `<style data-doc-dev data-ge-folder-links data-ge-asked="${escapeAttribute(JSON.stringify(asked))}" data-ge-missing="${escapeAttribute(JSON.stringify(missing))}">${unresolvedSheet(missing)}</style>`;
    return `${marked.slice(0, at)}\n  ${sheet}${marked.slice(at)}`;
  }
  // A vault's pages told that what their links may lead to changed (a document or another file of the folder come, gone, renamed
  // or moved: `batch`, a settle's): each asks again (paintFolderLinks), never the pages of another format's (a data file's).
  function linksTold(batch, changed) {
    if (!dialect?.obsidian || !(changed || [...batch].some((relative) => relative === null || !docs.has(relative)))) return;
    for (const listener of listeners) {
      const format = listener.slug ? store?.recordOf(listener.slug)?.format : null;
      if ((format === "markdown" || format === "gallery-html") && !listener.response.destroyed) listener.response.write(`data: links ${Date.now()}\n\n`);
    }
  }

  // ---------- 3e: references and cards across folders (./document-library.mjs; docs/folders.md "References between documents") ----------
  // What of the folder others may refer to: its Gallery documents (opened, or shown as one by their first 8 KB) and its Markdown
  // documents; a file opened by itself none (its folder is no registered one). One an opening has just found a Gallery
  // document is one already, while its record is being written (detectOpened: the detection's verdict first, its record's
  // format after an await; between them the hint is dropped and the record still says web-html, and a page block drawn
  // then found it gone).
  const referableFormat = (docId, format) => {
    const shown = format === "web-html" && detection.formatOf(docId) === "gallery-html" ? "gallery-html" : shownFormat(docId, format);
    return shown === "gallery-html" || shown === "markdown" ? shown : null;
  };
  // Whether document `docId` is a Gallery document as a link to it reads it (resolve, isGalleryAt): its record's format, or one not
  // opened yet that its first 8 KB or its opening's detection say is one, its record still web-html (referableFormat's, the format
  // its row and its page block show).
  const galleryAt = (docId) => isGallery(docId) || referableFormat(docId, store?.recordOf(docId)?.format ?? null) === "gallery-html";
  // A Gallery document's Native ID: its record's, else what its first 8 KB said (hints), else its first 8 KB read now (kept
  // for each size and time of its file); null for none (one never stamped: a reference to it is its path alone).
  const headIds = new Map(); // doc id -> { key, nativeId }
  async function nativeOfDoc(docId, file) {
    const record = files.get(docId);
    const known = record?.nativeId ?? record?.evidence?.nativeId ?? hints.get(docId)?.nativeId ?? null;
    if (known) return known;
    const stat = await fs.stat(file).catch(() => null);
    if (!stat?.isFile() || (stat.size > 1024 && stat.blocks === 0)) return null; // a cloud drive's placeholder: never read for it
    const key = `${stat.size} ${stat.mtimeMs}`;
    const kept = headIds.get(docId);
    if (kept?.key === key) return kept.nativeId;
    let nativeId = null;
    let handle = null;
    try {
      handle = await fs.open(file, "r");
      const head = Buffer.alloc(Math.min(HINT_BYTES, stat.size));
      await handle.read(head, 0, head.length, 0);
      nativeId = headOf(head.toString("utf8")).nativeId ?? null;
    } catch {
      // unreadable now: its path alone
    } finally {
      await handle?.close();
    }
    headIds.set(docId, { key, nativeId });
    return nativeId;
  }
  // [{ id, path, file, format, nativeId }]: the documents of the folder a reference may name (the library's).
  async function referable() {
    await ready;
    if (single || closed) return [];
    const found = [];
    for (const doc of store.list()) {
      const format = referableFormat(doc.id, doc.format);
      const file = format ? store.fileOf(doc.id) : null;
      if (file) found.push({ id: doc.id, path: listedPath(doc.path, doc.format), file, format, nativeId: format === "gallery-html" ? await nativeOfDoc(doc.id, file) : null });
    }
    return found;
  }
  // What a page block naming document `docId` shows of it: { title, icon } (a Gallery document's header; a Markdown
  // document's file name and meta.json's icon), and its place (a picture icon's), or null.
  async function describe(docId) {
    await ready;
    const record = store?.recordOf(docId);
    const format = record ? referableFormat(docId, record.format) : null;
    const file = format ? store.fileOf(docId) : null;
    if (!file) return null;
    if (format === "gallery-html") {
      const head = await headerOf(docId);
      return { title: head?.title || untitledOf(docId), icon: head?.icon ?? null, place: resourcePlace(docId, file) };
    }
    const meta = await metaOf([docId]);
    return { title: untitledOf(docId), icon: iconOf(meta, docId), place: resourcePlace(docId, file) };
  }
  // The documents' facts as the cards read them, and what changed of them told (./folder-facts.mjs). A text is read as a reader that is
  // no page reads it (the engine's peekTaken: no take, no shadow ids kept; 3e's review).
  const folderFacts = createFolderFacts({
    project: id, root, ready, logger,
    known: opened.then(async () => {
      if (single || !files.ids(folderId).length) return false;
      await treeFeed.made(); // (the sidebar's first level first: the cards' looks at every file made it wait 160 ms more at 24,000 documents)
      return true;
    }).catch(() => false),
    closed: () => closed,
    ids: () => (single || closed ? [] : files.ids(folderId)),
    placeOf(docId, { listed }) {
      const doc = listed ? store?.listed(docId) : store?.recordOf(docId);
      const format = doc && !doc.gone && !doc.light ? referableFormat(docId, doc.format) : null;
      return format ? { file: path.join(root, doc.path), format, unsure: format === "gallery-html" && doc.format !== "gallery-html" } : null;
    },
    async sure(docId) {
      await detectOpened(docId);
      return isGallery(docId);
    },
    read: (docId) => engineOf(docId).peekTaken(docId),
    headOf: (docId) => headerOf(docId),
    nameOf: (docId) => untitledOf(docId),
    iconOf: async (docId) => iconOf(await metaOf([docId]), docId),
    createdOf: (docId) => Date.parse(files.get(docId)?.created ?? ""),
    opened: () => states.keptIds(),
    marks: () => [store?.structure() ?? null, hintNotes.version, detection.version],
    since([records, hinted, found]) {
      const each = [store?.changedSince(records), hintNotes.since(hinted), detection.changedSince(found)];
      return each.every(Boolean) ? new Set(each.flatMap((ids) => [...ids])) : null;
    },
    cache: {
      file: () => path.join(states.cache("facts"), `${folderId}.jsonl`),
      write: (file, bytes) => store.write(file, bytes),
      app: galleryVersion,
      // (What a Markdown view's words may go by besides its text: viewOptions', but its id and its name.)
      view: () => [htmlLang(fileLanguage()), ...["wikilinks", "breaks", "obsidian"].filter((name) => dialect?.[name])].join(" "),
    },
    tell: (kinds) => (documentsLibrary ? documentsLibrary.told(kinds) : tellData(kinds)),
  });
  const documentFacts = (docId, options) => folderFacts.of(docId, options);
  const noteFacts = (docIds) => folderFacts.note(docIds);
  const factsChanged = () => folderFacts.changed();
  // A card's document answered (and written) before the folder is read whole where its page is (C1: earlyRoute); any other once it is.
  async function foundOrRead(docId) {
    await opened;
    if (!scanned && !(known(docId) && (await stillAtItsPath(docId)))) await ready;
  }
  // Its text as its pages see it ({ source, text }: a table card's), or null; read as documentFacts reads it.
  async function documentText(docId) {
    await foundOrRead(docId);
    const record = store?.recordOf(docId);
    if (!record || referableFormat(docId, record.format) === null || !store.fileOf(docId)) return null;
    if (record.format !== "gallery-html" && record.format !== "markdown") return null;
    const stat = await fs.stat(store.fileOf(docId)).catch(() => null);
    if (!stat?.isFile() || stat.size > FOLDER_READ_LIMIT || (stat.size > 1024 && stat.blocks === 0)) return null;
    const report = await engineOf(docId).peekTaken(docId).catch(() => null);
    return report && typeof report.source === "string" ? { source: report.source, text: report.text ?? report.source } : null;
  }
  // Its to-dos checked from a card (workspace.setTodo: POST /__gallery/workspace/todo, here or the home's): its engine's setTodos,
  // one commit of the reader's. [status, answer].
  async function setTodos(docId, items) {
    await foundOrRead(docId);
    const record = typeof docId === "string" && DOC_ID.test(docId) ? store.recordOf(docId) : null;
    if (!record || (record.format !== "gallery-html" && record.format !== "markdown") || !store.fileOf(docId)) return [404, { ok: false, reason: "missing", ...saying("找不到这份文档") }];
    // One its page shows read-only for its size (a Gallery document past GALLERY_EDIT_LIMIT, a Markdown one past
    // FOLDER_READ_LIMIT): refused as its commit route refuses it (3e's review: a card's check never writes what its page cannot).
    const size = (await fs.stat(store.fileOf(docId)).catch(() => null))?.size ?? 0;
    if (size > (record.format === "gallery-html" ? GALLERY_EDIT_LIMIT : FOLDER_READ_LIMIT)) return [409, { ok: false, reason: "large", ...saying("这份文档超过 2 MB，太大了，Gallery 只读打开它，这次的修改没有存下") }];
    const answer = await engineOf(docId).setTodos(docId, items);
    noteFacts([docId]);
    return answer;
  }
  // POST /__gallery/workspace/todo { slug, items } (a card's check of a to-do of any registered folder's document): the library's.
  async function todoRoute({ slug, items } = {}) {
    if (typeof slug !== "string" || !DOC_ID.test(slug) || !Array.isArray(items)) return [400, { ok: false, reason: "body" }];
    if (known(slug)) return setTodos(slug, items);
    return (await libraryOf().setTodos(slug, items)) ?? [404, { ok: false, reason: "missing", ...saying("找不到这份文档") }];
  }
  // The pages of the folder told that kinds `kinds` of the cards' facts changed ("data <kind>": the live script's
  // doc-workspace-change), once for a burst.
  const dataToTell = new Set();
  let dataTimer = null;
  const tellData = (kinds) => {
    for (const kind of kinds) dataToTell.add(kind);
    if (dataTimer || !dataToTell.size) return;
    dataTimer = setTimeout(() => {
      dataTimer = null;
      const told = [...dataToTell];
      dataToTell.clear();
      for (const listener of listeners) if (listener.slug) for (const kind of told) listener.response.write(`data: data ${kind}\n\n`);
    }, 50);
    dataTimer.unref?.();
  };
  // The library this folder's pages go by: the server's (every registered folder), else one of this folder alone (a runtime
  // made by itself: a command's, a test's).
  let ownLibrary = null;
  const libraryOf = () => documentsLibrary ?? (ownLibrary ??= createDocumentLibrary({ folderIds: () => [id], runtimeOf: async () => api, openOf: () => api, files, logger }));
  // What the cards of the folder's pages read (GET /__gallery/workspace/query: the kit's context.workspace): the library's
  // documents, every registered folder's (this one's alone without a server's library); nothing of them kept on disk.
  let cards = null;
  // What each of this folder's documents' instances asked for (the kinds and the tables, what its export embeds: exportSnapshot
  // below), told by the document's page once a query was answered (POST /__gallery/workspace/asked, askedRoute: the Host, the
  // Origin, the token; a GET keeps nothing: Astra's security review of 2026-12-12, its finding on the cards' query), kept as the old home
  // workspace's index keeps the tables (.gallery/cache/workspace/<slug>.json) but in the folder's own data, never the folder:
  // <state>/cards-asked/<file id>.json.
  const cardsOf = () => (cards ??= createIndex({ root: null, read: async () => null, library: libraryOf(), across: true, folders: activity, keep: path.join(state, "cards-asked") }));
  // POST /__gallery/workspace/asked { doc, kind, table? } (above): what a block of document `doc` (a file id of this folder's)
  // asked of the cards and was answered, a kind of QUERY_KINDS and, a table's, "<slug>#<key>"; kept for its export.
  async function askedRoute({ doc, kind, table = null } = {}) {
    if (typeof doc !== "string" || !DOC_ID.test(doc) || !known(doc)) return [404, { ok: false, reason: "missing" }];
    return cardsOf().remember(doc, kind, table ?? null);
  }
  // What each page block of Gallery document `docId` (its text `text`, else its file's now) names now, as an export writes it (5a-O:
  // ./gallery-export.mjs exportGalleryFile's `chips`, its words its target's title as 0.4.3's export of a page alone wrote them):
  // { [chipKey of its link and target]: { title } | { gone: true } | { unsure: true } | null }, resolved as its page draws them
  // (chipPlaces: this folder first, then the library's other folders, CHIPS_WAIT at most), titles alone (no place, no file id).
  async function exportChips(docId, text = null) {
    await ready;
    const file = known(docId) ? store.fileOf(docId) : null;
    if (!file) throw Object.assign(new Error("no such document"), { reason: "missing" });
    const source = text ?? (await textOf(docId))?.text ?? "";
    const links = pageChipLinks(source);
    if (!links.length) return {};
    return chipTitles(links, resourcePlace(docId, file), await chipPlaces(docId, source));
  }
  // What page blocks (`links`) of the document at `place` name, as `resolver` (chipPlaces) read them, as data (the search's worker's, an export's).
  function chipTitles(links, place, resolver) {
    const targetOf = linkTargets(place, resolver);
    return Object.fromEntries(links.map(({ href, target }) => {
      const shown = targetOf(href, target);
      return [chipKey(href, target), !shown ? null : shown.gone ? { gone: true } : shown.unsure ? { unsure: true } : { title: shown.title ?? null }];
    }));
  }
  // What the offline file of Gallery document `docId` embeds of the cards' facts (./folder-snapshot.mjs): of this folder's
  // documents alone (a file opened by itself: itself), of the kinds its blocks were seen to query, each named by a number of the
  // export's (doc-<n>), the document by what its offline file's main[data-doc-id] says (ownName of `text`: its text as the
  // export reads it), never a file id or a folder's id; `path` orders the numbers; its `activity` the record's days of this
  // folder's documents alone (the page's cards sum every folder's). Throws `reason` "leak" where one of the folder's ids would
  // be in it (the export then embeds nothing).
  async function exportSnapshot(docId, text = null) {
    await ready;
    if (!known(docId)) throw Object.assign(new Error("no such document"), { reason: "missing" });
    const source = text ?? (await textOf(docId))?.text ?? "";
    const docs = store.list().filter((doc) => referableFormat(doc.id, doc.format) && store.fileOf(doc.id)).map((doc) => ({ id: doc.id, path: listedPath(doc.path, doc.format) }));
    if (!docs.some((doc) => doc.id === docId)) docs.push({ id: docId, path: path.basename(store.fileOf(docId) ?? "") || "document" });
    return folderSnapshot({ own: { id: docId, name: ownName(source) }, docs, factsOf: documentFacts, textOf: documentText, asked: await cardsOf().asked(docId), folder: id, activity });
  }
  // A reading of a page block's target as the page's resolver hands it (src/core/documents/place.mjs LinkReading, with the
  // target's facts or candidates: render/page-chips.mjs documentOf), of the library's answer.
  const NO_DOCUMENT = Object.freeze({ address: null, workbench: false, fileId: null, name: null, block: null, place: null, stray: false });
  // `session`: the library's session the answer is of (its folders read once), else a new one.
  async function readingOf(answer, session = null) {
    if (!answer) return NO_DOCUMENT;
    if (answer.candidates) return Object.freeze({ ...NO_DOCUMENT, fileId: "?", block: answer.block, candidates: answer.candidates.map((doc) => doc.fileId) });
    if (answer.gone) return Object.freeze({ ...NO_DOCUMENT, fileId: "-", block: answer.block, facts: { title: null, icon: null } });
    const doc = answer.found;
    const owner = doc.project === id ? api : await (session ?? libraryOf().session()).folderOf(doc.project).then((folder) => folder?.runtime ?? null);
    const shown = owner ? await owner.describe(doc.fileId).catch(() => null) : null;
    if (!shown) return Object.freeze({ ...NO_DOCUMENT, fileId: "-", block: answer.block, facts: { title: null, icon: null } });
    return Object.freeze({ ...NO_DOCUMENT, fileId: doc.fileId, name: doc.path, block: answer.block, place: shown.place, facts: { title: shown.title, icon: shown.icon } });
  }
  // The resolver a Gallery document's page draws its page blocks by (render/page-chips.mjs, `anyMention`): each block's link
  // (and its target's Native ID) resolved here, on the runtime's thread, first by this folder alone (localAnswer: no other
  // folder asked), the rest by the library, across folders, for CHIPS_WAIT at most (3e's review: a registered folder slow
  // to read, a network drive's, held up every page with a page block); one not answered by then drawn as written (its words,
  // its link: NO_DOCUMENT), as a page block of a folder not read is. The places otherwise the stand-ins' (`places`).
  async function chipPlaces(docId, text, links = pageChipLinks(text)) {
    const file = store.fileOf(docId);
    if (!links.length || !file) return places;
    const from = resourcePlace(docId, file);
    const readings = new Map();
    const across = [];
    for (const link of links) {
      const answer = await localAnswer(from, link).catch(() => null);
      if (answer) readings.set(chipKey(link.href, link.target), await readingOf(answer));
      else across.push(link);
    }
    if (across.length) {
      const session = libraryOf().session();
      let late = null;
      const deadline = new Promise((resolve) => {
        late = setTimeout(resolve, CHIPS_WAIT);
      });
      await Promise.race([deadline, Promise.all(across.map(async ({ href, target }) => {
        const reading = await readingOf(await session.resolve(from, { href, target }).catch(() => null), session).catch(() => NO_DOCUMENT);
        readings.set(chipKey(href, target), reading);
      }))]);
      clearTimeout(late);
    }
    // Frozen as it stands: one the library answers after the deadline is no part of this page.
    const drawn = new Map(readings);
    // What they say, for a page kept (pageKeyOf): each link's document, its words and its place.
    const told = [...drawn].map(([key, { fileId, name, block, candidates = null, facts = null, place = null }]) => [key, fileId, name, block, candidates, facts, place && [place.fileId, place.folderId, place.sourcePath, place.locationRevision, existsSync(place.sourcePath)]]);
    return Object.freeze({ told, placeOf: places.placeOf, anyMention: true, resolveLink: (_from, href, { target = null } = {}) => drawn.get(chipKey(href, target)) ?? NO_DOCUMENT });
  }
  // A page block's link answered by this folder alone, when chooseTarget's choice cannot be another (src/core/documents/
  // references.mjs): a link of a path to a document of this folder that is the one its target names (the same Native ID: its
  // first rule) or that names none (the path alone). { found, block } as the library answers, or null (the library's to say).
  async function localAnswer(from, { href, target }) {
    const reading = readReference(href);
    if (reading.kind !== "path" && !(reading.kind === "self" && target)) return null;
    const file = reading.kind === "self" ? from.sourcePath : referencePath(from.baseDir, reading, { root: from.resourceRoot ?? null });
    const docId = file ? store.idOf(file) : null;
    const record = docId ? store.recordOf(docId) : null;
    const format = record ? referableFormat(docId, record.format) : null;
    if (!format || !store.fileOf(docId)) return null;
    if (target && (format !== "gallery-html" || (await nativeOfDoc(docId, store.fileOf(docId)))?.toLowerCase() !== target.toLowerCase())) return null;
    return { found: { fileId: docId, project: id, path: listedPath(record.path, record.format) }, block: reading.fragment || null };
  }
  // GET /__gallery/folder/mentions?from=<doc id>: what "@" and the link box of a Gallery document's page offer (links/pages.mjs):
  // every registered folder's documents, this folder's first, each { slug: its file id, title, icon, parent (its folder in
  // gray: another folder's name before it), href (the reference this document writes to it), target (its Native ID, a
  // Gallery document's), folder (its folder's project id) }. Each folder waited for MENTIONS_WAIT at most (`wait`: the tests'),
  // read on its own (the library session's reads()): one not read by then is in `slow` ([{ folder: its project id, name }]), its
  // documents left out, the others answered (4b: one slow folder held up the whole list); its read goes on, for the next ask.
  // And the extensions' columns (`extensions`: extensionsListed), which a link of the page to an entry's address reads.
  async function mentionsAnswer(from, { wait = MENTIONS_WAIT } = {}) {
    const file = typeof from === "string" && DOC_ID.test(from) ? store.fileOf(from) : null;
    if (!file || !known(from)) return [404, { ok: false, reason: "missing" }];
    const columns = extensionsListed();
    const session = libraryOf().session();
    const place = resourcePlace(from, file);
    const reads = session.reads();
    const ordered = [...reads.filter((each) => each.project === id), ...reads.filter((each) => each.project !== id)];
    const LATE = Symbol("late");
    let timer = null;
    const deadline = new Promise((resolve) => { timer = setTimeout(() => resolve(LATE), wait); });
    const listOf = async (folder) => {
      const pages = [];
      for (const doc of [...folder.docs].sort((a, b) => a.path.localeCompare(b.path))) {
        // A document in an assets/ folder (a page's attachments: attachmentsOf) is no page to mention: left out of the list
        // (5a-D). It is still referable: a link already written to one is drawn and followed as before.
        if (attachmentsOf(doc.path)) continue;
        // Nor one of a format its folder's settings hide (MF-1: shows), though a link to it is followed as before.
        if (folder.runtime.shows && !folder.runtime.shows(doc.fileId)) continue;
        const shown = await folder.runtime.describe(doc.fileId).catch(() => null);
        if (!shown) continue;
        const dir = parentOf(doc.path);
        const parent = folder.project === id ? dir || null : dir ? `${folder.name} / ${dir}` : folder.name;
        pages.push({ slug: doc.fileId, title: shown.title || untitledOf(doc.fileId) || doc.path, icon: shown.icon ?? null, parent, href: session.hrefFor(place, doc), ...(doc.nativeId ? { target: doc.nativeId } : {}), folder: folder.project });
      }
      return pages;
    };
    const answers = await Promise.all(ordered.map(({ project, name, read }) => Promise.race([read.then((folder) => (folder ? listOf(folder) : [])).catch(() => []), deadline]).then((pages) => ({ project, name, pages }))));
    clearTimeout(timer);
    const pages = answers.flatMap((answer) => (answer.pages === LATE ? [] : answer.pages));
    const slow = answers.filter((answer) => answer.pages === LATE).map(({ project, name }) => ({ folder: project, name }));
    // Compact block links must also be unique against empty, filtered and slow folders.
    const folderIds = ordered.map(({ project }) => project);
    const addresses = libraryOf().pageAddresses?.(folderIds);
    return [200, { ok: true, pages, folderIds, ...(addresses ? { pageConflicts: addresses.conflicts } : {}), ...(slow.length ? { slow } : {}), extensions: await columns }];
  }

  // The extensions' columns as the workbench's outline lists them ([{ id, title, entries }]: shared/extensions.mjs listExtensions, each
  // entry a tree of { id, title, url?, children? }; one whose file does not read left out), for this folder's pages (5a-T): a link to an
  // entry's address (#~<id>/<entry id>) is a place the workbench opens when the entry has an address and no place, said, when it has
  // none, as on a workspace's page, which reads them with the outline: the editing page's list (mentionsAnswer, links/pages.mjs
  // webLinkIn) and a presentation's click (GET /__gallery/folder/extensions, editor/page/present-links.mjs folderPresentation).
  const extensionsListed = () => listExtensions(root).then((listed) => listed.filter((extension) => !extension.error).map(({ id: extension, title, entries }) => ({ id: extension, title, entries })), () => []);

  // ---------- stage P2c: a document's icon and look, new documents, pictures ----------

  const failure = (status, reason, message = null) => [status, { ok: false, reason, ...(message ? saying(message) : {}) }];
  const known = (slug) => typeof slug === "string" && DOC_ID.test(slug) && Boolean(factsOf(slug));
  // A document as the workbench's list holds one (its answer to the workspace's icon and look: { ok, report }).
  const reportOf = async (docId, source = null) => {
    const docs = await metaOf([docId]);
    // A Gallery document's icon and title are its header's, its author's look under the reader's (its file read: `source`).
    const text = isGallery(docId) ? source ?? (await textOf(docId))?.text ?? null : null;
    const head = text ? headerFacts(text) : null;
    const icon = head ? head.icon : iconOf(docs, docId);
    return { slug: docId, title: head?.title || untitledOf(docId), ...(icon ? { icon } : {}), look: lookOfDoc(docs, docId, text), ...(isGallery(docId) ? { gallery: true } : {}) };
  };
  // A Gallery document's title and icon as its header says them (2b: the sidebar's row; 3e: a page block naming it, "@"), read
  // once for each size and time of its file; null for one too large or not there.
  const headers = new Map(); // doc id -> { key, title, icon }
  const headerOf = async (docId) => {
    const file = store.fileOf(docId);
    const stat = file ? await fs.stat(file).catch(() => null) : null;
    if (!stat || stat.size > FOLDER_READ_LIMIT) return null;
    const key = `${stat.size} ${stat.mtimeMs}`;
    const kept = headers.get(docId);
    if (kept?.key === key) return kept;
    if (placeholderStat(stat)) return null; // only in the cloud: never downloaded for its title (a list's row)
    const text = await fs.readFile(file, "utf8").catch(() => null);
    const found = { key, ...(text === null ? { title: "", icon: null } : headerFacts(text)) };
    headers.set(docId, found);
    return found;
  };
  const headerIconOf = async (docId) => (await headerOf(docId))?.icon ?? null;
  // A Gallery document's title and icon as its header says them: its words as a reader reads them (its markup's entities read,
  // "&amp;" an "&": the 3d review's low, gallery set said the title escaped, and so did the tab and the sidebar).
  // Its icon each way the icon's markup writes it (src/shared/emoji/icon-value.mjs iconMarkup: an emoji's words, an icon of the
  // 图标 tab's data-icon, a picture's <img src>, iconValueOf), or as a served page says it (data-ge-icon): 5a-O, the sidebar, the
  // recent and to-dos cards and a page block showed the default icon for the last two. (Read otherwise: FACTS_VERSION, ./folder-facts.mjs.)
  const headerFacts = (text) => {
    const view = gallery ? gallery.view(text).text : text;
    const inner = /<h1\b[^>]*class="[^"]*\bdoc-title\b[^"]*"[^>]*>([\s\S]*?)<\/h1>/i.exec(view)?.[1];
    const title = inner === undefined ? "" : wordsOf(inner);
    // The header's alone: the same markup leads a highlight block and a flowchart's node (its icon is not the page's: a document whose first highlight block had one
    // showed that in the sidebar, the lists and the browser's tab).
    const header = /<header\b[^>]*class="[^"]*\bdoc-header\b[^"]*"[^>]*>([\s\S]*?)<\/header>/i.exec(view)?.[1] ?? "";
    const element = /<div\b[^>]*class="[^"]*\bdoc-icon\b[^"]*"[^>]*>[\s\S]*?<\/div>/i.exec(header)?.[0] ?? null;
    const said = element ? /^<div\b[^>]*\sdata-ge-icon="([^"]*)"/i.exec(element)?.[1] ?? null : null;
    const icon = said && iconKind(said) ? said : element ? iconValueOf(element) : null;
    return { title, icon: icon && iconKind(icon) ? icon : null };
  };
  // A document's pages told what its look is now (the live script's "look <word>": the page puts it on its <html>).
  const tellLook = (docId, look) => {
    for (const listener of listeners) if (listener.slug === docId) listener.response.write(`data: look ${lookWord(look)}\n\n`);
  };
  // The default look of every document changed (api.appearanceChanged, its store open): each open document's pages told the look
  // it shows now, a plain text file's its text page's size; a failure of one of them (a file gone meanwhile) none of the others'.
  let lookOnOpen = null; // the telling put off until the runtime is open (api.appearanceChanged)
  const tellLooks = () => {
    for (const slug of folderSource?.openSlugs() ?? []) {
      if (known(slug) && folderSource.faceOf(slug)) void textSizeOf(slug).then((look) => tellTextLook(slug, look)).catch(() => {});
    }
    for (const slug of new Set([...listeners].map(({ slug }) => slug).filter((slug) => slug && known(slug)))) {
      if (isText(slug)) void textSizeOf(slug).then((look) => tellTextLook(slug, look)).catch(() => {});
      else void reportOf(slug).then((report) => tellLook(slug, report.look)).catch(() => {});
      // A JSON's tree's level (appearance.json's json: 应用到全部), its own over it while it is of that revision.
      if (isJson(slug)) void jsonLevelOfDoc(slug).then((levels) => tellJsonLevel(slug, levels)).catch(() => {});
    }
  };

  // An .html of the folder opened (its page asked for): whether it is a Gallery document said for sure (./html-detect.mjs detect:
  // its first 8 KB, then its declaration, version and structure), its record's format and the column following a change (a
  // plain page given the declaration, or a Gallery document that lost it: its history kept, its old format's review and
  // operations never replayed into the new one: its engine is another). Resolves to false where the file does not say now.
  async function detectOpened(docId) {
    const record = store?.recordOf(docId);
    if (!record || (record.format !== "web-html" && record.format !== "gallery-html")) return;
    const file = store.fileOf(docId);
    if (!file) return;
    const found = await detection.detect(docId, file, { limit: GALLERY_READ_LIMIT, plainLimit: FOLDER_READ_LIMIT });
    if (!found.sure || found.format === record.format) return found.sure;
    await files.update(docId, { format: found.format }).catch((error) => logger.warn?.(`[gallery] ${root}: ${record.path}'s format not kept: ${error.message}`));
    docs.set(record.path, found.format);
    docChanged(docId);
    onTree([docId], []); // (its own row and level alone)
    return true;
  }

  // The file of picture icon `value`: the state folder's; else that of a folder taken off the sidebar that holds this one or was in it,
  // whose documents came here with their ids (docs/folders.md "One folder inside another"; its name says its content: the same picture
  // whichever folder has it).
  function iconFile(value) {
    const fileIn = (place) => resolveResource(resourcesIn(place), value, PURPOSE.icon, diskFiles).path;
    const own = fileIn(state);
    if (!own || existsSync(own)) return own;
    return (foldersAround(id)?.removed ?? []).map((folder) => fileIn(folderStateDirectory(folder.id))).find((file) => file && existsSync(file)) ?? own;
  }

  // POST /__gallery/workspace/icon { slug, icon }: its icon in meta.json (none: null); an image one of the state folder's.
  // A Gallery document's in its own header (its file written: the reader's version of it, 6.7; `by` "agent" of gallery set's,
  // setInfo), in the file's queue.
  // ②: the level of the column document `docId`'s row is in (its icon told: the workbench reads that level alone again), null where unknown.
  const rowLevel = (docId) => {
    const record = store?.recordOf(docId);
    return record ? [parentOf(listedPath(record.path, record.format))] : null;
  };
  async function setIcon({ slug, icon = null }, by = "reader") {
    if (!known(slug)) return failure(404, "missing", "找不到这份文档");
    if (isGallery(slug)) {
      if (icon !== null && (!iconKind(icon) || iconImageFile(icon))) return failure(400, "icon", "这个图标不能用");
      const done = await mount.queue(slug, () => galleryEdits.reiconReport(slug, icon, { by }));
      if (!done.ok) return [done.reason === "missing" ? 404 : 409, { ok: false, reason: done.reason, ...(done.message ? saying(done.message) : {}) }];
      onTree([], rowLevel(slug));
      return [200, { ok: true, report: await reportOf(slug) }];
    }
    if (icon !== null && (!iconKind(icon) || (iconKind(icon) === "image" && !(/^assets\/icon-/.test(icon) && (await fs.stat(iconFile(icon) ?? "").catch(() => null)))))) return failure(400, "icon", "这个图标不能用");
    await meta.change(slug, { icon });
    noteFacts([slug]); // the cards name it by its icon
    onTree([], rowLevel(slug)); // its row's icon: the sidebar reads its level again
    // A plain page's page has no picker of its own (the page is its author's): told on its stream, it says its new icon to the workbench.
    if (isWeb(slug) || isData(slug)) for (const listener of listeners) if (listener.slug === slug) listener.response.write(`data: icon ${JSON.stringify(icon)}\n\n`);
    return [200, { ok: true, report: await reportOf(slug) }];
  }
  // POST /__gallery/folder/dir-icon { dir, icon }: a folder's icon (the user's 2026-12-06: 文件夹也支持设置图标) in meta.json's
  // dirs, by its path (null: none); an emoji or an icon of the 图标 tab (the sidebar's picker has no 上传: a picture is refused).
  // Never written into the folder. The column told (onTree): its row reads it.
  async function setDirIcon({ dir = null, icon = null }) {
    if (!goodDir(dir) || dir === "" || !shownDirs().has(dir)) return failure(404, "dir", "找不到这个文件夹");
    if (icon !== null && (typeof icon !== "string" || !iconKind(icon) || iconImageFile(icon))) return failure(400, "icon", "这个图标不能用");
    const kept = await folderMeta.changeDir(dir, icon);
    onTree([], [parentOf(dir)]); // ②: its row's level alone
    return [200, { ok: true, dir, ...(kept ? { icon: kept } : {}) }];
  }
  // POST /__gallery/workspace/look { slug, field, value }: a choice of its look (each made one kept, the default too, as a
  // workspace's doc.json keeps them), told its pages.
  async function setLook({ slug, field, value }) {
    if (!known(slug)) return failure(404, "missing", "找不到这份文档");
    // A value as LOOK keeps it (lookChoice: 字体大小 a pixel a step, its px "17", 15 as "small").
    const chosen = typeof field === "string" ? lookChoice(field, value) : null;
    if (chosen === null) return failure(400, "look", "字体与布局不对");
    const docs = await metaOf([slug]);
    // The reader's own (meta.json), never the file: a Gallery document's author's look is under it (6.5).
    await meta.change(slug, { look: { ...ownLookOf(docs[slug]?.look), [field]: chosen } });
    const report = await reportOf(slug);
    tellLook(slug, report.look);
    return [200, { ok: true, report }];
  }
  // The editor supplies neither a path nor replacement HTML. Recheck its exact version in
  // the document queue, keeping versions and the same conditional write as a source edit.
  async function repairChecks({ slug, base }) {
    if (!known(slug)) return failure(404, "missing");
    if (!isGallery(slug) || typeof base !== "string" || !/^[a-f0-9]{16}$/.test(base)) return failure(400, "format");
    const file = store.fileOf(slug);
    if (!file) return failure(404, "missing");
    const options = { slug: store.recordOf(slug).path, place: resourcePlace(slug, file), file };
    const done = await galleryEdits.rewriteFile(slug, text => repairMetadata(text, options), { kind: "source", base });
    if (!done.ok || !done.wrote) return failure(409, done.reason ?? "manual");
    return [200, { ok: true, wrote: true, ...(done.notes ? { notes: done.notes } : {}) }];
  }

  // POST /__gallery/workspace/look-save { slug }: 保存为文档版式 (6.5, 2a): a Gallery document's look as the reader shows it now
  // (the reader's own over its author's) written into its <head> as its author's (gallery:look: one place of the file, the
  // reader's version of it), the reader's own then taken away (the document shows its author's). In the file's queue.
  async function saveLook({ slug }) {
    if (!known(slug)) return failure(404, "missing", "找不到这份文档");
    if (!isGallery(slug)) return failure(400, "format", "只有 Gallery 文档能保存文档版式");
    const read = await textOf(slug);
    if (!read || read.problem) return failure(404, "missing", "找不到这份文档");
    const docs = await metaOf([slug]);
    // Every choice in it is explicit: the file's own (its head's gallery:look, a default too: parseLook keeps `size=default`) and the
    // reader's (meta.json's look keeps a default a reader chose: setLook, ownLookOf), the reader's over the file's. Each written,
    // a default too (5a-Z2, as gallery set's: 5a-Z), so that the look every document shows (appearance.json's) never shows
    // through where the reader chose the default, nor where the file said it; a choice neither made is none of it.
    const own = { ...(authorLook(read.text) ?? {}), ...ownLookOf(docs[slug]?.look) };
    const look = lookValue(own, { defaults: true });
    const done = await galleryEdits.rewriteFile(slug, (text) => {
      const splices = headSplices(text, { look, format: false });
      return splices.length ? { file: withSplices(text, splices), splices: splices.map(({ start, end, text: put }) => ({ start, end, after: put })) } : null;
    }, { kind: "look" });
    if (!done.ok) return [done.reason === "missing" ? 404 : 409, { ok: false, reason: done.reason }];
    await meta.change(slug, { look: null });
    const report = await reportOf(slug, done.after ?? read.text);
    tellLook(slug, report.look);
    return [200, { ok: true, wrote: done.wrote, look: parseLook(look), report, ...(done.notes ? { notes: done.notes } : {}) }];
  }

  // POST /__gallery/folder/set { slug, title?, icon?, description?, look? }: gallery set of a file (3d; 6.10 of
  // the unified-folders work), each by what its format can (src/formats/registry.mjs capabilitiesOf), what
  // it changes of the file in place (6.7), each part in the file's queue as the page's own change of it is:
  //   - a Gallery document: its title (its header's h1, the engine's renameReport: that block alone), its icon (its header's
  //     div.doc-icon, setIcon), its description and its author's look (<head>'s description and gallery:look: headSplices,
  //     one place each; the look the choices named over the author's own), kept among its versions as the reader's;
  //   - any other: its icon (meta.json, setIcon); a Markdown document's look the reader's own (meta.json, setLook); its title,
  //     description refused (a Markdown document's title is its first heading, the Agent's to write; a plain page's and a
  //     data file's are theirs).
  // Answers { ok, report, wrote: [the fields written] } or the first refusal (what came before it written). `agent`: the
  // command's (gallery set sends it): what it writes of the file is the Agent's, its versions and the record of edits say so
  // (5a-I: they said the reader's, 外部改了文件 of 用户's).
  async function setInfo({ slug, title, icon, description, look, agent = false }) {
    const by = agent === true ? "agent" : "reader";
    if (!known(slug)) return failure(404, "missing", "找不到这份文档");
    const gallery = isGallery(slug);
    const format = store.recordOf(slug)?.format;
    if (!gallery && (title !== undefined || description !== undefined)) return failure(400, "format", format === "markdown" ? "Markdown 的标题是它开头的 # 标题、没有描述：用文件工具改那一行" : format === "web-html" ? "普通网页的标题是它自己的 <title>，Gallery 不改它：用文件工具改那一处" : "这种文件没有可以设置的标题和描述");
    if (!gallery && look !== undefined && format !== "markdown") return failure(400, "format", "这种文件没有字体与布局");
    if (look !== undefined && (!look || typeof look !== "object" || Array.isArray(look) || Object.entries(look).some(([field, value]) => lookChoice(field, value) === null))) return failure(400, "look", "字体与布局不对");
    if (look !== undefined) look = knownLook(look); // each value as LOOK keeps it (字体大小's 15 as small, 17 as "17")
    if (title !== undefined && (typeof title !== "string" || !title.trim())) return failure(400, "title", "标题不能为空");
    if (description !== undefined && typeof description !== "string") return failure(400, "description", "描述要是文字");
    await seeUnseen(slug);
    const wrote = [];
    if (title !== undefined) {
      const done = await mount.queue(slug, () => galleryEdits.renameReport(slug, title, { by }));
      if (!done.ok) return [done.reason === "missing" ? 404 : 409, { ok: false, reason: done.reason, wrote, ...(done.message ? saying(done.message) : {}) }];
      wrote.push("title");
    }
    if (icon !== undefined) {
      const [status, answer] = await setIcon({ slug, icon }, by);
      if (!answer.ok) return [status, { ...answer, wrote }];
      wrote.push("icon");
    }
    let freed = 0; // blocks' own 宽表格 / 宽多维表格 taken away with the page's switch (5a-K: as an old workspace's gallery set; src/shared/own-wide.mjs)
    let notes = []; // a version not kept among its history (Medium 1 of Astra's review of 2026-12-12), said by the command
    if (gallery && (description !== undefined || look !== undefined)) {
      // The change as a pure function of the text: rewriteFile asks it of the file's text, and the review of its baseline too
      // (`review` defaults to the change itself), the baseline's afterwards, so the count of the file's own words taken away is
      // told by the call that writes (a baseline that has none of them said 0 here, over the file's, once the review had run).
      const change = (text) => {
        const own = ownWideSplices(text, Object.keys(look ?? {}));
        const splices = [...headSplices(text, {
          ...(description !== undefined ? { description: description.replace(/\s+/g, " ").trim() } : {}),
          // Each choice named written, a default too (size=default as font=sans; 5a-Z: those of "default" were taken out, so that the
          // look every document shows, appearance.json's, showed through, where the command had said the choice), as the usage says.
          ...(look !== undefined ? { look: lookValue({ ...(authorLook(text) ?? {}), ...look }, { defaults: true }) } : {}),
          format: false,
        }), ...own].sort((a, b) => a.start - b.start);
        return splices.length ? { file: withSplices(text, splices), splices: splices.map(({ start, end, text: put }) => ({ start, end, after: put })), freed: own.length } : null;
      };
      const done = await mount.queue(slug, () => galleryEdits.rewriteFile(slug, (text) => {
        const out = change(text);
        freed = out?.freed ?? 0;
        return out;
      }, { kind: "info", by, review: change }));
      if (!done.ok) return [done.reason === "missing" ? 404 : 409, { ok: false, reason: done.reason, wrote }];
      notes = done.notes ?? [];
      if (description !== undefined) wrote.push("description");
      if (look !== undefined) wrote.push("look");
    } else if (look !== undefined) {
      for (const [field, value] of Object.entries(look)) {
        const [status, answer] = await setLook({ slug, field, value });
        if (!answer.ok) return [status, { ...answer, wrote }];
      }
      wrote.push("look");
    }
    const report = await reportOf(slug);
    if (look !== undefined) tellLook(slug, report.look);
    onTree();
    return [200, { ok: true, report, wrote, ...(freed ? { freed } : {}), ...(notes.length ? { notes } : {}) }];
  }

  // A4: GET /__gallery/folder/entries?dir= (docs/folders.md "All files"): level `dir` as the disk has it (./folder-entries.mjs
  // listEntries: nothing registered, nothing read), a file the registry knows carrying its row as the column's (`doc`: docRow, and
  // why the column does not list it, factsOf's `unlisted`), one the column lists with no record that row (no id: lightRow), an old Gallery document's folder its document's row (a file of it, as
  // the column lists it), a folder the column lists said `listed` (its row's menu the column's), a folder's icon meta.json's.
  async function entriesAnswer(dir) {
    if (!allFiles) return failure(404, "dir", "找不到这个文件夹");
    // ③: a folder 全部文件 opens that the discovery has not read yet read before the background's (its documents the column's next).
    if (discovery?.stateOf(dir) === "pending") void discovery.want(dir);
    watchBefore(dir); // 0.5.2 (Linux): watched before it is read (a .gitignore'd folder the discovery never reads; a dot folder's is its own)
    const read = await allFiles.list(dir);
    watcher?.keepNow(); // (degraded: a level 全部文件 shows kept)
    if (!read.ok) return failure(read.status, read.reason, read.reason === "access" ? "这个文件夹读不了：系统不让读" : "找不到这个文件夹");
    const recordAt = (relative) => {
      const docId = store.idOf(path.join(root, ...relative.split("/")));
      const record = docId ? store.recordOf(docId) : null;
      return record && !record.gone ? record : null;
    };
    const known = [];
    const folderRows = [];
    for (const folder of read.folders) {
      const legacy = read.dim ? null : LEGACY_PAIRS.map(([html]) => recordAt(`${folder.path}/${html}`)).find((record) => record?.format === "gallery-legacy");
      if (legacy) known.push({ name: folder.name, path: folder.path, record: legacy });
      else folderRows.push(folder);
    }
    const fileRows = read.files.map((file) => {
      const record = file.link ? null : recordAt(file.path);
      if (record?.format === "gallery-legacy") return { ...file };
      if (record) known.push({ ...file, record });
      const light = record || file.link ? undefined : store.light?.formatOf(file.path);
      if (light) return { name: file.name, path: file.path, doc: lightRow({ path: file.path, format: light }) };
      return record ? null : { ...file, ...(formatOf(file.name) ? { format: formatOf(file.name).id } : {}) };
    }).filter(Boolean);
    const meta = await metaOf(known.map(({ record }) => record.id));
    for (const { name, path: at, record } of known) {
      const unlisted = unlistedOf(record.id, record);
      fileRows.push({ name, path: at, doc: { ...(await docRow(record, meta)), ...(unlisted ? { unlisted: unlisted.why, ...(unlisted.at ? { unlistedAt: unlisted.at } : {}) } : {}) } });
    }
    const icons = await folderMeta.dirIcons().catch(() => ({}));
    // C1 (its review): before the first full read is done, the folders the column lists meanwhile (the index's of the registry's
    // records, as a level of the column's), the levels read again once it is done (onEntries).
    const listed = shownDirs();
    // ①: `more`, the folder held more names than were read (READ_MOST): `cut` is then how many at least.
    return [200, {
      ok: true, dir, ...(read.dim ? { dim: read.dim } : {}), cut: read.cut, ...(read.more ? { more: true } : {}),
      folders: folderRows.map((folder) => { const icon = metaDirIcon(icons, folder.path); return { ...folder, ...(listed.has(folder.path) ? { listed: true } : {}), ...(icon ? { icon } : {}) }; }),
      // 新建's anchors (order.json's `after`, tree-place): a new document right below the one open there, or at the end; the rest by name.
      files: order.placed(dir, fileRows.sort(entryOrder), (row) => row.doc?.id),
    }];
  }
  // What a file opened by itself reaches by its path (relative): its own name, and what is under the assets/ beside it.
  const looseReaches = (relative) => relative === single?.name || relative.startsWith("assets/");
  // A4: what ./folder-entries.mjs entryFacts and entryFileAnswer ask of the folder: its root, its disk's rule, a registered file's row.
  const entryPlace = () => ({
    root, platform: store?.platform ?? process.platform,
    docOf: async (relative) => {
      const docId = store?.idOf(path.join(root, ...relative.split("/")));
      return docId ? factsOf(docId, await metaOf([docId])) : null;
    },
    writes: (relative, stat) => pictures().mayOf(relative, stat),
  });
  // POST /__gallery/folder/picture: a picture turned or cropped, written (./picture-write.mjs says what of it, and what it refuses); what it
  // wrote taken in as a watcher's news of it (settle), so that the pages open on it read the new version at once.
  let pictureWrites = null;
  const pictures = () => (pictureWrites ??= createPictureWrites({
    root, folder: folderId, data, single: Boolean(single), logger, platform: () => store?.platform ?? process.platform,
    settle: (relatives) => (settling = settling.then(() => settle(new Set(relatives))).catch((error) => logger.warn?.(`[gallery] ${root}: ${error.message}`))),
  }));

  // POST /__gallery/folder/locate { path }: the file at `path` (relative, posix) of the folder as a command names it (gallery open
  // <file.html>, 2b): known now (the folder's news of it taken in first, when it has no record yet: a file just written), its
  // format said for sure (an .html opened: detectOpened), answering { ok, doc } (factsOf's). A file the column does not list (A3,
  // docs/folders.md "Opened by path": passed over by its rules, a dot name, node_modules, .gitignore, the settings' exclusions; a
  // lockfile; a format registered only when opened; one of no format of Gallery's that sniffs as text) is registered all the same,
  // its record "explicit" (openedByPath), its facts saying why the column does not list it (`unlisted`). Refused: a link (to a file
  // outside the folder 404 "passed", the one refusal left of that word; to one inside 409 "link", its target said), a file in an
  // old Gallery workspace below the root or an old document's folder (409 "workspace", "legacy": migrated first), one of no format
  // that is not text (415 "unknown"), a picture, a PDF, a sound or a video (415 "preview", its `kind`: never sniffed as text). A path in another case than the
  // disk's (gallery open draft/fresh.md of Draft/Fresh.md, on a disk that tells no case apart) is taken as the disk spells it
  // (5a-D), so that a file just written is known by its own name, never refused as passed over.
  async function locateFile({ path: asked = null }) {
    if (typeof asked !== "string" || !asked || !goodDir(asked)) return failure(400, "path", "要文件夹里的一个文件的路径");
    // Only a path the disk finds as written (a disk that tells case apart has another file, or none, by another case).
    const there = await fs.lstat(path.join(root, ...asked.split("/"))).then(() => true, () => false);
    const relative = (there && ((await spelledOnDisk(asked)) ?? (await ownSpelling(asked)))) || asked;
    const target = path.join(root, ...relative.split("/"));
    if (!(await fs.stat(target).then((stat) => stat.isFile(), () => false))) return failure(404, "missing", "没有这个文件");
    // A3: reached through plain folders of the folder alone, the file itself no link (a listed one's path too: a junction made in
    // the folder to one outside, whose files no scan lists, is never a way out).
    if (!(await plainFile(target))) return linkRefusal(target);
    // Asked for by its own names (ownSpelling below: another spelling the disk takes is the file's own by now); a stream of its own
    // (note.md:secret) or anything whose real path does not read so is no file of the folder.
    if (!(await namedPlainly(root, target, { platform: store.platform }))) return failure(404, "missing", "没有这个文件");
    // C1: one no record knows while the folder's first full read is on its way: taken in by itself (earlyTake), not after the read.
    // (One the takes leave out while the folder is still read, whatever cut its first read short, too: take's `defer`.)
    if (!store.idOf(target) && (!scanned || reading())) await earlyTake(relative, target);
    // ③: its folder read before the background's (the column shows it next: the file's level).
    if (!scanned && discovery?.stateOf(parentOf(relative)) === "pending") void discovery.want(parentOf(relative));
    if (!store.idOf(target)) await useFiles([relative]);
    if (!store.idOf(target)) {
      const batch = new Set([relative]);
      await (settling = settling.then(() => settle(batch)).catch(() => {}));
      if (!store.idOf(target)) await useFiles([relative]); // (listed by it, with no record)
    }
    // (Listed, and whose file it is not said yet: never registered as opened by its path alone, asked for again a little later.)
    if (!store.idOf(target) && leftOut.some(([each]) => each === relative)) return reading() ? failure(409, "reading", "文件夹还在读取，稍后再试") : failure(409, "unsaid", unsaidSaid(nameOf(relative)));
    if (!store.idOf(target) && store.light?.has(relative)) return failure(409, "unsaid", unsaidSaid(nameOf(relative))); // (one with no record yet the same)
    if (!store.idOf(target)) {
      const refused = await openedByPath(relative, target);
      if (refused) return refused;
    }
    const docId = store.idOf(target);
    if (!docId) return failure(404, "passed", "这个文件不在这个文件夹里");
    await detectOpened(docId);
    return [200, { ok: true, doc: factsOf(docId, await metaOf([docId])) }];
  }
  // 0.5.4 (docs/folders.md "Files used"): those of files `relatives` that the folder lists with no record of their own (./folder-light.mjs)
  // given one, now that they are used, in one write; their levels told (a row stays where it is, its key the document's from then on).
  // One of them may be the file of a document that left its place a moment ago, of which nobody has said so yet: it is told by the
  // registry's rules (reconcile), as earlyTake's is, never made a document beside that one. `defer`: one that may be the file of a document
  // kept for a folder not read yet gets none.
  async function useFiles(relatives, { defer = false } = {}) {
    const wanted = () => [...new Set(relatives)].filter((relative) => store.light?.has(relative));
    // Come since the registry last took the folder in: whose it is, the reconcile on its way says (by its words too, once every file is read).
    for (let turn = 0; turn < 3 && takes.size && wanted().some((relative) => store.light.owes(relative)); turn++) await Promise.allSettled([...takes]);
    const evidence = new Map();
    const paths = wanted();
    for (let at = 0; at < paths.length; at += 64) await Promise.all(paths.slice(at, at + 64).map(async (relative) => evidence.set(relative, await evidenceAt(path.join(root, ...relative.split("/"))))));
    const listing = new Map(wanted().filter((relative) => evidence.get(relative)).map((relative) => [relative, store.light.formatOf(relative)]));
    if (!listing.size || closed) return;
    const indexBefore = ensureIndex().version;
    const heard = new Set();
    for (const relative of [...listing.keys()]) {
      const those = files.leftBy(folderId, evidence.get(relative));
      if (those === UNSAID) listing.delete(relative); // (maybe that document's file, not said now: asked for again a little later)
      else for (const each of those) heard.add(each);
    }
    if (!listing.size) return;
    for (const relative of listing.keys()) store.light.use(relative);
    let moved = [];
    try {
      ({ moved } = await store.reconcile(listing, { touched: new Set(listing.keys()), partial: [""], heard, statOf: async (relative) => evidence.get(relative) ?? null, readOf: defer ? contentOf : null, explicit: new Set(), defer }));
    } finally {
      for (const relative of listing.keys()) store.light[files.holds(folderId, relative) ? "known" : "unused"](relative);
    }
    if (closed) return;
    for (const { docId, from, fromFolder } of moved) {
      if (fromFolder === undefined && !existsSync(path.join(root, ...from.split("/")))) docs.delete(from);
      followed(docId);
    }
    await treeFeed.settled(); // (as take's: the levels they are in are told by it)
    if (!closed) onTree(moved.map(({ docId }) => docId), dirsSince(indexBefore, new Set()));
  }
  // The id of the file at `relative` (in any case the disk takes), used now: null for none the folder lists.
  async function usedAt(relative, options) {
    if (!store.light?.size) return null;
    const at = store.light.has(relative) ? relative : await spelledOnDisk(relative);
    if (at === null) return null;
    await useFiles([at], options);
    return store.idOf(path.join(root, ...at.split("/")));
  }
  // The id of `doc` (one of store.list's), used now: a file with no record (`light`) gets its own.
  const usedId = async (doc) => (doc.light ? await usedAt(doc.path) : doc.id);
  // Another spelling of a name the disk takes, which no listing spells (spelledOnDisk finds none): on Windows an 8.3 short name
  // (MEETIN~1.MD for meeting-notes.md, GIT~1/HEAD for .git/HEAD) or NTFS's stream of the file or of a folder on its way
  // (note.md::$DATA, .git::$INDEX_ALLOCATION/HEAD). The file by the names it has (its real path, relative to the folder's), so that one
  // file is one record (a second, by its alias, kept its own history and notes) and .git's files are .git's (read only by their
  // names: folder-scan.mjs inVersionStore, which GIT~1 passed). Only through plain folders, the file itself no link (plainFile: its
  // real path never a link's target); null where it is none of the folder's, or reads as none (asked stays as written, refused below).
  async function ownSpelling(asked) {
    const target = path.join(root, ...asked.split("/"));
    if (!(await plainFile(target))) return null;
    try {
      const [real, realRoot] = await Promise.all([fs.realpath(target), fs.realpath(root)]);
      const relative = path.relative(realRoot, real);
      if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null;
      return relative.split(path.sep).join("/");
    } catch {
      return null;
    }
  }
  // C1 (docs/folders.md "Scanning"): file `relative` (at `target`), which no record knows, located while the folder's first full read is
  // on its way (gallery open <path>, a link, 全部文件): taken in by itself now, as the read takes it, never waiting for the rest of the folder.
  // Only a file the read lists (its format's registered by the scan, no folder of its path passed over, nor a workspace's or an old
  // document's, each one's .gitignore read first as the read reads them); any other (one opened by its path, A3) waits for the read.
  // Nothing else of the folder given up meanwhile (`partial` the whole of it), but a record of its inode whose own path holds it no
  // more (`heard`: renamed or moved while Gallery was not running) leaves that path, so that the file keeps its id; one told by its
  // content alone (a copy, then the first deleted) is a new record (the read after says the first one missing).
  async function earlyTake(relative, target) {
    if (single || closed) return;
    const row = formatOf(relative);
    if (!row || row.register !== "scan" || skippedFile(relative)) return;
    const parts = relative.split("/");
    for (let at = 0; at < parts.length; at++) {
      const dir = parts.slice(0, at).join("/");
      if (at > 0 && rules.check(dir, true)) return;
      const names = await fs.readdir(path.join(root, ...parts.slice(0, at))).catch(() => null);
      if (!names) return;
      if (at > 0 && (names.some((name) => name.toLowerCase() === "gallery.json") || (await legacySourceIn(path.join(root, ...parts.slice(0, at)), names)))) return;
      await rules.load(dir, names);
    }
    if (rules.check(relative, false)) return;
    const evidence = await evidenceAt(target); // (null too where the disk does not say now: the whole read tells it)
    if (!evidence) return;
    const heard = files.leftBy(folderId, evidence);
    if (heard === UNSAID) return; // whether it is that one's file: the whole read's to tell
    await inTurn(async () => {
      if (closed || store.idOf(target)) return;
      store.light?.use(relative);
      const done = await store.reconcile(new Map([[relative, row.id]]), { touched: new Set([relative]), partial: [""], heard: new Set(heard), readOf: contentOf, explicit: new Set() });
      for (const { docId } of done.moved) followed(docId);
      if (!scanned) early = true;
      onTree(done.moved.map(({ docId }) => docId));
    });
  }
  // A3: whether `target` is a file reached from the root through plain folders alone, itself no link (explicitThere's rule).
  const plainFile = async (target) => Boolean((await fs.lstat(target).catch(() => null))?.isFile()) && (await reachedPlainly(root, target, { platform: store.platform }).catch(() => false));
  // A3: the refusal of a path reached through a link (a symbolic link, a junction): to a file outside the folder 404 "passed"
  // (the one refusal of that word left: a path outside the folder), to one inside 409 "link", its target's path said.
  const linkRefusal = async (target) => {
    const [real, realRoot] = await Promise.all([fs.realpath(target).catch(() => null), fs.realpath(root).catch(() => root)]);
    const within = real && path.relative(realRoot, real);
    if (!within || within.startsWith("..") || path.isAbsolute(within)) return failure(404, "passed", "这个文件是指向文件夹外面的链接（符号链接或目录联接）：Gallery 只打开文件夹里的文件");
    return failure(409, "link", said("这个文件是一个链接（符号链接或目录联接），打开它指向的文件：{0}", within.split(path.sep).join("/")));
  };
  // A3: file `relative` (at `target`), which no batch lists, registered as opened by its path (explicitNow, its record "explicit"),
  // taken in as a batch takes a file (settle: a record of it before, missing since a rename, found again by its inode). Its format
  // its name's, else (Q8) "text" where its first 8 KB sniff as text (./folder-explicit.mjs sniffText), shown read only. Resolves
  // to null (registered), or the refusal (locateFile's).
  async function openedByPath(relative, target) {
    if (single) return failure(404, "passed", "这个文件不在这个文件夹里");
    if (!(await plainFile(target))) return linkRefusal(target);
    if ((await inWorkspace(relative)) === true) return failure(409, "workspace", "这个文件在旧版 Gallery 的工作区里（那个文件夹里有 gallery.json）：先用 gallery migrate 迁移它");
    const parts = relative.split("/");
    for (let at = parts.length - 1; at >= 1; at--) {
      const dir = parts.slice(0, at).join("/");
      if (LEGACY_PAIRS.some(([html]) => files.at(folderId, `${dir}/${html}`)?.format === "gallery-legacy")) return failure(409, "legacy", "这个文件是旧版 Gallery 文档的一部分：先用 gallery migrate 把那份文档迁移成单个 .html");
    }
    const row = formatOf(relative);
    // A picture, a PDF, a sound, a video (src/shared/format-rows.mjs PREVIEWS, docs/folders.md "Previews"): only looked at, never a
    // document, and never sniffed as text (an ASCII PDF reads as UTF-8): 415 "preview" with its kind, which the workbench and the
    // command open as a file's view.
    const preview = row ? null : previewOf(relative);
    if (preview) return [415, { ok: false, reason: "preview", kind: preview.id, ...saying("这是图片、PDF 或音视频文件：Gallery 只查看它，不把它当文档打开") }];
    // An old Excel file (.xls, .xlt, .xlsb: format-rows.mjs officeOf) is never read as text, whatever its bytes look like.
    const format = row ? row.id : !officeOf(relative) && (await sniffText(target)) ? "text" : null;
    if (!format) return failure(415, "unknown", "Gallery 不认识这种文件，它也不是文本，不能在这里打开");
    explicitNow.set(relative, format);
    const batch = new Set([relative]);
    await (settling = settling.then(() => settle(batch)).catch((error) => logger.warn?.(`[gallery] ${root}: ${error.message}`)));
    return null;
  }

  // POST /__gallery/folder/keep { slug } (G10's mid 1; docs/folders.md "History"): a file an Agent's command names (gallery new,
  // open, read, check, notes, set, revert of a file: src/cli/markdown-edits.mjs keepFile) taken as its page's first serving takes
  // it, so that what the Agent changes next is taken back though no page of it was ever opened (only an Agent's commands, and in a
  // cloud sandbox no page at all: the blind test of 2026-12-12 found gallery revert a dead end then). What the file holds now is
  // kept among its versions where the last one kept is another (none twice in a row: keepVersionIn), and from now on as it changes:
  // a Gallery or Markdown document by its engine's take (noteTaken: the version, and its review's seen, which lasts on disk, so
  // that every later write of it is announced, kept and under review, Agent 的修改, also after a restart; and the record of edits'
  // knownEdit, as editorPage); a plain page, a data file, a plain text file opened in this runtime as their pages open them
  // (webOpened, dataOpened, the text surface's named), their text kept at once. What its page keeps none of keeps none here
  // either: a file too large or not UTF-8 (2 MB at most for a plain text file's versions, src/shared/text-tiers.mjs), a Gallery
  // document too large to edit, a hard link, an old Gallery document. Answers { ok, kept } (`kept`: whether its versions are kept).
  // A Gallery or Markdown document's file held now (half written, settle.mjs: an Agent's command in the middle of its writing) is
  // never waited for (the review of G10's mid 1: each command naming it waited 10 s, and a runtime made for one request, which
  // took none of it before, kept the half file as a version and reviewed it): nothing taken, `kept` whether it was taken before
  // (then the announcement takes it once it is whole; else the next command or page does). `starter` (gallery new's, of the file
  // it just made): its first take is its starter's, whose first fill is no change to review (changes.mjs `starter`), a Markdown
  // file's `# title` line alone as a Gallery document's starter is (isNewDocument); only ever of a file no take saw before.
  async function keepFile({ slug, starter = false } = {}) {
    if (!known(slug)) return failure(404, "missing", "找不到这份文档");
    await detectOpened(slug); // an .html's format as its file says, before which history takes it
    const no = [200, { ok: true, kept: false }];
    if (isWeb(slug)) {
      webOpened.add(slug);
      const text = await webText(slug);
      if (text === null) return no;
      webHashes.set(slug, hashOf(text));
      await webHistoryOf().keep(slug, text, { kind: "write" });
      return [200, { ok: true, kept: true }];
    }
    if (isData(slug)) {
      dataOpened.add(slug);
      const text = await webText(slug);
      if (text === null) return no;
      const kept = dataKept.get(slug) ?? { at: 0, timer: null };
      dataKept.set(slug, kept);
      kept.at = Date.now();
      await dataHistoryOf().keep(slug, text, { kind: "write" });
      return [200, { ok: true, kept: true }];
    }
    if (isText(slug)) return [200, { ok: true, kept: await textDocs().named(slug) }];
    const record = factsOf(slug);
    const read = edited(slug) ? await textOf(slug) : null;
    // One scope of scans (../editor/source/blocks.mjs withScans) for the check that it edits (a Markdown file's view: its units
    // matched to the version before's, which scans both), the take and its review's look (the version before's view and the
    // Agent's compared): each view scanned once (md-agent-save), let go when this answers.
    const scope = scanScope();
    if (!record || !read || !withScans(() => editable(record, read), scope)) return no;
    const engine = engineOf(slug);
    const report = await engine.readTaken(slug, { wait: 0, scope });
    if (!report) return no;
    if (report.held) return [200, { ok: true, kept: await engine.known(slug).catch(() => false) }];
    if (await engine.noteTaken(slug, report.source, { starter: starter === true, scope }).catch(() => false)) changesTold(slug);
    scanLeft(slug); // (its look's scan kept: forgotten in time when no page of it listens, as above)
    await knownEdit(slug, report).catch(() => {});
    return [200, { ok: true, kept: true }];
  }

  // POST /__gallery/workspace/looks { slug }: the look it shows the default of every document (its own choices stay).
  async function setLooks({ slug }) {
    if (!known(slug)) return failure(404, "missing", "找不到这份文档");
    const look = lookOfDoc(await metaOf([slug]), slug, isGallery(slug) ? (await textOf(slug))?.text ?? null : null);
    try {
      await writeGlobalLook(look);
    } catch (error) {
      return failure(409, "look", error.message);
    }
    return [200, { ok: true, look }];
  }

  // Plain text and source/raw pages share a reading preference. A document's rendered look is independent.
  const hasTextView = (slug) => known(slug) && (isText(slug) || sourceDocs().faceOf(slug));
  async function textSizeOf(docId) {
    const own = (await metaOf([docId]))[docId];
    const { size, basis, revision } = textLook();
    // Before textSize, only plain text files used look.size as their reading preference.
    const old = isText(docId) && typeof own?.look?.size === "string" && Object.hasOwn(SIZE_WORDS, own.look.size) ? own.look.size : null;
    const step = own?.textRevision === revision ? textStepOf(own?.textSize) ?? textStepOf(old) : null;
    return { size: step ?? size, own: step !== null, ...(basis && { basis }) };
  }
  const textLookLine = ({ size, basis }) => `text-look ${size}${basis ? " " + basis : ""}`;
  const tellTextLook = (docId, look) => {
    const line = textLookLine(look);
    if (!isText(docId)) return folderSource?.tellLook(docId, line);
    for (const { slug, response } of listeners) if (slug === docId && !response.destroyed) response.write(`data: ${line}\n\n`);
  };
  // The page may have been served before a change, or missed one while disconnected.
  const greetTextView = (slug, response) => {
    void textSizeOf(slug).then((look) => {
      if (!response.destroyed && (look.own || look.basis || look.size)) response.write(`data: ${textLookLine(look)}\n\n`);
    }).catch(() => {});
  };
  // POST /__gallery/folder/text-look: only this file, in Gallery's own metadata.
  async function setTextLook({ slug, size }) {
    if (!hasTextView(slug)) return failure(404, "missing", "找不到这个文件");
    const step = textStepOf(size);
    if (step === null) return failure(400, "look", "字体大小不对");
    await meta.change(slug, { textSize: step, textRevision: textLook().revision, legacyText: isText(slug) });
    const look = await textSizeOf(slug);
    tellTextLook(slug, look);
    return [200, { ok: true, look }];
  }
  // POST /__gallery/folder/text-looks: synchronize the actual size, even between fonts with different defaults.
  // The appearance watcher tells every open folder (projects.mjs). Older pages omit the displayed size and basis.
  async function setTextLooks({ slug, font, size, basis: shownBasis }) {
    if (!hasTextView(slug)) return failure(404, "missing", "找不到这个文件");
    const look = await textSizeOf(slug);
    const { name, format } = factsOf(slug);
    const basis = look.basis ?? (font === "mono" || font === "sans" ? font : defaultTextFont(textKindOf(name, format)));
    if ((size !== undefined && size !== look.size) || (shownBasis !== undefined && shownBasis !== basis)) return failure(409, "changed");
    try {
      await writeGlobalTextLook({ size: look.size, basis });
    } catch (error) {
      return failure(409, "look", error.message);
    }
    return [200, { ok: true, look: { size: look.size, basis } }];
  }

  // A JSON's tree's 展开层级 (0.5.2; docs/folders.md "Plain text", "A JSON's tree"; ../shared/json-level.mjs): the file's own level
  // (meta.json's jsonLevel) while it was chosen under the default's revision now, else the default of every JSON (appearance.json's
  // json, 1 when none was chosen): { level, own }. A reading state alone: the file, its time and its versions never touched.
  async function jsonLevelOfDoc(docId) {
    const own = (await metaOf([docId]))[docId];
    const { level, revision } = jsonLook();
    const mine = own?.jsonRevision === revision ? jsonLevelOf(own?.jsonLevel) : null;
    return { level: mine ?? level, own: mine !== null };
  }
  const tellJsonLevel = (docId, { level }) => {
    for (const { slug, response } of listeners) if (slug === docId && !response.destroyed) response.write(`data: json-level ${level}\n\n`);
  };
  // A page served before a change (another tab's level, 应用到全部), or that missed one while its stream was away.
  const greetJsonView = (slug, response) => {
    void jsonLevelOfDoc(slug).then(({ level }) => {
      if (!response.destroyed) response.write(`data: json-level ${level}\n\n`);
    }).catch(() => {});
  };
  // POST /__gallery/folder/json-level { slug, level }: this file's level alone, in Gallery's own metadata; its pages told.
  async function setJsonLevel({ slug, level }) {
    if (!known(slug) || !isJson(slug)) return failure(404, "missing", "找不到这个文件");
    const chosen = jsonLevelOf(level);
    if (chosen === null) return failure(400, "level", "展开层级不对");
    await meta.change(slug, { jsonLevel: chosen, jsonRevision: jsonLook().revision ?? null });
    const levels = await jsonLevelOfDoc(slug);
    tellJsonLevel(slug, levels);
    return [200, { ok: true, level: levels.level }];
  }
  // POST /__gallery/folder/json-levels { slug, level }: 应用到全部, the level every JSON's tree opens to (appearance.json's json, a
  // fresh revision: each file's own of before passed over). The appearance watcher tells every open folder's JSON pages (./projects.mjs).
  async function setJsonLevels({ slug, level }) {
    if (!known(slug) || !isJson(slug)) return failure(404, "missing", "找不到这个文件");
    if (jsonLevelOf(level) === null) return failure(400, "level", "展开层级不对");
    try {
      const json = await writeGlobalJsonLook({ level });
      return [200, { ok: true, level: json.level }];
    } catch (error) {
      return failure(409, "look", error.message);
    }
  }

  // A name's key as the file system compares names (no case on Windows and macOS).
  const nameKey = (name) => (process.platform === "win32" || process.platform === "darwin" ? name.toLowerCase() : name).normalize("NFC");
  const namesIn = async (dir) => new Set((await fs.readdir(path.join(root, ...dir.split("/").filter(Boolean))).catch(() => [])).map(nameKey));

  // POST /__gallery/folder/new { dir, format?, name?, title? }: 新建 (2.5 of the plan; the ＋'s menu, MF-17): a new file in folder `dir`
  // ("" its root, else one it lists), of `format` (one of src/shared/new-kinds.mjs: "gallery-html", "markdown", "csv", "jsonl",
  // "text"; none: "gallery-html", what the menu puts first and a command makes: a folder no longer remembers the kind made last),
  // its name the one 新建 gives (未命名.html, 未命名.md, 未命名.csv…, Untitled in English by the files' language; " 2", " 3"… when
  // taken: a Gallery document's and a Markdown note's a draft its first title renames once), what it holds at first the kind's (a
  // CSV's header and three lines of empty cells, a JSONL's three records of four keys holding "", a text file empty), known at once (a new file id, `created` now, its name 新建's: its
  // record's `placeholder`, only where there is a title to rename it by), the column told. A kind the folder hides (文件夹设置…'s
  // 显示的格式) is made all the same (A3, Q7: the column does not list it; its facts say `unlisted: "hidden"`, the workbench opens
  // it at once and says where it shows; before A3, 400 `hidden` and nothing made). A command's (gallery new
  // <file.html>, 2b): `name` its file's name (its extension the format's; taken: 409, never written over), `title` its big title;
  // a named file is no draft (no rename by its title). Made by the lifecycle (3p, ./document-lifecycle.mjs create: the name, the
  // fence, its record); its bookkeeping here. `place` (tree-place, the user's 2026-12-17 item 37; the workbench's 新建 and ＋): where
  // its row goes among that folder's documents, kept as its own anchor in the folder's order (order.json's `after`: nothing else of
  // the folder fixed, ./folder-order.mjs): `{ after: <a document's id> }` right below that one (the one open: the sidebar's 新建),
  // `{}` (or one not in that folder) at its end (the ＋ of a folder's row or a column's title). None (a command's, gallery new): by
  // name, as before. `under` (a page's id: docs/folders.md "Subpages", S2a of the plan of 2026-12-17): made in that page's subpages'
  // folder instead of `dir` (the folder made first where it is not there: the answer's `madeDir`), its row at that folder's end
  // (4.9 of the plan: 新的子页面写在最后) unless `place.after` names one in it. `under` with a `title` and no `name` (S4 of the plan: a
  // Gallery document's page block given words that name no document, a Markdown page's "/" 子页面): the file named by the title
  // (stemOfTitle, " 2" when taken, a folder of that stem beside it taken too; no draft), and the answer's `ref` what that page writes
  // to it (subpageRef). Answers { ok, doc, madeDir?, ref? }.
  async function newDocument({ dir = "", under = null, format = undefined, name: asked = null, title = "", place = undefined }) {
    if (under !== null && !known(under)) return failure(404, "missing", "找不到这份文档");
    // A file opened by itself is in no column, and has no subpages (docs/folders.md "Subpages": only the column pairs).
    if (under !== null && single) return failure(409, "off", "单独打开的文件没有子页面");
    if (under === null && (!goodDir(dir) || (dir !== "" && !shownDirs().has(dir) && !(asked && existsSync(path.join(root, ...dir.split("/"))))))) return failure(404, "dir", "找不到这个文件夹");
    if (format === undefined || format === null) format = "gallery-html";
    // A subpage made in a page (S4: a title, no name) named by its title, never a draft (it is not opened: its first title would
    // rename nothing); a title of nothing a file name can hold (？？？) 新建's 未命名, " 2" and on as ever.
    const named = under !== null && asked === null && typeof title === "string" && title.trim() ? stemOfTitle(title) || fileWords(UNTITLED_FILE) : "";
    const made = await lifecycle.create(side(), { dir, under, format, name: asked, title, ...(named ? { stem: named } : {}) });
    if (!made.ok) return answerOf(made);
    const docId = made.fileId;
    const relative = made.relativePath;
    if (under !== null) {
      dir = parentOf(relative);
      place = place && typeof place === "object" && !Array.isArray(place) ? place : {};
    }
    docs.set(relative, format);
    // Gallery made it: a Gallery document for sure (./html-detect.mjs), as it is now.
    if (format === "gallery-html") detection.remember(docId, "gallery-html", await fs.stat(path.join(root, ...relative.split("/"))).catch(() => null));
    await store.save();
    docChanged(docId);
    await seeUnseen(docId);
    if (place && typeof place === "object" && !Array.isArray(place)) await placeNew(dir, docId, typeof place.after === "string" && DOC_ID.test(place.after) ? place.after : null);
    onTree();
    const ref = named ? await subpageRef(under, docId, relative).catch(() => null) : null;
    return [200, { ok: true, doc: factsOf(docId, await metaOf([docId])), ...(made.madeDir ? { madeDir: made.madeDir } : {}), ...(ref ? { ref } : {}) }];
  }

  // What page `under` writes to its new subpage `docId` (at `relative`): a Gallery document's page block (links/views.mjs pageChip)
  // its path from the page's folder (`href`, as "@"'s list gives one: the library's referenceHref) and the subpage's Native ID
  // (`target`, a Gallery document's); a Markdown page's link as its folder writes one (./subpage-link.mjs: a vault's wikilink,
  // `wiki` its inside, as app.json says, and `atom` the markup the page puts in; else `href`, a Markdown link's address). null for a
  // page of neither.
  async function subpageRef(under, docId, relative) {
    const page = store.fileOf(under);
    const pagePath = store.recordOf(under)?.path ?? null;
    const file = store.fileOf(docId);
    if (!page || pagePath === null || !file) return null;
    if (isGallery(under)) {
      const target = isGallery(docId) ? await nativeOfDoc(docId, file) : null;
      return { href: referenceHref(path.dirname(page), file), ...(target ? { target } : {}) };
    }
    if (store.recordOf(under)?.format !== "markdown") return null;
    const app = dialect?.obsidian || dialect?.wikilinks ? (await readObsidianApp(root).catch(() => ({ app: null }))).app : null;
    const inner = innerOfVault();
    const link = subpageLink({
      pagePath, subPath: relative, vault: Boolean(app), wikilinks: Boolean(dialect?.wikilinks) && app?.useMarkdownLinks !== true, format: app?.newLinkFormat, inner,
      resolves: (inside) => wikiTarget(store.list({ light: true }), pagePath, inside, { inner }).doc?.id === docId,
    });
    return link.wiki === undefined ? link : { ...link, atom: wikiAtom(link.wiki) };
  }

  // A new document's row put among its folder's documents (newDocument's `place`): its anchor in the folder's order (order.json's
  // `after`), right below `after`'s (one not in that folder: "", its end); no list written, so the folder's other rows keep their
  // order (by name where none was dragged: a rename, a file added later by an Agent or another program still sorts in by name).
  // The anchors of documents no longer there taken away. Whatever fails here (its level not read, order.json not written): said in
  // the log, the document made all the same (the request answers it, the column told). A drag's list written meanwhile (setOrder)
  // is the column's order of before the new one: the new one by name after its rows (the user's next drag puts it).
  async function placeNew(dir, docId, after) {
    try {
      const present = new Set(ensureIndex().docsIn(dir, { all: true }).map((doc) => doc.id)); // ②: that level's alone, the index's
      await order.anchor(dir, docId, after !== null && after !== docId && present.has(after) ? after : "", present);
    } catch (error) { logger.warn?.(`[gallery] ${root}: where the new file goes not kept (order.json): ${error.message}`); }
  }

  // POST /__gallery/folder/import { dir, uploads | path (given?), name?, title?, from?, language? } (5a-E; docs/folders.md "Importing"): the
  // files uploaded (their ids: the workbench's 导入) or a file of the disk (an absolute path: gallery import's) made Gallery
  // documents in folder `dir` of it (../transfer/folder-import.mjs: converted, written in the hold of its tree through the store's
  // fence, told it as came). `name`: the first one's file name (taken: 409). Answers { ok, docs (the top ones' facts), made (every
  // one made, in the order of the pages: its id, relative path, title, depth and what gallery import says of it: folder-import.mjs
  // pageFacts), pages, skipped, missing, inert }. `under` (a page's id: docs/folders.md "Subpages"): into that page's subpages' folder
  // instead of `dir`, made first where it is not there (`madeDir`; taken away again, empty, when nothing was imported into it), the
  // top ones' rows at that folder's end in the order they came (placeNew's anchor, as newDocument's `under`; S6 of the plan).
  // `given` (with `path` alone, import-pictures: the desktop app's 导入 of a Markdown or HTML file by its path): the ids of the pictures
  // uploaded with it, found by their names where its folder gives none (folder-import.mjs convertForImport); `away` in the answer: the
  // pictures not brought in because they are out of the folder (folder-import.mjs awayPictures).
  async function importInto({ dir = "", under = null, uploads = null, path: file = null, given = null, name = null, title = null, from = null, language = null }) {
    if (under !== null) {
      if (single) return failure(404, "dir", "找不到这个文件夹");
      if (!known(under)) return failure(404, "missing", "找不到这份文档");
      if ((uploads === null) === (file === null)) return failure(400, "body", "要导入的文件没有给");
      const folder = await lifecycle.subfolder(side(), under);
      if (!folder.ok) return answerOf(folder);
      let answer;
      try {
        answer = await importInto({ dir: folder.dir, uploads, path: file, given, name, title, from, language });
      } finally {
        if (folder.made && !(answer?.[0] === 200 && answer[1].docs?.length)) await lifecycle.unmade(side(), folder);
      }
      // Its rows at that folder's end, in the order they came (4.9 of the plan: 新的子页面写在最后), as newDocument puts a new one.
      if (answer[0] === 200) {
        for (const doc of answer[1].docs ?? []) await placeNew(folder.dir, doc.id, null);
        if (answer[1].docs?.length) onTree();
      }
      return folder.made && answer[0] === 200 ? [200, { ...answer[1], madeDir: folder.dir }] : answer;
    }
    // A folder no document is in yet (gallery import --to an empty folder) as the scan would list one: each part a plain folder (no
    // link, no junction), no hidden name.
    const plainDir = async () => {
      let at = root;
      for (const part of dir.split("/")) {
        if (part.startsWith(".")) return false;
        at = path.join(at, part);
        const stat = await fs.lstat(at).catch(() => null);
        if (!stat?.isDirectory() || stat.isSymbolicLink()) return false;
      }
      return true;
    };
    // Each part a name a folder may have (no ":" of a Windows stream, no name the system keeps, nothing ending in a dot or a
    // space: document-lifecycle.mjs nameRefusal), none of a folder the column passes over (node_modules and the rest the scan
    // skips by name, what the folder's settings exclude or its .gitignore names: folder-scan.mjs rulesOf), the folder or one
    // above it (the security review of 5a-E: a file imported into one of them was written where the column lists nothing).
    const parts = typeof dir === "string" && dir !== "" ? dir.split("/") : [];
    const passedOver = parts.some((part, at) => nameRefusal(part) || rules.check(parts.slice(0, at + 1).join("/"), true));
    if (single || !goodDir(dir) || passedOver || (dir !== "" && !shownDirs().has(dir) && !(await plainDir()))) return failure(404, "dir", "找不到这个文件夹");
    if ((uploads === null) === (file === null)) return failure(400, "body", "要导入的文件没有给");
    if (given !== null && (file === null || !Array.isArray(given) || given.length > 1000 || !given.every((id) => typeof id === "string"))) return failure(400, "body", "要导入的文件没有给");
    if (file !== null) {
      const refused = await importableFile(file);
      if (refused) return failure(400, "path", refused);
    }
    if (name !== null && (typeof name !== "string" || nameRefusal(name) || !/\.html?$/i.test(name))) return failure(400, "name", "Gallery 文档的文件名要以 .html 结尾");
    const done = await importIntoFolder(side(), { dir, uploads, file, given, name, title, from, language });
    if (!done.ok) return failure(done.status, done.reason, done.message ?? null);
    const meta = await metaOf(done.top);
    return [200, { ok: true, docs: done.top.map((docId) => factsOf(docId, meta)).filter(Boolean), made: done.made, pages: done.pages, skipped: done.skipped, missing: done.missing, away: done.away ?? [], inert: done.inert }];
  }

  // POST /__gallery/folder/titled { slug, title }: a new document's first title (2.5 of the plan: its title left, or its
  // page left, the page asks): while its file still has the name 新建 gave it (its record's `placeholder`, never renamed by
  // anyone since), it is renamed once by the title (stemOfTitle: what a file name cannot hold taken out; " 2" when the
  // name is taken), the store's record moved (its id stays), never again after. The rename said to the store beforehand
  // (store.expectMove: the watcher's news of the old file gone and the new one come is this rename, never another
  // program's to follow, whichever comes first), then made, then the record moved and the runtime told (docMoved). Since S2a of
  // the subpages' plan (docs/folders.md "Subpages") the lifecycle's retitle: a name whose stem a folder beside it has is taken too
  // (" 2"), a draft with subpages already takes its folder along (the answer's `folder` { from, to }); its hold is the tree, the
  // draft and what is in that folder (out of QUEUED: a hold of its own, wider than the queue's of one file). Answers { ok, renamed, doc, folder? }.
  async function retitleFile({ slug, title }) {
    if (!known(slug) || typeof title !== "string") return failure(404, "missing", "找不到这份文档");
    const stem = stemOfTitle(title);
    const done = stem && store.placeholder(slug) ? await lifecycle.retitle(side(), { fileId: slug, stem }) : { ok: true, renamed: false };
    return [200, { ok: true, renamed: Boolean(done.renamed), doc: factsOf(slug, await metaOf([slug])), ...(done.folder ? { folder: done.folder } : {}) }];
  }

  // The emoji library's media store (the asset folder's: `emojiLibrary`): its custom emojis alone (list, images, one added: 5a-J). An emoji added from
  // a page of the folder copies the picture its upload kept (the icon picker's 上传 with 添加为自定义表情: upload, then
  // POST emoji-library { slug, name, url }) from where that upload put it: a Gallery document's beside it (its resource place),
  // a Markdown page's icon in the state folder's assets/ (upload above); read through the ResourceResolver as the old layout's
  // route reads its document's, a reference out of the place never read (the store downloads it instead: an http(s) address alone).
  const libraryPlaces = {
    placeOf: (docId) => {
      if (!known(docId)) return null;
      if (isGallery(docId) && store.fileOf(docId)) return resourcePlace(docId, store.fileOf(docId));
      return store.recordOf(docId)?.format === "markdown" ? resourcesIn(state) : null;
    },
  };
  const library = emojiLibrary ? createMediaStore({ emojiLibrary, places: libraryPlaces }) : null;
  // A picture's bytes as a page's upload sends them: { data } (base64), { url } (downloaded), { library } (a custom emoji
  // of the home's library). Throws a refusal (said in the UI's language).
  async function uploadedBytes({ data, url, library: emoji, name }, limit) {
    if (typeof data === "string") return { bytes: Buffer.from(data, "base64"), given: name };
    if (typeof url === "string") {
      const response = await fetchWeb(url, { unreachable: "下载不了这张图片" });
      if (!response.ok) throw refusal("下载不了这张图片", { reason: "download" });
      const bytes = await readWhole(response, limit);
      if (!bytes) throw refusal(said("图片太大（最多 {0} MB）", limit / 1024 / 1024), { reason: "size" });
      return { bytes, given: url };
    }
    if (typeof emoji === "string" && library) {
      const [, answer] = await library.listEmojis();
      const entry = answer.list.find((each) => each.id === emoji);
      const file = entry && /\/emoji-library\/([^/]+)$/.exec(entry.url)?.[1];
      const read = file ? await library.readEmoji(file) : null;
      if (!read) throw refusal("这个自定义表情已不在表情库里", { reason: "library" });
      return { bytes: read.body, given: file };
    }
    throw refusal("没有要上传的图片", { reason: "body" });
  }
  // POST /__gallery/edit/upload { slug, kind, name?, data | url | library }: a picture of a document's page (2.6 of the
  // plan). An image block's (kind "image"): kept as image-<12 hex of its SHA-256>.<extension> (the same picture once) in
  // the document's attachments folder (./folder-attachments.mjs: the folder's settings, an Obsidian vault's, else assets/
  // beside it), written through the store's fence; answers { ok, path: the address as the .md writes it, wiki?: true (an
  // embed of Obsidian's: ![[name]]), alt?: its name (what the view shows of an embed) }; a picture of a table's cell's (`cell`
  // true, 052-md-table-cells: page/table/pictures.mjs) its path from the .md always, as GitHub and Obsidian both read one in a
  // cell's `![alt](src)` (never an embed, nor a path from a vault's root). An icon's (kind "icon", or a
  // custom emoji): kept in the state folder's assets/ (icon-<hash>.<extension>), never in the user's folder; answers
  // { ok, path: "assets/icon-…" }. A file or an embed (052-md-links): cardUpload, below.
  // A Gallery document's (2a, 6.4): every kind (an image, a file, an embed, an icon, a custom emoji's too) kept beside it in assets/, named by its
  // content (src/core/resources.mjs uploadRef, through the ResourceResolver: a junction out of the folder no place to write),
  // as a workspace's document keeps them (src/editor/media-store.mjs); answers { ok, path: "assets/<file>", name?, size? }.
  let galleryMedia = null;
  const galleryMediaOf = () => (galleryMedia ??= createMediaStore({ emojiLibrary, places: { placeOf: (docId) => (isGallery(docId) && store.fileOf(docId) ? resourcePlace(docId, store.fileOf(docId)) : null) } }));
  async function upload(body, request = null) {
    const { slug } = body ?? {};
    if (!known(slug)) return failure(404, "missing", "找不到这份文档");
    // A3: a file in .git (one opened by its path) takes no picture: nothing of it is written, nothing put beside it (the review of A3).
    if (readOnlyOf(slug) === "vcs") return failure(409, "readonly", "这个文件在版本库自己的文件夹里（例如 .git），Gallery 只能看、不改它");
    if (isGallery(slug)) return galleryMediaOf().upload(body);
    if (isWeb(slug) && body.kind === "image") return webUpload(body, request);
    const kind = body.library ? "icon" : body.kind ?? "icon";
    const picture = kind === "image";
    if ((kind === "file" || kind === "embed") && markdownDoc(slug)) return cardUpload(slug, body, kind);
    if (!picture && kind !== "icon") return failure(415, "type", "Markdown 文档里只能放图片");
    // A plain text file's page puts no picture in the folder (MF-1): its icon alone (Gallery's data folder, never the user's).
    if (picture && refuseText(slug)) return refuseText(slug);
    const limit = UPLOAD_LIMITS[kind];
    try {
      const { bytes, given } = await uploadedBytes(body, limit);
      const name = keptName(kind, createHash("sha256").update(bytes).digest("hex"), bytes, given);
      if (bytes.length > limit) throw refusal(said("图片太大（最多 {0} MB）", limit / 1024 / 1024), { reason: "size" });
      if (kind === "icon") {
        const target = path.join(state, "assets", name);
        if (!(await fs.stat(target).catch(() => null))) {
          await fs.mkdir(path.dirname(target), { recursive: true });
          await store.write(target, bytes);
        }
        return [200, { ok: true, path: `assets/${name}` }];
      }
      const record = store.recordOf(slug);
      const place = attachmentPlace({ docPath: record.path, settings: folderSettingsIn(state), app: (await readObsidianApp(root)).app });
      if (!place) return failure(409, "outside", "设置里的附件位置在这个文件夹外面");
      const target = path.join(root, ...place.dir.split("/").filter(Boolean), name);
      // Its folder by its real path in the folder's root (the ResourceResolver's, src/core/resources.mjs, as the document's
      // reference of it: a junction out of the folder, or to a secret's folder, is no place to write; the store's fence
      // looks at the path as written alone).
      const file = store.fileOf(slug);
      const written = resourcePlace(slug, file);
      const asRef = () => resolveResource(written, referenceOf(path.relative(written.baseDir, target).split(path.sep).join("/")), PURPOSE.picture, diskFiles);
      if (!asRef().allowed) return failure(409, "outside", "设置里的附件位置在这个文件夹外面");
      if (!(await fs.stat(target).catch(() => null))) {
        await fs.mkdir(path.dirname(target), { recursive: true });
        if (!asRef().allowed) return failure(409, "outside", "设置里的附件位置在这个文件夹外面");
        await store.write(target, bytes);
      }
      named.delete(name.toLowerCase());
      const { src, wiki } = body.cell === true ? { src: linkFrom(record.path, place.dir ? `${place.dir}/${name}` : name), wiki: false } : place.link(name);
      return [200, { ok: true, path: src, ...(wiki ? { wiki: true, alt: name } : {}) }];
    } catch (error) {
      return [422, { ok: false, reason: error.reason ?? "write", ...saying(error) }];
    }
  }
  // A Markdown page's file block's file or an embed's HTML or PDF file (052-md-links, kind "file" or "embed"): kept as an image is
  // (keptName: <kind>-<12 hex of its SHA-256>.<extension>, an embed's an HTML or PDF file, its limit the kind's) in the document's
  // attachments folder, its reference a path from the .md (a Markdown link's, never an embed of Obsidian's); answers { ok, path,
  // name: the name it came with, size }, as a Gallery document's.
  async function cardUpload(slug, body, kind) {
    const limit = UPLOAD_LIMITS[kind];
    const big = () => refusal(said("文件太大（最多 {0} MB）", limit / 1024 / 1024), { reason: "size" });
    try {
      let bytes;
      let given;
      if (typeof body.data === "string") [bytes, given] = [Buffer.from(body.data, "base64"), body.name];
      else if (typeof body.url === "string") {
        const response = await fetchWeb(body.url, { unreachable: "下载不了这个文件" });
        if (!response.ok) throw refusal("下载不了这个文件", { reason: "download" });
        bytes = await readWhole(response, limit);
        if (!bytes) throw big();
        given = body.url;
      } else return failure(400, "body", "没有要上传的文件");
      const name = keptName(kind, createHash("sha256").update(bytes).digest("hex"), bytes, given);
      if (bytes.length > limit) throw big();
      const record = store.recordOf(slug);
      const place = attachmentPlace({ docPath: record.path, settings: folderSettingsIn(state), app: (await readObsidianApp(root)).app });
      if (!place) return failure(409, "outside", "设置里的附件位置在这个文件夹外面");
      const target = path.join(root, ...place.dir.split("/").filter(Boolean), name);
      const src = linkFrom(record.path, place.dir ? `${place.dir}/${name}` : name);
      const written = resourcePlace(slug, store.fileOf(slug));
      const asRef = () => resolveResource(written, src, kind === "embed" ? PURPOSE.embed : PURPOSE.file, diskFiles);
      if (!asRef().allowed) return failure(409, "outside", "设置里的附件位置在这个文件夹外面");
      if (!(await fs.stat(target).catch(() => null))) {
        await fs.mkdir(path.dirname(target), { recursive: true });
        if (!asRef().allowed) return failure(409, "outside", "设置里的附件位置在这个文件夹外面");
        await store.write(target, bytes);
      }
      named.delete(name.toLowerCase());
      return [200, { ok: true, path: src, name: givenName(given), size: bytes.length }];
    } catch (error) {
      return [422, { ok: false, reason: error.reason ?? "write", ...saying(error) }];
    }
  }
  // POST /__gallery/edit/unfurl { slug, url, parts } and /__gallery/edit/frameable { slug, url } (5a-J): a Gallery document's
  // bookmark, a link's 标题 and 图标 views, an embed's check of a web page, answered by the handlers a workspace's page is
  // (src/editor/media-store.mjs unfurl, frameable: the page fetched by fetchWeb, http and https alone, its time and size held;
  // a bookmark's icon and cover kept beside the document in assets/ through the ResourceResolver, as an upload is), after the
  // checks of the edit service's (own: the Host, the Origin, the token, a JSON body). The unfurl in the document's queue, as
  // an upload (a move of it meanwhile never leaves its pictures in the folder it left). A document of another format has
  // none of them, nor one this folder has not: 404.
  // A Markdown page's too since 052-md-links (its bookmarks, its links' views, its embeds' check): its page read for its title and
  // description alone (`parts` "title"), no picture kept (a Markdown file's card keeps no icon or cover: its profile's cardParts).
  const pageOfGallery = (slug) => known(slug) && isGallery(slug);
  const pageOfMarkdown = (slug) => known(slug) && markdownDoc(slug);
  let markdownMedia = null;
  const markdownMediaOf = () => (markdownMedia ??= createMediaStore({ emojiLibrary, places: { placeOf: (docId) => (markdownDoc(docId) && store.fileOf(docId) ? resourcePlace(docId, store.fileOf(docId)) : null) } }));
  const unfurlPage = (body) => (pageOfGallery(body?.slug) ? galleryMediaOf().unfurl(body) : pageOfMarkdown(body?.slug) ? markdownMediaOf().unfurl({ ...body, parts: "title" }) : failure(404, "missing", "找不到这份文档"));
  const frameablePage = (body) => (pageOfGallery(body?.slug) ? galleryMediaOf().frameable(body) : pageOfMarkdown(body?.slug) ? markdownMediaOf().frameable(body) : failure(404, "missing", "找不到这份文档"));

  // ---------- stage P4b: files and folders, Gallery's trash, the settings (docs/folders.md "Files and folders") ----------

  const joinPath = (dir, name) => (dir ? `${dir}/${name}` : name);
  const underKey = (relative, dir) => relativeKey(relative) === relativeKey(dir) || relativeKey(relative).startsWith(`${relativeKey(dir)}/`);
  const relativeKey = (relative) => nameKey(relative);
  // The dialect a link is read and written by (the folder's, and whether an Obsidian vault writes its links from its root).
  // A folder of a vault added alone: `inner`, its path in the vault (folder-relink.mjs: a path from the root the vault's).
  const linkingDialect = () => ({ ...dialect, absolute: obsidianApp(root)?.newLinkFormat === "absolute", ...(innerOfVault() ? { inner: innerOfVault() } : {}) });
  // What a rename or a move answers when other documents' links lead to what it moves and the reader has not said what to do
  // with them yet (2.8 of the plan: 有 N 篇文档引用了它，要一并更新链接吗？): nothing done.
  // A page's subpages' folder holding files of others' (docs/folders.md "Subpages", 4.7 of the plan): asked before it goes along.
  const askMixed = (asked) => [200, { ok: true, ask: "mixed", folder: asked.folder, others: asked.others, names: asked.names, ...(asked.cut ? { cut: true } : {}) }];
  const folderChoice = (value) => (value === "with" || value === "without" ? value : null);
  const askLinks = (asked) => [200, { ok: true, ask: true, ...wholeSaid(asked), count: asked.count, names: asked.names, ...(asked.pages ? { pages: asked.pages } : {}), ...(asked.props ? { props: asked.props, propsOnly: asked.propsOnly } : {}), ...(asked.broken ? { broken: true, inbound: asked.inbound, outbound: asked.outbound } : {}) }];
  // gallery move's `wait`: a command waits a few seconds rather than have its Agent look for the links nobody has read yet.
  const readSoon = async () => {
    for (const until = Date.now() + COMMAND_WAIT; !closed && unreadSaid() === "reading" && Date.now() < until; ) await new Promise((resolve) => setTimeout(resolve, 100));
  };
  // A refusal of the lifecycle ({ ok: false, status, reason, message, … }) as a route answers it.
  const answerOf = ({ ok: _, status = 409, reason, message, ...extra }) => [status, { ok: false, reason, ...(message ? saying(message) : {}), ...extra }];
  // 5a-S: the part of path `relative` (posix) the column passes over (rulesOf), the folders on its way first, then it (`directory`:
  // whether a folder); or null. The lifecycle's passedAt, for what this runtime puts back by itself (撤销 of a move).
  const passedPart = (relative, directory) => {
    const parts = relative.split("/");
    for (let at = 1; at <= parts.length; at++) if (rules.check(parts.slice(0, at).join("/"), at < parts.length || directory)) return parts.slice(0, at).join("/");
    return null;
  };

  // ---------- 3p: the lifecycle (./document-lifecycle.mjs; docs/folders.md "The lifecycle") ----------
  // The folder as the lifecycle works on it (its FolderSide), this runtime's bookkeeping its hooks: what it lists, its order,
  // its folders' icons, its search, the workbench told (onTree), its pages told; `more`: the hooks of one call (a move's place).
  const side = (more = {}) => ({
    id, folderId, root, store, mount,
    textOf: (docId, options) => textOf(docId, options),
    // Which of `docs` ([{ id, format }]) are to be read by who looks for those whose text may name one of `names` (./mention-index.mjs): a
    // byte each, null for all of them. Each asked about where its file is now, as textOf finds it, whatever path the caller has of it;
    // one whose file is on its way elsewhere, or that came to another place while this was asked, is read.
    mentions: async (names, docs) => {
      if (docs.length < mentioned.fewest) return null;
      await new Promise((resolve) => setImmediate(resolve)); // (what waits on the server first: the lifecycle just went through them)
      const placed = () => {
        const paths = new Map(store.list({ light: true }).map((doc) => [doc.id, doc.path]));
        return docs.map(({ id: docId }) => (isAway(docId) ? undefined : paths.get(docId)));
      };
      const version = () => (goneLater.size || deciding.size || store.structure() === null ? null : `${store.structure()} ${store.light?.version ?? 0}`);
      const then = version();
      const paths = placed();
      const wanted = await mentioned.wanted(names, docs.map(({ format }, at) => ({ path: paths[at], format })));
      const same = then !== null && then === version(); // (no record, no file with none changed: each is where it was)
      const now = wanted && !same ? placed() : paths;
      wanted?.forEach((said, at) => { if (now[at] === undefined || now[at] !== paths[at]) wanted[at] = 1; });
      return wanted;
    },
    unread: () => unreadSaid(),
    readFirst: (dirs, levels) => readFirst(dirs, levels),
    waiting: (paths) => stillWaiting(paths),
    rewrite: (docId, change, options) => engineOf(docId).rewriteFile(docId, change, options),
    linking: () => linkingDialect(),
    // A picture an embed of Obsidian's names (![[图.png]]) as the vault finds it: its real path, or null (a conversion's wikiTargets).
    wikiPicture: async (docId, name) => (await pictureOf(docId, name, true))?.path ?? null,
    registeredRoots: () => libraryOf().roots(),
    detect: (docId) => detectOpened(docId),
    namesIn, nameKey,
    // 5a-S: whether the column passes over a path (rulesOf): where the lifecycle makes, renames or moves nothing. A file's name
    // the column passes over by its name alone (a lockfile, the root's gallery.json: folder-scan.mjs skippedFile, MF-1's review)
    // too: renamed, moved or put back there, its record would go and its id, history and favorites with it.
    passedOver: (relative, directory) => Boolean(rules.check(relative, directory)) || (!directory && skippedFile(relative)),
    isGallery: (docId) => isGallery(docId),
    isLegacy: (docId) => isLegacy(docId),
    // MF-18a: whether the column lists files of a format (文件夹设置's 显示的格式): a conversion makes none it would not list.
    shows: (format) => listedFormat(format),
    // MF-18b: the dialect a CSV is held to ({ delimiter, quote, header, encoding, detected }): its open table's, while that is of the file as it
    // is now (`stat`), else the one the reader chose (meta.json's `csv`, `detected` false); null: worked out from its first bytes, as its table opens.
    tableDialect: async (docId, stat) => {
      const entry = dataDocs?.entry(docId);
      await entry?.ready?.catch(() => {});
      if (entry?.dialect && entry.size === stat.size && entry.mtime === stat.mtimeMs) return entry.dialect;
      const kept = (await meta.read([docId]).catch(() => ({})))[docId]?.csv;
      return kept?.detected === false ? kept : null;
    },
    // What Gallery keeps of a CSV's columns (table.json: their kinds, widths, its formula columns: ./folder-table.mjs), or null.
    columnsOf: (docId) => tables.read(docId),
    // Subpages (docs/folders.md "Subpages"): whether this column pairs pages with folders (文件夹设置's 同名文件夹作为子页面; never a
    // file opened by itself), the disk's platform, a folder's facts (withSubpages's), the attachments' place of a level, and a
    // document's format as the column shows it (an .html by its hint too): the lifecycle's pageFolder asks what the tree pairs by.
    subpages: () => !single && settings.subpages !== false,
    platform: store?.platform ?? process.platform,
    folderFacts: (relative) => subfolderFacts(relative),
    attachmentsAt: (dir) => {
      const place = attachmentPlace({ docPath: dir ? `${dir}/-.md` : "-.md", settings, app: obsidianApp(root) });
      return place ? [place.dir] : [];
    },
    pageFormat: (docId) => {
      const record = store.recordOf(docId);
      const format = record ? shownFormat(docId, record.format) : null;
      return isPageFormat(format) ? format : null;
    },
    hooks: {
      // A document the lifecycle wrote (a link written again): its search entry read again, its pages told.
      wrote: (docId) => {
        docChanged(docId);
        if ([...listeners].some((listener) => listener.slug === docId)) announce(docId);
      },
      // The folders' icons under `relative` (meta.json's dirs), by their paths from it: an entry of Gallery's trash keeps them.
      dirIcons: async (relative) => Object.fromEntries(Object.entries(await folderMeta.dirIcons()).filter(([each]) => underKey(each, relative)).map(([each, icon]) => [each.length === relative.length ? "" : each.slice(relative.length + 1), icon])),
      // Documents moved in this folder (a rename, a move): their order and the icons of a folder that moved, then docsMoved. A page
      // renamed with its subpages' folder (`kind: "page"`, `dir` { from, to }: docs/folders.md "Subpages") is one call: the folder's
      // order key and icons as a folder's rename moves them.
      moved: async (list, info) => {
        const folderMoved = info.kind === "dir" && info.to !== undefined ? { from: info.from, to: info.to } : info.kind === "page" && info.dir ? info.dir : null;
        if (folderMoved) {
          await order.moved({ dir: { from: folderMoved.from, to: folderMoved.to } }).catch((error) => logger.warn?.(`[gallery] ${root}: order.json not written: ${error.message}`));
          await folderMeta.moveDirs(folderMoved.from, folderMoved.to).catch((error) => logger.warn?.(`[gallery] ${root}: meta.json not written: ${error.message}`));
        }
        if (list.length) await docsMoved(list);
        else {
          if (folderMoved) rowsKept([folderMoved]);
          await store.save().catch(() => {});
          onTree();
        }
      },
      // Documents gone to another registered folder (a drag across folders): out of what this folder lists.
      left: async (list, info) => {
        for (const { from } of list) docs.delete(from);
        if (info.kind === "dir") {
          dropNow(info.from);
          await folderMeta.takeDirs(info.from).catch(() => {});
        }
        await store.save().catch(() => {});
        for (const { docId } of list) {
          docChanged(docId);
          await tell(docId);
        }
        onTree();
      },
      // Documents come from another registered folder: listed here, their views made again, the workbench told which.
      came: async (list) => {
        for (const { docId, to, format } of list) {
          docs.set(to, files.get(docId)?.format ?? format ?? "markdown");
          // An .html: what it is said for sure now (its links are written next by the engine of its format: 6.3, detectOpened).
          if (/\.html?$/i.test(to)) await detectOpened(docId);
          followed(docId);
        }
        await store.save().catch(() => {});
        onTree(list.map(({ docId }) => docId));
      },
      // An entry deleted (into the system's bin, or Gallery's trash): out of what the folder lists, its pages told it is gone.
      // Taken away in part (`partial`: across volumes, some of a folder left where it was, S3-1a): its documents that went alone,
      // the folder, its order and its icons left as they are.
      gone: async (entry) => {
        if (entry.partial) for (const doc of entry.docs) dropNow(doc.path ? `${entry.relative}/${doc.path}` : entry.relative);
        else {
          dropNow(entry.relative);
          store.dropDirs(entry.relative);
          if (entry.kind === "folder-dir") await folderMeta.takeDirs(entry.relative).catch((error) => logger.warn?.(`[gallery] ${root}: meta.json not written: ${error.message}`));
        }
        await take();
        for (const doc of entry.docs) {
          docChanged(doc.id);
          await tell(doc.id);
        }
        onTree();
      },
      // A document converted (MF-18a, 转换为 ›): the original gone (into the bin), the new file listed in its place: the reader's
      // order naming it where the original was, its pages told the original is gone. What the reader gave the original beside it
      // (meta.json: its icon, its look) the new file's too (the tree-menus review of 2026-12-16: a rename that converts lost them, as
      // 转换为 › did), copied, the original's kept for its 撤销; an icon not into a Gallery document, whose icon is its header's (the
      // lifecycle counts it among the losses).
      converted: async ({ from, made }) => {
        const own = (await metaOf([from.id]).catch(() => ({})))[from.id] ?? {};
        const carried = { ...(own.look ? { look: own.look } : {}), ...(iconKind(own.icon) && made.format !== "gallery-html" ? { icon: own.icon } : {}) };
        if (Object.keys(carried).length) await folderMeta.change(made.id, carried).catch((error) => logger.warn?.(`[gallery] ${made.relative}: its icon and look not carried over: ${error.message}`));
        dropNow(from.relative);
        dataDocs?.forget(from.id); // a CSV's or a JSONL's index of the file that is gone (MF-18b)
        docs.set(made.relative, made.format);
        if (made.format === "gallery-html") detection.remember(made.id, "gallery-html", await fs.stat(path.join(root, ...made.relative.split("/"))).catch(() => null));
        await placeAs(parentOf(made.relative), from.id, made.id);
        await take();
        docChanged(from.id);
        docChanged(made.id);
        await tell(from.id);
        await seeUnseen(made.id);
        onTree();
      },
      // CSV files made of a workbook's sheets, the workbook staying: listed right below it, in the order of its sheets.
      made: async ({ from, made }) => {
        let after = from.id;
        for (const { id: docId, relative, format } of made) {
          docs.set(relative, format);
          await placeNew(parentOf(relative), docId, after);
          docChanged(docId);
          await seeUnseen(docId);
          after = docId;
        }
        await take();
        onTree();
      },
      // Those taken away again (its 撤销).
      unmade: async ({ made }) => {
        for (const { id: docId, relative } of made) {
          dropNow(relative);
          dataDocs?.forget(docId);
        }
        await take();
        for (const { id: docId } of made) {
          docChanged(docId);
          await tell(docId);
        }
        onTree();
      },
      // A conversion undone: the original listed again where the converted file was, that one gone.
      unconverted: async ({ from, made, left }) => {
        if (!left) dropNow(made.relative);
        dataDocs?.forget(made.id);
        dataDocs?.forget(from.id);
        docs.set(from.relative, from.format);
        await placeAs(parentOf(from.relative), made.id, from.id);
        await take();
        docChanged(made.id);
        docChanged(from.id);
        await tell(made.id);
        onTree();
      },
      // An entry put back (撤销, 回收区's 恢复): listed again, its folders' icons back (Gallery's trash keeps them).
      back: async (answer) => {
        // Each as Gallery knows it now (an .html's detection, its record's), the format the delete kept last: that one may be a plain
        // page's, the name's guess of an .html never opened that the delete itself found a Gallery document (its references read),
        // and the record written back as one (sub-tree's check: a pair's 撤销 listed its page as a plain page beside its folder).
        for (const doc of answer.docs) docs.set(doc.path, (/\.html?$/i.test(doc.path) ? detection.formatOf(doc.id) : null) ?? files.get(doc.id)?.format ?? doc.format ?? "markdown");
        // A page put back with its subpages' folder (kind "folder-page", `dir` the folder): the folder's icons as a folder's.
        if ((answer.kind === "folder-dir" || answer.kind === "folder-page") && answer.entry?.icons) await folderMeta.putDirs(answer.kind === "folder-page" ? answer.dir : answer.relative, answer.entry.icons).catch((error) => logger.warn?.(`[gallery] ${root}: meta.json not written: ${error.message}`));
        await take();
        for (const doc of answer.docs) {
          if (answer.renamed) followed(doc.id);
          else docChanged(doc.id);
        }
        onTree(answer.renamed ? answer.docs.map((doc) => doc.id) : []);
      },
      ...more,
    },
  });

  // POST /__gallery/folder/rename { slug | dir, name, links? }: a document's file, or a folder, renamed in the folder it is
  // in (a name in another case too). Other documents whose links lead to it (relative links, wikilinks, embeds, a link
  // into the renamed folder) are asked about first (`links` absent: { ask, count, names }, nothing done); "update" writes
  // those links again (./folder-relink.mjs, each file's change the reader's), "keep" leaves them. The lifecycle's rename (3p:
  // said to the store beforehand, made, the records moved, the ids staying, the links written), its bookkeeping the hooks.
  // Answers { ok, renamed, doc | dir, updated, relinked (the paths of those updated), missed, propsLeft } (propsLeft: the files whose front matter keeps links as written,
  // ob-relink: an anchor, a type tag, a rewrite YAML would read otherwise; the question's `props`, `propsOnly` count them first).
  // A page with its subpages' folder (docs/folders.md "Subpages"): the folder renamed with it (the answer's `folder` { from, to }:
  // the sidebar's open folders follow it), asked first where it holds files of others' ({ ok, ask: "mixed", folder, others, names,
  // cut? }; `folder` "with" | "without" the answer). `wait` (gallery move's): readSoon first.
  async function renameEntry({ slug = null, dir = null, name, links = null, folder = null, wait = false }) {
    if (wait === true) await readSoon();
    if (slug !== null) {
      if (!known(slug)) return failure(404, "missing", "找不到这份文档");
    } else if (!goodDir(dir) || dir === "" || !shownDirs().has(dir)) return failure(404, "dir", "找不到这个文件夹");
    const done = await lifecycle.rename(side(), { fileId: slug, dir, name, links, folder: folderChoice(folder) });
    if (!done.ok) return answerOf(done);
    if (done.ask === "mixed") return askMixed(done);
    if (done.ask) return askLinks(done);
    if (slug !== null) return [200, { ok: true, renamed: done.renamed, doc: factsOf(slug, await metaOf([slug])), ...wholeSaid(done), ...(done.renamed ? { updated: done.updated, relinked: done.relinked, missed: done.missed, propsLeft: done.propsLeft ?? [] } : {}), ...(done.folder ? { folder: done.folder } : {}) }];
    return [200, { ok: true, renamed: done.renamed, dir: done.to, ...wholeSaid(done), ...(done.renamed ? { updated: done.updated, relinked: done.relinked, missed: done.missed, propsLeft: done.propsLeft ?? [] } : {}) }];
  }

  // POST /__gallery/folder/duplicate { slug }: 创建副本 of a Gallery document or a Markdown file (5a: the lifecycle's duplicate, beside
  // it in its folder, 副本 in its name, a Gallery document's Native ID new, its assets/ shared). Answers { ok, doc }: the copy.
  async function duplicateEntry({ slug = null }) {
    if (!known(slug)) return failure(404, "missing", "找不到这份文档");
    const made = await lifecycle.duplicate(side(), { fileId: slug });
    if (!made.ok) return answerOf(made);
    docs.set(made.relativePath, made.format);
    if (made.format === "gallery-html") detection.remember(made.fileId, "gallery-html", await fs.stat(path.join(root, ...made.relativePath.split("/"))).catch(() => null));
    await store.save();
    docChanged(made.fileId);
    await seeUnseen(made.fileId);
    onTree();
    return [200, { ok: true, doc: factsOf(made.fileId, await metaOf([made.fileId])) }];
  }

  // A document of folder `dir` that takes the place of another in the reader's order (order.json: MF-18a, a conversion and its
  // undo), where its list names that one.
  // In its list and in 新建's anchors (`after`, tree-place) alike.
  async function placeAs(dir, fromId, toId) {
    await order.swapId(dir, fromId, toId).catch((error) => logger.warn?.(`[gallery] ${root}: order.json not written: ${error.message}`));
  }

  // POST /__gallery/folder/convert { slug, to, confirm?, name? }: 转换为 › (MF-18a; docs/folders.md "Converting"): document `slug` converted
  // into format `to` in place (the lifecycle's convert: a new file beside it, the original into the system's bin). A conversion
  // that loses something asks first: { ok, ask: "lossy", losses (said()'s: the dialog's list), version }, nothing done, and
  // done when asked again with `confirm` that version. Answers { ok, doc (the new file, as its column lists it), from (the
  // original's id), undo (its 撤销: /__gallery/folder/unconvert), lossless }. `name`: a rename that converts (the workbench's rename box,
  // docs/folders.md "A rename that converts"), the converted file's whole name instead of the original's stem and the target's extension;
  // `links` ("update", "keep") its answer to { ok, ask: true, count, names, pages?, props?, propsOnly? } (other documents link to the
  // original, as a rename asks first: askLinks), and the answer's `updated`, `missed`, `propsLeft` (rename's) and `versions` (the original's history, left with it).
  // A rename that converts of a page with its subpages' folder (docs/folders.md "Subpages"): the folder renamed with it, as a rename's
  // (`folder`, its "mixed" question and the answer's `folder` { from, to }).
  // A workbook's sheets into CSV files, the workbook staying (the lifecycle's convertBook): with several sheets and no `sheets` (the
  // places of those wanted) it asks first, { ok, ask: "sheets", sheets: [{ index, name, hidden }], active }; then { ok, kept: true,
  // docs (the CSV files, in the order of the sheets), from, undo, uncalculated }.
  async function convertEntry({ slug = null, to = null, confirm = null, name = null, links = null, folder = null, sheets = null }) {
    if (!known(slug)) return failure(404, "missing", "找不到这份文档");
    const done = await lifecycle.convert(side(), { fileId: slug, to, confirm: typeof confirm === "string" ? confirm : null, name: name === null || name === undefined ? null : String(name), links: links === "update" || links === "keep" ? links : null, folder: folderChoice(folder), sheets });
    if (!done.ok) {
      await take();
      return answerOf(done);
    }
    if (done.ask === "sheets") return [200, done];
    if (done.kept) {
      const metas = await metaOf(done.made.map(({ id: docId }) => docId));
      return [200, { ok: true, kept: true, docs: done.made.map(({ id: docId }) => factsOf(docId, metas)), from: done.from.id, undo: done.undo, uncalculated: done.uncalculated }];
    }
    if (done.ask === "mixed") return askMixed(done);
    if (done.ask === true) return askLinks(done);
    if (done.ask) return [200, { ok: true, ask: done.ask, losses: done.losses.map(saying), version: done.version }];
    // A CSV made a JSONL or back: the reader's choices of its columns (their kinds, widths, the table's settings) carried to
    // the new file's id (./folder-table.mjs carriedTable), by the header's names and the keys the conversion gave them.
    if (DATA_FORMATS.has(done.from.format) && DATA_FORMATS.has(done.made.format)) {
      await tables.carry(done.from.id, done.made.id, { from: done.from.format, to: done.made.format, file: store.fileOf(done.made.id) })
        .catch((error) => logger.warn?.(`[gallery] ${done.made.relative}: its columns' settings not carried: ${error.message}`));
    }
    return [200, { ok: true, doc: factsOf(done.made.id, await metaOf([done.made.id])), from: done.from.id, undo: done.undo, lost: done.lost || undefined, lossless: done.lossless, ...wholeSaid(done), ...(done.updated !== undefined ? { updated: done.updated, missed: done.missed, propsLeft: done.propsLeft ?? [], versions: done.versions } : {}), ...(done.folder ? { folder: done.folder } : {}) }];
  }

  // POST /__gallery/folder/unconvert { undo }: a conversion undone (its toast's 撤销): the original back from the bin, the converted
  // file taken away, while it holds what the conversion wrote (409 changed, gone: said, the original left in the bin). Answers
  // { ok, doc (the original, as its column lists it), from (the converted file's id), left, keptAt? (left "changed" and kept
  // elsewhere than its name: its name taken meanwhile, Astra's review's High 1), folder? ({ from, to }: a rename that converts took
  // its page's subpages' folder along, and it went back), folderLeft? (it could not: where it is) }. A workbook's (it never went): { ok,
  // kept: true, from (the workbook's id), gone (the ids of the CSV files taken away), left (the names of those written to since: kept) }.
  async function unconvertEntry({ undo = null }) {
    const done = await lifecycle.unconvert(side(), { undo: typeof undo === "string" ? undo : "" });
    if (!done.ok) return answerOf(done);
    if (done.kept) return [200, { ok: true, kept: true, from: done.from.id, gone: done.made.map(({ id: docId }) => docId), left: done.left }];
    return [200, { ok: true, doc: factsOf(done.from.id, await metaOf([done.from.id])), from: done.made.id, left: done.left || undefined, keptAt: done.keptAt, ...(done.folder ? { folder: done.folder } : {}), ...(done.folderLeft ? { folderLeft: done.folderLeft } : {}) }];
  }

  // ---------- stage P6: the sidebar's drag (docs/folders.md "Dragging"; 2.9 of the plan) ----------
  // 同一个文件夹里上下拖：只改显示顺序，存在 Gallery 的数据目录，不动文件。拖到别的文件夹：真的移动文件（文件夹也一样）；移完 5 秒的「撤销」.
  const rootName = path.basename(root);
  // What a move keeps for its 撤销 (the toast's, 5 seconds; kept UNMOVE_FOR, in memory: a server started again has none), by its id.
  const UNMOVE_FOR = 10 * 60 * 1000;
  const unmoves = new Map();
  const pruneUnmoves = () => {
    for (const [key, kept] of unmoves) if (Date.now() - kept.at > UNMOVE_FOR) unmoves.delete(key);
  };
  // A list of the order the workbench sends: names or ids (strings), ORDER_MOST at most; undefined for none, null for one that is no list.
  const orderList = (value, good) => (value === undefined ? undefined : Array.isArray(value) && value.length <= ORDER_MOST && value.every((each) => typeof each === "string") ? value.filter(good) : null);
  const goodName = (name) => Boolean(name) && !name.includes("/") && name !== "." && name !== "..";

  // POST /__gallery/folder/order: a move by its anchor ({ dir, move, before | after | at }, or { dir, steps }: moveOrder below, 0.5.2), or
  // the level's lists whole ({ dir, docs?, folders? }: setOrderLists, as before).
  const setOrder = (body) => (body?.move !== undefined || body?.steps !== undefined ? moveOrder(body) : setOrderLists(body ?? {}));
  // POST /__gallery/folder/order { dir, docs?, folders? }: the rows of folder `dir` ("" the root) in the order the reader dragged
  // them to (`docs`: its documents' ids, `folders`: its folders' names, each as the column shows them now), kept in
  // order.json in Gallery's data folder; no file of the folder touched. Answers { ok, folders, documents } (its level as listed now).
  async function setOrderLists({ dir = "", docs = undefined, folders: names = undefined }) {
    if (!goodDir(dir) || (dir !== "" && !shownDirs().has(dir))) return failure(404, "dir", "找不到这个文件夹");
    const ids = orderList(docs, (each) => DOC_ID.test(each));
    const named = orderList(names, goodName);
    if (ids === null || named === null || (ids === undefined && named === undefined)) return failure(400, "order", "顺序不对");
    await order.set(dir, { docs: ids, folders: named });
    onTree([], [dir]); // ②: that level alone read again
    return [200, { ok: true, ...(await tree(dir, await folderMeta.dirIcons())) }];
  }

  // A key of a move by its anchor in level `dir`: a document's (`doc:<file id>`; `file:<path>` for one of that level listed with no
  // record of its own yet, 0.5.4) or a folder's of that level (`dir:<path>`).
  const orderKey = (key, dir) => {
    if (typeof key !== "string") return false;
    if (key.startsWith("doc:")) return DOC_ID.test(key.slice(4));
    if (key.startsWith("file:")) return goodDir(key.slice(5)) && key !== "file:" && parentOf(key.slice(5)) === dir;
    if (!key.startsWith("dir:")) return false;
    const at = key.slice(4);
    return goodDir(at) && at !== "" && parentOf(at) === dir;
  };
  // Every document of a level in the order they come, `full` (shown by the column or not: a format the settings hide, a migration's left
  // file), with `order` (those it shows, `shown`, in their new order) in place of those it shows: each it does not show right after the one
  // it shows that it came after (none: first), so that one shown again comes back where it was.
  // Grown in place: 60,000 hidden after one shown document, copied at each, held the server 12 s (the review of ④).
  const withUnshown = (full, shown, order) => {
    const after = new Map(); // a shown id (null: none) -> the ids not shown after it
    let last = null;
    for (const id of full) {
      if (shown.has(id)) { last = id; continue; }
      const kept = after.get(last);
      if (kept) kept.push(id);
      else after.set(last, [id]);
    }
    if (!after.size) return order;
    const out = [...(after.get(null) ?? [])];
    for (const id of order) {
      out.push(id);
      for (const each of after.get(id) ?? []) out.push(each);
    }
    return out;
  };
  // POST /__gallery/folder/order { dir, move: [key…], before | after: key | at: "start" | "end", version? } (0.5.2, ④ of the file tree's plan;
  // docs/folders.md "Dragging"): rows of level `dir` ("" the root) moved before or after a row of it, or to its start or end, worked out on
  // the level's whole order as the column draws it (folders before documents, each kind among its own: a folder's key with a folder, a
  // document's with a document; with `at` each kind to its own start or end; 新建's anchors and the place of a page's subpages' folder in the
  // folders' list kept as they show), the rows moved landing in the order they show. { dir, steps: [{ move, before | after | at }…] } does
  // several in turn (an undo of rows that stood apart). Every key and anchor still in the level: done, whatever version the workbench saw
  // (`version`, said for nothing); one not there: 409 "stale". The level's lists written whole into order.json as before (ORDER_STORED_MOST
  // at most each: a level of more is 400 "large"), a document the column does not show kept after the one it came after. Answers { ok, dir,
  // version (the level's now: ./folder-level-pages.mjs), undo } (undo: what to post to put them back, a move or steps). 400 "order" for
  // a move that is none (no key, an anchor among the moved, an anchor of the other kind, two places).
  async function moveOrder({ dir = "", move = undefined, before = undefined, after = undefined, at = undefined, steps = undefined }) {
    if (!goodDir(dir) || (dir !== "" && !shownDirs().has(dir))) return failure(404, "dir", "找不到这个文件夹");
    let asked = steps !== undefined ? steps : [{ move, before, after, at }];
    const bad = failure(400, "order", "顺序不对");
    if (!Array.isArray(asked) || !asked.length) return bad;
    let keys = 0;
    for (const step of asked) {
      if (!step || typeof step !== "object" || !Array.isArray(step.move) || !step.move.length || !step.move.every((key) => orderKey(key, dir))) return bad;
      keys += step.move.length;
      const places = [step.before, step.after, step.at].filter((each) => each !== undefined && each !== null);
      if (places.length !== 1) return bad;
      if (step.at !== undefined && step.at !== null) {
        if (step.at !== "start" && step.at !== "end") return bad;
        continue;
      }
      const ref = step.before ?? step.after;
      if (!orderKey(ref, dir) || step.move.includes(ref) || step.move.some((key) => key.startsWith("dir:") !== ref.startsWith("dir:"))) return bad;
    }
    if (keys > ORDER_STORED_MOST) return bad;
    // A level put in order by hand names each of its documents: those listed with no record of their own (useFiles) get one by it.
    if (asked.some((step) => step.move.some((key) => !key.startsWith("dir:")))) {
      const here = ensureIndex().docsIn(dir, { all: true });
      if (here.length <= ORDER_STORED_MOST) await useFiles(here.filter((doc) => doc.light).map((doc) => doc.path));
      const known = (key) => {
        const docId = key?.startsWith("file:") ? store.idOf(path.join(root, ...key.slice(5).split("/"))) : null;
        return docId ? `doc:${docId}` : key;
      };
      asked = asked.map((step) => ({ ...step, move: step.move.map(known), before: known(step.before), after: known(step.after) }));
    }
    const index = ensureIndex();
    // The level's whole order as tree() works it out: its folders (each one, a page's subpages' folder too), every document of it (shown
    // or not) by name, then the reader's lists and 新建's anchors.
    const folderOrder = order.sort(dir, { folders: columnFolders(dir).map((folder) => ({ name: nameOf(folder), path: folder })).sort(byName), documents: [] }).folders;
    const everyDoc = order.sort(dir, { folders: [], documents: index.docsIn(dir, { all: true }).map((record) => ({ id: record.id, name: nameOf(listedPath(record.path, record.format)) })).sort(byName) }).documents.map((doc) => doc.id);
    if (folderOrder.length > ORDER_STORED_MOST || everyDoc.length > ORDER_STORED_MOST) return failure(400, "large", "这个文件夹太大，不能手动排序");
    const shown = new Set(index.docsIn(dir).map((doc) => doc.id));
    const lists = { "dir:": folderOrder.map((folder) => `dir:${folder.path}`), "doc:": everyDoc.filter((id) => shown.has(id)).map((id) => `doc:${id}`) };
    const before0 = { "dir:": lists["dir:"].join("\n"), "doc:": lists["doc:"].join("\n") };
    // Each kind's steps on its own list (the two never meet), in turn (moveSteps: an undo's runs apart in one pass); its undo one move
    // for each run of the rows its steps moved, as they stood.
    const undo = [];
    for (const kind of ["dir:", "doc:"]) {
      const present = new Set(lists[kind]); // the keys of a level a move changes the order of, never which they are
      const steps = [];
      for (const step of asked) {
        const ref = step.before ?? step.after ?? null;
        const moving = step.move.filter((key) => key.startsWith(kind) || (kind === "doc:" && key.startsWith("file:"))); // (a file: none there, stale)
        if (!moving.length) continue;
        if (moving.some((key) => !present.has(key)) || (ref !== null && !present.has(ref))) return failure(409, "stale", "列表刚刚变了，请重新拖一次");
        steps.push({ move: moving, ...(ref === null ? { at: step.at } : step.before !== undefined && step.before !== null ? { before: ref } : { after: ref }) });
      }
      if (!steps.length) continue;
      const done = moveSteps(lists[kind], steps);
      lists[kind] = done.list;
      undo.push(...done.undo);
    }
    const write = {};
    if (lists["doc:"].join("\n") !== before0["doc:"]) write.docs = withUnshown(everyDoc, shown, lists["doc:"].map((key) => key.slice(4)));
    if (lists["dir:"].join("\n") !== before0["dir:"]) write.folders = lists["dir:"].map((key) => nameOf(key.slice(4)));
    if (write.docs || write.folders) {
      await order.set(dir, write);
      onTree([], [dir]); // ②: that level alone read again
    }
    return [200, { ok: true, dir, version: levelVersion("documents", dir), undo: undo.length === 1 ? { dir, ...undo[0] } : { dir, steps: undo } }];
  }

  // POST /__gallery/folder/move { slug | dir, to, links?, place? }: a document's file, or a folder with all it holds, moved into
  // folder `to` ("" the root) of the same local folder (2.9: 拖到别的文件夹是真的移动文件（文件夹也一样）). Its name stays (one that
  // folder has already: 409 taken); a folder never into itself or what it holds. The lifecycle's move (3p: the ids go with it;
  // the moving documents' own relative links written again from where they stand, with no question; other documents whose
  // links lead to what moves asked about first: `links` absent, { ask, count, names }, nothing done; "update" writes them
  // again, "keep" leaves them). `place` { docs?, folders? }: folder `to`'s lists with it where the reader let go (order.json).
  // Kept for 撤销 (unmoveEntry): each file it wrote as it was and as written, the order as it was. Answers { ok, moved, doc |
  // dir, docs, from, to, undo, updated, missed }. Into another registered folder: projects.mjs's /__gallery/workspace/folder-move.
  // Subpages (docs/folders.md "Subpages"): `under` (a page's id) instead of `to`: into that page's subpages' folder (成为子页面: made
  // where it is not there, the answer's `madeDir`; what moves in listed last there unless `place` says). A page with its subpages'
  // folder moves with it (the answer's `folder` { from, to }: the sidebar's open folders follow it); a folder holding files of others'
  // asked first ({ ok, ask: "mixed", folder, others, names, cut? }; `folder` "with" | "without" the answer).
  // gallery move's (0.5.5): `name`, the name it has there, given with the move, one thing (in the folder it is in already: a rename);
  // `make: true`, the folders of `to` that are not there made; `wait`, as a rename's.
  async function moveEntry({ slug = null, dir = null, to = null, under = null, links = null, place = null, folder = null, name = null, make = false, wait = false }) {
    if (wait === true) await readSoon();
    if (name !== null && (typeof name !== "string" || under !== null)) return failure(400, "name", "请求格式不对");
    if (under !== null) {
      if (!known(under)) return failure(404, "missing", "找不到这份文档");
    } else if (!goodDir(to) || (make !== true && to !== "" && !shownDirs().has(to))) return failure(404, "dir", "找不到要移到的文件夹");
    if (slug !== null) {
      if (!known(slug)) return failure(404, "missing", "找不到这份文档");
    } else if (!goodDir(dir) || dir === "" || !shownDirs().has(dir)) return failure(404, "dir", "找不到这个文件夹");
    const placed = place && typeof place === "object" ? { docs: orderList(place.docs, (each) => DOC_ID.test(each)), folders: orderList(place.folders, goodName) } : null;
    if (placed && (placed.docs === null || placed.folders === null)) return failure(400, "order", "顺序不对");
    const from0 = slug !== null ? store.recordOf(slug).path : dir;
    if (name !== null && relativeKey(parentOf(from0)) === relativeKey(to)) return renameEntry({ slug, dir, name, links, folder });
    // The page's subpages' folders as they are (its own, and the one it goes into): their order kept for 撤销 as its folder's is.
    const own0 = slug !== null ? await lifecycle.pageFolder(side(), slug) : null;
    const into0 = under !== null ? await lifecycle.pageFolder(side(), under) : null;
    const to0 = into0?.ok ? into0.dir : to ?? "";
    const taken = order.snapshot([parentOf(from0), to0, ...order.under(from0), ...order.under(joinPath(to0, name ?? nameOf(from0))), ...(own0?.ok ? [...order.under(own0.dir), ...order.under(joinPath(to0, name?.replace(/\.[^.]*$/, "") ?? own0.name))] : [])]);
    const done = await lifecycle.move(side({
      // A folder's own lists go along under its new path (what it holds keeps its order); a document leaves its folder's list;
      // a folder's icon and those under it go with it (meta.json's dirs, by their paths). A page's subpages' folder as a folder's;
      // one left away from its old name, its page not moved (`left`: the lifecycle's folderBack), too, the reader's drop place none
      // of its (what was dropped did not go there).
      moved: async (inside, { kind, from, dest, dir: pair = null, under: into = null, left = false }) => {
        const folderMoved = kind === "dir" ? { from, to: dest } : pair;
        const target = into ?? to;
        await order.moved({ docs: kind === "doc" || kind === "page" ? inside.slice(0, 1) : [], dir: folderMoved, place: placed && !left ? { dir: target, docs: placed.docs, folders: placed.folders } : null })
          .catch((error) => logger.warn?.(`[gallery] ${root}: order.json not written: ${error.message}`));
        if (folderMoved) await folderMeta.moveDirs(folderMoved.from, folderMoved.to).catch((error) => logger.warn?.(`[gallery] ${root}: meta.json not written: ${error.message}`));
        // 成为子页面: listed last in the page's subpages (4.9 of the plan), unless the reader let it go at a place of the list.
        if (into !== null && !placed && kind !== "dir") await placeNew(into, inside[0].docId, null);
        if (inside.length) await docsMoved(inside);
        else {
          if (folderMoved) rowsKept([folderMoved]);
          await store.save().catch(() => {});
          onTree();
        }
      },
    }), { fileId: slug, dir, to: to ?? "", under, links, folder: folderChoice(folder), name, make: make === true });
    if (!done.ok) {
      if (done.reason === "left") { // its subpages' folder not back where it was (folderBack): the column read again
        onTree();
      }
      return answerOf(done);
    }
    if (done.ask === "mixed") return askMixed(done);
    if (done.ask) return askLinks(done);
    const kind = done.kind;
    if (!done.moved) return [200, { ok: true, moved: false, ...(kind === "doc" ? { doc: factsOf(slug, await metaOf([slug])) } : { dir: done.from }) }];
    pruneUnmoves();
    const undo = randomBytes(9).toString("base64url");
    unmoves.set(undo, { at: Date.now(), kind, slug, from: done.from, dest: done.dest, inside: done.inside, files: done.files, order: taken, ...(done.folder ? { dir: done.folder } : {}), ...(done.madeDir ? { madeDir: done.madeDir } : {}) });
    if (done.madeDir) { // a subpages' folder made for it: listed now (it holds what moved in)
      onTree();
    }
    const meta = await metaOf(done.inside.map(({ docId }) => docId));
    return [200, {
      ok: true, moved: true, ...wholeSaid(done), ...(kind === "doc" ? { doc: factsOf(slug, meta) } : { dir: done.dest }), docs: done.inside.map(({ docId }) => factsOf(docId, meta)).filter(Boolean),
      from: done.from, to: done.dest, undo, updated: done.updated, relinked: done.relinked, missed: done.missed, propsLeft: done.propsLeft ?? [],
      ...(done.folder ? { folder: done.folder } : {}), ...(done.madeDir ? { madeDir: done.madeDir } : {}),
    }];
  }

  // POST /__gallery/folder/unmove { undo }: 撤销 of a move (its toast's; 2.9: 文件移回原处，这次动过的文件原样退回；退回时哪一篇
  // 已经又被别人改过，就留着那一篇，提示一句): the file or folder moved back where it was (the ids with it), then each file the move
  // wrote put back byte for byte while it is what the move wrote. One written since (by someone else, or on its page) keeps
  // what it holds: only the links the move changed in it are written back (relinkMarkdown the other way: nothing of theirs
  // is written over, no picture or link broken), and it is said (`kept`). The order as it was. Refused: a move no longer kept
  // (10 minutes, or the server started again since), what moved no longer where the move put it, something at the place it
  // came from now; what moved not moved back (another program holds it): those two `retry: true`, the 撤销 kept for the same id.
  // Answers { ok, undone, doc | dir, docs, from, to, kept: [names] }.
  async function unmoveEntry({ undo = null }) {
    pruneUnmoves();
    const kept = typeof undo === "string" ? unmoves.get(undo) : null;
    if (!kept) return failure(404, "undo", "这次移动已经没法撤销了");
    // The kernel is ./folder-batch.mjs's (a batch's 撤销 runs it for each of its moves): moved back, then the order, the icons, docsMoved.
    const one = await batches.unmoveOne(kept, { made: () => unmoves.delete(undo) });
    if (!one.ok) return answerOf(one);
    await batches.settleBack([kept], one.back);
    // Each file the move wrote: as it was when it is what the move wrote, else the move's links alone written back.
    const left = await batches.linksBack(kept.files, [kept], { back: new Set(one.back.map(({ docId }) => docId)) });
    const meta = await metaOf(kept.inside.map(({ docId }) => docId));
    return [200, {
      ok: true, undone: true, ...(kept.kind === "doc" ? { doc: factsOf(kept.slug, meta) } : { dir: kept.from }), docs: kept.inside.map(({ docId }) => factsOf(docId, meta)).filter(Boolean),
      from: kept.dest, to: kept.from, kept: left, ...(kept.dir ? { folder: { from: kept.dir.to, to: kept.dir.from } } : {}),
    }];
  }

  // batch-core (docs/folders.md "Batch operations"): the sidebar's selection moved or deleted at once, planned, run, followed,
  // stopped and undone by ./folder-batch.mjs; the runtime only wires it (its routes below, its bookkeeping its own).
  const batches = createFolderBatch({
    root, side, lifecycle, store: () => store, order, folderMeta, docsMoved, passedPart, listed: () => shownDirs(), pagesOf: (dirs) => pagesOf(dirs), orderDirs: (dirs) => treeOrdered(dirs), logger,
    treeChanged: async (folders = []) => {
      rowsKept(folders);
      await store.save().catch(() => {});
      onTree();
    },
    hold: (ids, task) => mount.coordinate(ids, task, { extra: ["tree"] }),
    readEntry: (entryId) => readEntry(entryId),
    listedEntry: (entry) => listedEntry(entry),
    settle: () => take(), use: (relatives) => useFiles(relatives),
  });

  // POST /__gallery/folder/mkdir { dir }: 新建文件夹: an empty folder 新建文件夹 (New folder in English, by the files' language;
  // " 2", " 3" when taken) in folder `dir` ("" the root), kept in made.json so that the column lists it though empty (the
  // lifecycle's makeFolder, 3p). No name a page beside it has as its stem (the new folder is no page's subpages). `under` (a page's
  // id: docs/folders.md "Subpages"): in that page's subpages' folder, made first where it is not there (`madeDir`).
  async function makeFolder({ dir = "", under = null }) {
    if (under !== null && !known(under)) return failure(404, "missing", "找不到这份文档");
    if (under === null && (!goodDir(dir) || (dir !== "" && !shownDirs().has(dir)))) return failure(404, "dir", "找不到这个文件夹");
    const made = await lifecycle.makeFolder(side(), { dir, under });
    if (!made.ok) return answerOf(made);
    onTree();
    return [200, { ok: true, dir: made.dir, name: made.name, ...(made.madeDir ? { madeDir: made.madeDir } : {}) }];
  }

  // POST /__gallery/folder/drop { dir, items }: what the system's file manager dropped on the sidebar's tree (tree-drop, the user's
  // 2026-12-18 item 76: 我把文件拖进左侧的文件树，会自动添加进去，就像vscode一样…不需要提示直接移入即可; docs/folders.md "Files dropped
  // in"): one dropped file or folder (`items`: [{ path, upload } | { path, dir: true }], each file uploaded first as 导入's are,
  // ./folder-drop.mjs droppedItems) copied into folder `dir` ("" the root; one 导入 may write into: droppable), never over
  // anything (the lifecycle's dropIn: " 2" where its name is taken), then taken in as a watcher's news of it would be (settle: a
  // folder read whole), its uploads' temporary files removed. Answers { ok, path (where it went), name, kind ("file" | "dir"),
  // docId? (a file's, when the column lists it), left: [{ path, message, text?, values? }] (what of it was not written, and why) }.
  async function dropEntry({ dir = "", items = null }) {
    if (single || !(await droppable(dir))) return failure(404, "dir", "找不到这个文件夹");
    const asked = droppedItems(items);
    if (asked.error === "name") return failure(400, "name", asked.why);
    if (asked.error) return failure(400, "body", "要放进来的文件没有给");
    const left = [...asked.left];
    const files = [];
    try {
      for (const each of asked.files) {
        const [got] = takeUploads([each.upload]) ?? [];
        if (got) files.push({ path: each.path, file: got.file });
        else left.push({ path: each.path ? `${asked.name}/${each.path}` : asked.name, why: "上传的文件找不到了，请再拖一次" });
      }
      if (asked.kind === "file" && !files.length) return failure(410, "upload", "上传的文件找不到了，请再拖一次");
      const done = await lifecycle.dropIn(side(), { dir, name: asked.name, kind: asked.kind, files, dirs: asked.dirs, left });
      if (!done.ok) return answerOf(done);
      const batch = new Set([done.relativePath]);
      await (settling = settling.then(() => settle(batch)).catch((error) => logger.warn?.(`[gallery] ${root}: ${error.message}`)));
      const docId = done.kind === "file" ? store.idOf(path.join(root, ...done.relativePath.split("/"))) : null;
      return [200, { ok: true, path: done.relativePath, name: done.name, kind: done.kind, ...(docId ? { docId } : {}), left: done.left.map(({ path: where, why }) => ({ path: where, ...saying(why) })) }];
    } finally {
      for (const { file } of files) await fs.rm(file, { force: true }).catch(() => {});
    }
  }
  // Whether what is dropped may go into folder `dir` ("" the root), as 导入's (importInto): each part a name a folder may have, none
  // the column passes over (nor one above it), a folder the column lists or a plain one there (no link, no junction on its way).
  async function droppable(dir) {
    if (!goodDir(dir)) return false;
    const parts = dir === "" ? [] : dir.split("/");
    if (parts.some((part, at) => nameRefusal(part) || rules.check(parts.slice(0, at + 1).join("/"), true))) return false;
    if (dir === "") return true;
    let at = root;
    for (const part of parts) {
      at = path.join(at, part);
      const stat = await fs.lstat(at).catch(() => null);
      if (!stat?.isDirectory() || stat.isSymbolicLink()) return false;
    }
    // An alternate spelling (e.g. an NTFS short name) must not bypass the folder rules above.
    return namedPlainly(root, at, { platform: store.platform });
  }

  // Gallery's own trash of the folder (items within the workbench limit, or the confirmed fallback when the
  // system cannot accept the item): <state>/trash/<id>/, its entry.json { id, kind ("folder-doc", "folder-dir", "folder-file": a file no document is,
  // loose-files; "folder-page": a page with its subpages' folder, `dir` the folder's path, its documents `folder: true` by their
  // paths below it, item/ holding the two: docs/folders.md "Subpages"), title (its name), path (where
  // it was), at, docs: [{ id, path (from the entry's own path; "" for the document itself), format }], dirs (the folders Gallery
  // made in it, "" itself), icons? } and item/<its name>, the file or folder as it was (./document-lifecycle.mjs toGalleryTrash).
  // Its documents keep their ids, history, shadow ids, review and icons (store.trashDocs: "missing", holding no path), all back
  // with it.
  const trashDirectory = path.join(state, "trash");
  async function readEntry(entryId) {
    if (typeof entryId !== "string" || !TRASH_ID.test(entryId)) return null;
    try {
      const entry = JSON.parse(await fs.readFile(path.join(trashDirectory, entryId, "entry.json"), "utf8"));
      return entry?.id === entryId && typeof entry.path === "string" && Array.isArray(entry.docs) ? entry : null;
    } catch {
      return null;
    }
  }
  // An entry as the workbench's 回收区 lists one (its id and slug with the folder's prefix, as the workspace service lists another
  // project's: src/workbench/service.mjs listedTrash).
  const listedEntry = (entry) => ({
    id: `~${id}/${entry.id}`, kind: entry.kind, slug: entry.docs[0] ? `~${id}/${entry.docs[0].id}` : `~${id}/${entry.id}`, title: entry.title, parent: "", index: -1, at: entry.at,
    folder: id, path: entry.path,
  });

  // POST /__gallery/folder/trash { slug | dir, limitMB?, gallery? }: keep items up to the per-item limit in
  // Gallery. Above it, or with no retention, use the system bin (undo via folder/unrecycle). Where the bin
  // cannot take it (a network or removable drive, the bin off or too small), nothing done: { ok, ask: "confirm", reason,
  // references }, and asked again with `gallery: true` (the reader said yes), into Gallery's own trash ({ ok, where: "gallery",
  // entry (as 回收区 lists it: restored by its id), references }). `references`: { links (the documents whose links lead to it),
  // names, favorites }, what the workbench's toast says.
  // `confirm` (S3-2 of the cross check): the ask's own token, given back with `gallery: true`; the yes then goes only to the item
  // asked of (409 changed: another at its path now, or part of it gone; 409 confirm: an old or another item's token). A bin's
  // answer that does not say what it did, the item not as it was: 409 unsure, nothing more done. `partial` (S3-1a): across
  // volumes the copy whole in Gallery's trash, some of the original left where it was (held by another program, or written
  // since its copy was checked): how many of its entries.
  // A page with its subpages' folder (docs/folders.md "Subpages"): the two deleted as one (`kind` "folder-page", `dir` the folder,
  // `subpages` how many documents it held: the toast's 和它的 N 个子页面; `lostPart` the one of the two the bin did not tell where it
  // put); a folder holding files of others' asked first ({ ok, ask: "mixed", … }; `folder` "with" | "without" the answer).
  async function trashEntry({ limitMB = 0, slug = null, dir = null, gallery = false, confirm = null, folder = null }) {
    if (slug !== null) {
      if (!known(slug)) return failure(404, "missing", "找不到这份文档");
    } else if (!goodDir(dir) || dir === "" || !shownDirs().has(dir)) return failure(404, "dir", "找不到这个文件夹");
    const done = await lifecycle.remove(side(), { limitMB, fileId: slug, dir, gallery: gallery === true, confirm: typeof confirm === "string" && confirm ? confirm : null, folder: folderChoice(folder) });
    if (!done.ok) {
      await take();
      return answerOf(done);
    }
    if (done.ask === "mixed") return askMixed(done);
    const pair = done.kind === "folder-page" ? { kind: "folder-page", dir: done.dir, subpages: done.subpages } : {};
    if (done.ask) return [200, { ok: true, ask: "confirm", reason: done.reason, references: done.references, confirm: done.confirm, ...pair }];
    if (done.where === "system") return [200, { ok: true, where: "system", undo: done.undo, lost: done.lost || undefined, ...(done.lostPart ? { lostPart: done.lostPart } : {}), references: done.references, name: nameOf(done.relative), docs: done.docs, ...pair }];
    return [200, { ok: true, where: "gallery", entry: listedEntry(done.entry), references: done.references, name: nameOf(done.relative), docs: done.docs, partial: done.partial || undefined, ...pair, ...(done.kept ? { kept: done.kept } : {}) }];
  }

  // POST /__gallery/folder/trash-warm {}: the system bin's resident PowerShell started, or kept, for a delete about to come
  // (tree-place, the user's 2026-12-17 item 36: the workbench asks it as a row's menu opens and as choosing several begins; Windows
  // alone: ./system-trash.mjs residentShell): answered at once, nothing written, nothing read.
  async function warmTrash() {
    void lifecycle.trash?.warm?.()?.catch?.(() => {});
    return [200, { ok: true }];
  }

  // POST /__gallery/folder/unrecycle { undo } (the toast's 撤销 of a delete into the system's bin, 3p): the item renamed back out of
  // the bin to where it was (the lifecycle's restore), its documents' ids, history and icons back with them. Answers { ok, doc |
  // dir }; 404 undo (no more: 10 minutes, or the server started again; the bin still has it, put back by the system's own
  // 还原, the FileRegistry taking it back by its inode), 409 taken (something there now).
  async function unrecycleEntry({ undo = null }) {
    const done = await lifecycle.restore(side(), { undo: typeof undo === "string" ? undo : "" });
    if (!done.ok) return answerOf(done);
    const first = done.docs[0];
    // A page back with its subpages' folder: both (`parted`: which one the bin no longer had, its words the toast's).
    if (done.kind === "folder-page") {
      const page = done.docs.find((doc) => doc.path === done.relative);
      return [200, { ok: true, ...(page ? { doc: factsOf(page.id, await metaOf([page.id])) } : {}), ...(done.parted !== "folder" ? { dir: done.dir } : {}), ...(done.parted ? { parted: done.parted, ...saying(done.message) } : {}) }];
    }
    return [200, { ok: true, ...(done.kind === "folder-doc" ? { doc: first ? factsOf(first.id, await metaOf([first.id])) : null } : done.kind === "folder-file" ? { file: done.relative } : { dir: done.relative }) }];
  }

  // POST /__gallery/workspace/restore { id, name? } (回收区's 恢复, or the toast's 撤销 of a delete into Gallery's trash, as a
  // workspace's restore is asked): the entry put back where it was, its folders made again when gone (the lifecycle's restore).
  // Where something holds that path now: 409 taken (`path`, `name`, `free`: a name not taken) for the reader to give another
  // `name` (in the same folder). Answers { ok, entry, doc | dir | file }: its documents' ids, history and icons back with them.
  async function restoreEntry({ id: entryId, name = null }) {
    const entry = await readEntry(entryId);
    if (!entry) return failure(404, "missing", "回收区里没有这一项了");
    const done = await lifecycle.restore(side(), { entry, name });
    if (!done.ok) return answerOf(done);
    const first = entry.docs[0];
    if (entry.kind === "folder-page") return [200, { ok: true, entry: listedEntry(entry), doc: first ? factsOf(first.id, await metaOf([first.id])) : null, dir: done.dir }];
    return [200, { ok: true, entry: listedEntry(entry), ...(entry.kind === "folder-doc" ? { doc: first ? factsOf(first.id, await metaOf([first.id])) : null } : entry.kind === "folder-file" ? { file: done.relative } : { dir: done.relative }) }];
  }

  // Keep the id and history attached so restoring the whole entry from the OS works.
  async function destroyEntry({ id: entryId }) {
    const entry = await readEntry(entryId);
    if (!entry) return failure(404, "missing", "回收区里没有这一项了");
    return releaseTrashEntry(path.join(trashDirectory, entry.id), lifecycle.trash);
  }

  // POST /__gallery/folder/refresh remains available for an explicit rescan.
  async function refreshFolder() {
    await readObsidianApp(root).catch(() => {});
    attachmentsSeen();
    await refresh();
    return [200, { ok: true }];
  }

  // The folder's settings (文件夹设置…, 2.8 of the plan; settings.json in the folder's data folder, never the user's folder): where pasted
  // pictures go (`attachments`, as Obsidian writes its own: "" the default), the paths left out (`exclude`, .gitignore's
  // syntax), whether .gitignore files count (`gitignore`), whether pictures of the web show (`remoteImages`), and how far its
  // plain HTML pages are trusted (`trust`: "restricted", scripts run but reach no network, or "trusted"; stage P5 reads it).
  // `unread`: the folder's own configuration files that counted for nothing (rules.problems: a .gitignore; an Obsidian vault's
  // .obsidian/app.json): too large (past 1 MB), a link out of the folder, one that does not read: [{ file, problem }], which the
  // card says in a line (Astra's security review of 2026-12-12, its finding on a folder's configuration). A folder of a vault
  // added alone (K2 of the Obsidian alignment): `defaults.up`, how many folders up its vault is (the card's place then this
  // folder's root, not the vault's), its app.json named from the folder (../../.obsidian/app.json).
  // What a migration left in this folder as the reader is told of it (GET folder/leftovers, the settings' `leftovers`; docs/folders.md
  // "What the migration left"): { state ("hidden", "shown", null: not said yet), count (the column's rows they are: those folded
  // away, or, not folded, those it would fold), dirs ([{ dir, count }]: by the first folder of each path, "exports/", a file at the root
  // by its name, the most first),
  // migrations }. The offer (../migrations/leftovers.mjs leftoversIn: the migrations' lists, or their records) read again at
  // most every 30 s, and at once when the reader folds them; of its files those of a format the scan lists, and pictures, PDFs, sounds and videos.
  let offer = null;
  const offerNow = async (fresh = false) => {
    if (single) return { migrations: [], files: [] };
    if (!fresh && offer?.value.files.length && Date.now() - offer.at < 30_000) return offer.value; // none kept: a migration that ends now offers at once
    const found = await leftoversIn({ data, root }).catch(() => ({ migrations: [], files: [] }));
    const value = { migrations: found.migrations, files: found.files.filter((relative) => formatOf(nameOf(relative))?.register === "scan" || previewOf(nameOf(relative))) };
    offer = { at: Date.now(), value };
    return value;
  };
  const leftoversAnswer = async () => {
    const files = leftovers.state === "hidden" ? leftovers.files : (await offerNow()).files;
    const keys = new Set(files.map(leftoverKey));
    const rows = store && keys.size ? store.list({ light: true }).filter((doc) => keys.has(leftoverKey(doc.path)) && listedFormat(shownFormat(doc.id, doc.format))) : [];
    const dirs = new Map();
    for (const doc of rows) {
      const dir = doc.path.includes("/") ? `${doc.path.split("/")[0]}/` : doc.path; // a folder with its slash, a file at the root by its name
      dirs.set(dir, (dirs.get(dir) ?? 0) + 1);
    }
    return { state: leftovers.state, count: rows.length, dirs: [...dirs].map(([dir, count]) => ({ dir, count })).sort((a, b) => b.count - a.count || (a.dir < b.dir ? -1 : 1)), migrations: leftovers.state === "hidden" ? leftovers.migrations : (await offerNow()).migrations };
  };
  // The reader's word on them (POST folder/settings { leftovers }): "hidden" folds the offer as it is now (the list kept, as it
  // was: a file new to the place is in none), "shown" lists them again and offers nothing more, null forgets what was said (the
  // card's 撤销: offered again). The column told (its folders, levels and counts again), the search reading again what shows.
  const changeLeftovers = async (wanted) => {
    if (wanted === null) await fs.rm(leftoversFile, { force: true });
    else {
      const found = wanted === "hidden" ? await offerNow(true) : { migrations: leftovers.migrations, files: [] };
      if (wanted === "hidden" && !found.files.length) return failure(409, "leftovers", "这个文件夹里没有迁移留下的旧资料");
      await store.write(leftoversFile, leftoversText({ state: wanted, files: found.files, migrations: found.migrations }));
    }
    const before = [...leftoverSet].sort().join("\n");
    leftovers = readLeftovers(state);
    leftoverSet = new Set(leftovers.state === "hidden" ? leftovers.files.map(leftoverKey) : []);
    listingChanged++; // ②: the tree's index reads what it lists again
    await treeFeed.settled();
    offer = null;
    if ([...leftoverSet].sort().join("\n") !== before) {
      onTree();
      docsChanged();
    }
    return null;
  };
  const settingsAnswer = async () => {
    const { app, problem, up, file = ".obsidian/app.json" } = await readObsidianApp(root);
    const place = attachmentPlace({ docPath: "x.md", settings: { ...settings, attachments: undefined }, app });
    const unread = [...rules.problems(), ...(problem ? [{ file, problem }] : [])];
    return {
      ok: true,
      settings: { attachments: settings.attachments ?? "", exclude: settings.exclude, gitignore: settings.gitignore, remoteImages: settings.remoteImages, trust: settings.trust, formats: settings.formats ?? [], hidden: settings.hidden ?? [], subpages: settings.subpages !== false },
      defaults: { attachments: app ? place?.dir ?? "" : "assets", obsidian: Boolean(app), ...(up ? { up } : {}) },
      unread,
      // A migration's left files (文件夹设置…'s 收起迁移留下的旧资料), only where there are some or the reader said something of them.
      ...(await (async () => {
        const said = await leftoversAnswer();
        return said.state || said.count ? { leftovers: { state: said.state, count: said.count } } : {};
      })()),
    };
  };
  // POST /__gallery/folder/settings { attachments?, exclude?, gitignore?, remoteImages?, trust?, formats?, hidden?, subpages? }: those written
  // into settings.json (the rest kept), the folder read again when what it lists may change, its pages shown again when how they
  // show pictures did; `formats` (0.5.2, 添加新格式: the folder's own formats, the whole list, ../shared/custom-formats.mjs checkFormats:
  // 400 "formats" with what is wrong) written whole, the ids it no longer has taken out of `hidden`, the folder read again (its files of
  // them found again); `hidden` (显示哪些格式, MF-1: the ids of the formats not listed, of HIDEABLE_FORMATS and the folder's own) lists the
  // tree again (nothing read: the registry's records stay), and so does `subpages` (同名文件夹作为子页面, docs/folders.md "Subpages":
  // true unless false, written only as false, the key taken out of settings.json when it is turned on again). GET answers them as
  // they are.
  async function changeSettings(body) {
    if (body.leftovers !== undefined) {
      if (body.leftovers !== null && !LEFTOVER_STATES.includes(body.leftovers)) return failure(400, "leftovers", "迁移留下的旧资料只能收起或显示");
      const refused = await changeLeftovers(body.leftovers);
      if (refused) return refused;
      if (Object.keys(body).every((key) => key === "leftovers")) return [200, await settingsAnswer()];
    }
    const { change, refused } = settingsChange(body, settings);
    if (refused) return failure(400, ...refused); // (said()'s shape where a format of its own is wrong: its template is one of custom-formats.mjs)
    let stored = {};
    try {
      stored = JSON.parse(await fs.readFile(settingsFile, "utf8"));
    } catch {}
    await store.write(settingsFile, settingsText(stored, change));
    const before = settings;
    settings = folderSettingsIn(state);
    attachmentsSeen();
    levelSettings++; // ④: the level's pages worked out again (their pairs)
    listingChanged++; // ②: the formats it hides, read again by the tree's index
    const formatsChanged = JSON.stringify(before.formats ?? []) !== JSON.stringify(settings.formats ?? []);
    if (formatsChanged) customVersion++; // 0.5.2: what 文档 lists of the files of its own formats (found again by the read below)
    await treeFeed.settled();
    if (JSON.stringify(before.exclude) !== JSON.stringify(settings.exclude) || before.gitignore !== settings.gitignore || formatsChanged) await refresh();
    if (before.remoteImages !== settings.remoteImages) for (const listener of listeners) listener.response.write(`data: assets ${Date.now()}\n\n`);
    // What it lists of the formats changed: its folders and its tree told again (the documents' records as they were).
    if (JSON.stringify(before.hidden ?? []) !== JSON.stringify(settings.hidden ?? [])) {
      onTree();
      docsChanged(); // C1: a format shown again read by the search (where it changed since: those read before kept)
    } else if (before.subpages !== settings.subpages) onTree(); // its levels read again: their pairs made, or none
    return [200, await settingsAnswer()];
  }

  // The routes of stage P2c and P4b, checked as a page's request of the edit service is (a POST with the exact Host and
  // Origin, the token, a JSON body); what moves or writes a file in the queue commits run in (QUEUED).
  const OWN = {
    "/__gallery/workspace/icon": setIcon,
    "/__gallery/workspace/look": setLook,
    "/__gallery/workspace/looks": setLooks, "/__gallery/workspace/look-save": saveLook,
    "/__gallery/workspace/check-repair": repairChecks,
    "/__gallery/folder/locate": locateFile,
    "/__gallery/folder/keep": keepFile,
    "/__gallery/folder/set": setInfo,
    "/__gallery/folder/new": newDocument,
    "/__gallery/folder/table-dialect": setTableDialect,
    "/__gallery/folder/data-table": setDataTable,
    "/__gallery/folder/data-calc": dataCalc,
    "/__gallery/folder/data-raw": dataRawRoute,
    "/__gallery/folder/data-edit": editData,
    "/__gallery/folder/data-paste": pasteData,
    "/__gallery/folder/text-edit": (body) => textDocs().edit(body),
    "/__gallery/folder/text-read": (body) => textDocs().read(body),
    "/__gallery/folder/text-outline": (body) => textDocs().outline(body),
    "/__gallery/folder/text-look": setTextLook,
    "/__gallery/folder/text-looks": setTextLooks,
    "/__gallery/folder/json-level": setJsonLevel,
    "/__gallery/folder/json-levels": setJsonLevels,
    "/__gallery/folder/sheet-freeze": setSheetFreeze, "/__gallery/folder/sheet-edit": sheetEdit,
    "/__gallery/folder/web-edit": (body, request) => webEditRoute(body, request),
    "/__gallery/folder/text-window": (body) => textDocs().window(body),
    "/__gallery/folder/text-search": (body) => textDocs().search(body),
    "/__gallery/folder/source-lines": (body) => sourceDocs().lines(body),
    "/__gallery/folder/source-edit": (body) => sourceDocs().edit(body),
    "/__gallery/folder/titled": retitleFile,
    "/__gallery/edit/upload": upload,
    "/__gallery/edit/unfurl": unfurlPage,
    "/__gallery/edit/frameable": frameablePage,
    "/__gallery/folder/rename": renameEntry,
    "/__gallery/folder/duplicate": duplicateEntry,
    "/__gallery/folder/convert": convertEntry,
    "/__gallery/folder/unconvert": unconvertEntry,
    "/__gallery/folder/mkdir": makeFolder,
    "/__gallery/folder/trash": trashEntry,
    "/__gallery/folder/unrecycle": unrecycleEntry,
    "/__gallery/folder/trash-warm": warmTrash,
    "/__gallery/workspace/restore": restoreEntry,
    "/__gallery/workspace/destroy": destroyEntry,
    "/__gallery/folder/refresh": refreshFolder,
    "/__gallery/folder/settings": changeSettings,
    "/__gallery/folder/order": setOrder,
    "/__gallery/folder/settle": settleRoute,
    "/__gallery/folder/move": moveEntry,
    "/__gallery/folder/unmove": unmoveEntry,
    // batch-core: a selection moved or deleted at once (./folder-batch.mjs; not QUEUED: what it moves or deletes holds itself).
    "/__gallery/folder/batch-plan": (body) => batches.plan(body),
    "/__gallery/folder/batch-impact": (body) => batches.impact(body),
    "/__gallery/folder/batch-run": (body) => batches.run(body),
    "/__gallery/folder/batch-cancel": (body) => batches.cancel(body),
    "/__gallery/folder/batch-undo": (body) => batches.undo(body),
    "/__gallery/folder/dir-icon": setDirIcon,
    "/__gallery/workspace/todo": todoRoute,
    "/__gallery/workspace/asked": askedRoute,
    "/__gallery/folder/export-snapshot": snapshotRoute,
    "/__gallery/folder/export-chips": chipsRoute,
    "/__gallery/folder/import": importInto,
    "/__gallery/folder/drop": dropEntry,
    "/__gallery/folder/picture": (body) => pictures().answer(body),
  };
  // POST /__gallery/folder/table-dialect { slug, dialect } (stage P7): a CSV's delimiter, quote, header and encoding as the
  // reader chose them in its 文件格式 card (meta.json's `csv`; the file untouched), or null: detected again. Its pages
  // told (the file read anew under it).
  async function setTableDialect({ slug, dialect }) {
    if (typeof slug !== "string" || !DOC_ID.test(slug) || store.recordOf(slug)?.format !== "csv") return [404, { ok: false, reason: "missing" }];
    if (dialect !== null && (typeof dialect !== "object" || Array.isArray(dialect))) return [400, { ok: false, reason: "body" }];
    const made = await dataOf().setDialect(slug, dialect);
    if (!made) return [404, { ok: false, reason: "missing" }];
    await tell(slug);
    return [200, { ok: true, ...made }];
  }
  // POST /__gallery/folder/data-table { slug, column, set } | { slug, view } | { slug, order } | { slug, redetect: true }
  // (docs/folders.md "Kinds of a column"): a column's kind, options, width…, the table's settings, a JSONL's columns' order, or
  // the kinds Gallery guessed guessed again; table.json alone, never the file. Every field and value checked, the whole
  // refused when one is not fine (400 bad, `detail` naming it). Answers { ok, table }; the document's other pages told (`table`).
  async function setDataTable(body) {
    const slug = body?.slug;
    if (typeof slug !== "string" || !DOC_ID.test(slug) || !isData(slug)) return [404, { ok: false, reason: "missing" }];
    const made = await dataOf().setTable(slug, body);
    if (!made) return [404, { ok: false, reason: "missing" }];
    return made.ok ? [200, made] : [400, made];
  }
  // POST /__gallery/folder/data-calc { slug, view, calc, go } (docs/folders.md "The calculation row"): what each column whose
  // kind is chosen counts of the rows the page's filters and search leave (folder-data.mjs calc: a read of the file of its own,
  // never a write; how far it read and what it counted so far, asked again until it is done).
  async function dataCalc(body) {
    const slug = body?.slug;
    if (typeof slug !== "string" || !DOC_ID.test(slug) || !isData(slug)) return [404, { ok: false, reason: "missing" }];
    if (body.calc !== undefined && (body.calc === null || typeof body.calc !== "object" || Array.isArray(body.calc))) return [400, { ok: false, reason: "body" }];
    const made = await dataOf().calc(slug, body);
    if (!made) return [404, { ok: false, reason: "missing" }];
    return [200, made];
  }
  // POST /__gallery/folder/data-raw { slug, rows, want } (A7, docs/folders.md "Raw records"; ./folder-data-raw.mjs): a record the
  // page saw (its number and its bytes' hash) found in the file as it is now, where it is or its words; a read alone, never in the queue.
  let dataRaw = null;
  async function dataRawRoute(body) {
    const slug = body?.slug;
    if (typeof slug !== "string" || !DOC_ID.test(slug) || !isData(slug)) return [404, { ok: false, reason: "missing" }];
    dataRaw ??= createDataRaw({ rawOf: (docId) => dataOf().rawOf(docId) });
    return dataRaw.answer(slug, body);
  }
  // POST /__gallery/folder/data-edit { slug, op | step } (docs/folders.md "Writing a data file"): the reader's edit of a
  // CSV's or a JSONL's file, in the queue commits run in (folder-data.mjs edit). Its text (2 MB at most, UTF-8) kept among
  // its versions as it was before (another program's write since it was last kept is that program's) and, the reader's,
  // as it is after, at most once every DATA_KEEP_EVERY ms while the reader goes on (the last one kept once they stop);
  // its pages told its version (another tab shows it again; the page that wrote knows it from the answer).
  async function editData(body, how = "edit") {
    const slug = body?.slug;
    if (typeof slug !== "string" || !DOC_ID.test(slug) || !isData(slug)) return [404, { ok: false, reason: "missing" }];
    // What the file held before, kept unless it is what the reader's last edit made (kept by keepReaderData, maybe not yet);
    // not kept (the state folder not writable, the disk full), said in the answer's notes once it is written (Medium 1 of
    // Astra's review of 2026-12-12), never a reason to hold the edit back. The text after is kept later (keepReaderData); not
    // kept, said by the next edit's answer.
    const before = await webText(slug);
    const kept = before !== null && hashOf(before) !== readerWrote.get(slug) ? await dataHistoryOf().keepTold(slug, before, { kind: "write" }) : null;
    let answer = await dataOf()[how](slug, body);
    if (!answer.ok || answer.same) return [answer.reason === "missing" ? 404 : answer.reason === "body" ? 400 : answer.ok ? 200 : 409, answer];
    // The reader's last edit not kept as it was after (keepReaderData's `failed`): said now, once.
    const late = readerKept.get(slug)?.failed ?? null;
    if (late) delete readerKept.get(slug).failed;
    const notes = historyNotes(kept, late ? { error: late } : null);
    if (notes.length) answer = { ...answer, notes };
    dataOpened.add(slug);
    const after = await webText(slug);
    if (after !== null) readerWrote.set(slug, hashOf(after));
    keepReaderData(slug);
    await tell(slug);
    return [200, answer];
  }
  // POST /__gallery/folder/data-paste { slug, op } (MF-14; docs/folders.md "Pasting a block"): a block of a CSV's cells
  // pasted (folder-data.mjs paste), its versions and its pages as an edit's.
  function pasteData(body) {
    return editData(body, "paste");
  }
  // A picture of a plain page's 换图 (W5: docs/folders.md "An element or an area picked"), { slug, kind: "image", live: true,
  // name?, data }: of a page of Gallery's own origin alone (the live preview's host page: never the frame's), the picture's bytes alone (never a download, never the library's), a picture by its first bytes (keptName, as every upload),
  // UPLOAD_LIMITS.image at most. Kept as image-<12 hex of its SHA-256>.<extension> (the same picture once, never written again)
  // where the document's pictures go (./folder-attachments.mjs attachmentPlace: the folder's settings, an Obsidian vault's, else
  // assets/ beside it; a place out of the folder refused), through the ResourceResolver's check and the store's fence; answers
  // { ok, address (the <img src> the page names it by: relative to its folder, every part percent-encoded, addressFrom), path
  // (the folder's path of it), name }. Nothing written into the page: its write is the live preview's (webEditLive), sent after it, and
  // a picture whose write is refused stays where it was put (never taken away: another write may name it, the reader's again).
  // Refused for a page with a <base href> (`based`: an address relative to the page names another place there). One without
  // `live: true` refused (403 live: the old edit mode's, whose session it named, is gone).
  async function webUpload(body, request) {
    if (body.live !== true || body.session !== undefined) return failure(403, "live", "这张图不能在这里换");
    if (!request || typeof request.headers.origin !== "string" || !GALLERY_ORIGIN.test(request.headers.origin)) return failure(403, "origin", "这张图不能在这里换");
    if (typeof body.data !== "string" || body.url !== undefined || body.library !== undefined) return failure(400, "body", "没有要上传的图片");
    if (!(await webSettled(body.slug))) return failure(409, "unsure", "还在确认这个文件的格式，稍后再试");
    // The page as it is now (MF-11's review M3): one with a <base href> reads a picture's relative address from there, so the
    // address this would answer names no picture of its folder (its pictures' rows are refused, `based`, the write would be).
    const now = await webProjected(body.slug);
    if (!now.ok) return failure(409, now.reason, "这个网页现在不能在这里改");
    if (now.based) return failure(409, "based", "这个网页写了 <base>，相对地址不指向这个文件夹，这里不换图");
    const limit = UPLOAD_LIMITS.image;
    try {
      const bytes = Buffer.from(body.data, "base64");
      if (!bytes.length) throw refusal("没有要上传的图片", { reason: "body" });
      if (bytes.length > limit) throw refusal(said("图片太大（最多 {0} MB）", limit / 1024 / 1024), { reason: "size" });
      const name = keptName("image", createHash("sha256").update(bytes).digest("hex"), bytes, typeof body.name === "string" ? body.name.slice(0, 260) : "");
      const record = store.recordOf(body.slug);
      const place = attachmentPlace({ docPath: record.path, settings: folderSettingsIn(state), app: (await readObsidianApp(root)).app });
      if (!place) return failure(409, "outside", "设置里的附件位置在这个文件夹外面");
      const relative = place.dir ? `${place.dir}/${name}` : name;
      const target = path.join(root, ...relative.split("/"));
      const written = resourcePlace(body.slug, store.fileOf(body.slug));
      const asRef = () => resolveResource(written, referenceOf(path.relative(written.baseDir, target).split(path.sep).join("/")), PURPOSE.picture, diskFiles);
      const address = addressFrom(record.path, relative);
      // What the page's write would refuse (a picture's address out of the folder's root): never put there for it.
      if (!asRef().allowed || addressProblem("image", address, depthOf({ relativePath: record.path })) !== null) return failure(409, "outside", "设置里的附件位置在这个文件夹外面");
      if (!(await fs.stat(target).catch(() => null))) {
        await fs.mkdir(path.dirname(target), { recursive: true });
        if (!asRef().allowed) return failure(409, "outside", "设置里的附件位置在这个文件夹外面");
        await store.write(target, bytes);
        const put = await statAt(relative);
        if (put) webPut.set(relative, put);
      }
      named.delete(name.toLowerCase());
      return [200, { ok: true, address, path: relative, name }];
    } catch (error) {
      return [422, { ok: false, reason: error.reason ?? "write", ...saying(error) }];
    }
  }
  // The files a request of the folder's own holds while it runs (the DocumentService's coordinate: a bounded set, in one
  // order; 1c): a document's own request (a data file's edit, an upload, the rename of a new document's file by its first
  // title) that document; a change of the tree (a rename, a move, the trash, a restore, an undo of a move) the folder's tree
  // and the documents it may write: those under the entry it names, and every Markdown document of the folder (whose links a
  // move writes again). A data file's long copy, a plain page's restore, never held by a move of something else.
  const DOC_ROUTES = new Set(["/__gallery/folder/data-edit", "/__gallery/folder/data-paste", "/__gallery/folder/sheet-edit", "/__gallery/edit/upload", "/__gallery/workspace/look-save", "/__gallery/workspace/check-repair", "/__gallery/edit/unfurl"]);
  const TREE_ONLY = new Set(["/__gallery/folder/order", "/__gallery/folder/mkdir"]);
  function heldBy(pathname, body) {
    const slug = typeof body.slug === "string" && DOC_ID.test(body.slug) && store.recordOf(body.slug) ? body.slug : null;
    if (DOC_ROUTES.has(pathname)) return { files: slug ? [slug] : [], tree: false };
    if (TREE_ONLY.has(pathname)) return { files: [], tree: true };
    const docs = store.list();
    const under = slug ? (store.recordOf(slug)?.path ?? null) : typeof body.dir === "string" ? body.dir : null;
    const inside = (relative) => under !== null && (relative === under || (under === "" ? true : relativeKey(relative).startsWith(`${relativeKey(under)}/`)));
    return { files: docs.filter((doc) => doc.format === "markdown" || doc.format === "gallery-html" || inside(doc.path)).map((doc) => doc.id), tree: true };
  }
  async function own(request, response, pathname) {
    try {
      const checked = await edits.check(request, pathname === "/__gallery/folder/drop" ? DROP_BODY : pathname === "/__gallery/edit/upload" ? UPLOAD_BODY : pathname === "/__gallery/folder/data-paste" || pathname === "/__gallery/folder/sheet-edit" ? PASTE_BODY : pathname === "/__gallery/folder/text-edit" || pathname === "/__gallery/folder/web-edit" || pathname === "/__gallery/folder/source-edit" ? TEXT_BODY : undefined);
      if (checked.error) return sendJson(response, ...checked.error);
      return sendJson(response, ...(await ownAnswer(pathname, checked.body ?? {}, request)));
    } catch (error) {
      return sendJson(response, 500, { ok: false, reason: "write", message: error.message });
    }
  }
  // The answer of an own route (OWN) to `body`, its request checked: [status, answer]. The server itself asks it so of a folder it
  // opens a file of (the runtime's `answer`, below: no `request`).
  async function ownAnswer(pathname, body, request = null) {
    // An Excel workbook named by a route SHEET_ROUTES does not allow: refused before anything of it is read or held.
    const unwritten = refuseUnwritten(pathname, body);
    if (unwritten) return unwritten;
    // Its file on its way to another place (isAway): not now, never "missing"; its page sends it again a moment later.
    if (CONTENT_ROUTES.has(pathname) && typeof body?.slug === "string" && DOC_ID.test(body.slug) && isAway(body.slug)) return [409, { ok: false, reason: "busy" }];
    // Not queued: the text surface's edit and a plain page's are the DocumentService's commit(), which takes its file's queue
    // itself. The request (its Origin, checked: a plain page's live preview, of Gallery's own origin) is a plain page's edit's.
    if (!QUEUED.has(pathname)) return OWN[pathname](body, request);
    const { files: held, tree } = heldBy(pathname, body);
    // An upload is told its request (a plain page's: of a page of Gallery's own origin, webUpload); no other route is.
    const run = pathname === "/__gallery/edit/upload" ? () => upload(body, request) : () => OWN[pathname](body);
    return mount.coordinate(held, run, { extra: tree ? ["tree"] : [] });
  }

  // ---------- 导出 and 复制页面内容 of a Gallery document (2b; docs/folders.md "Exporting a Gallery document") ----------
  // What a Gallery document says of itself, as an export carries it: its header's title and icon, its head's description.
  const galleryInfo = (text) => {
    const header = headerFacts(text);
    const head = headOf(text);
    return { title: header.title || head.title || "", icon: header.icon, description: head.description || "" };
  };
  // POST /__gallery/folder/export-snapshot { slug }: what the offline file of Gallery document `slug` embeds of the cards' facts
  // (exportSnapshot: this folder's documents alone, no file id), for gallery export <file.html> while a
  // server runs (src/cli/gallery-file.mjs: the command never reads the folder's documents itself then).
  async function snapshotRoute({ slug } = {}) {
    if (!DOC_ID.test(slug) || !known(slug) || !isGallery(slug)) return failure(404, "missing", "找不到这份文档");
    try {
      return [200, { ok: true, snapshot: await exportSnapshot(slug) }];
    } catch (error) {
      if (error?.reason === "leak") return [409, { ok: false, reason: "leak", message: error.message }];
      throw error;
    }
  }
  // POST /__gallery/folder/export-chips { slug }: what the page blocks of Gallery document `slug` name now (exportChips), for gallery
  // export <file.html> while a server runs (src/cli/gallery-file.mjs exportChipsOf: their targets read by the server's library).
  async function chipsRoute({ slug } = {}) {
    if (!DOC_ID.test(slug) || !known(slug) || !isGallery(slug)) return failure(404, "missing", "找不到这份文档");
    return [200, { ok: true, chips: await exportChips(slug) }];
  }
  // A request of the workbench's transfer routes, refused: [status, body] in the UI's words (said()).
  const transferFailure = (status, reason, message) => [status, { ok: false, reason, ...saying(message) }];
  // POST /__gallery/transfer/export { slug, options }: the document's export as the workbench's 导出 asks for it (an offline
  // HTML file, a PDF, Markdown, Word: ./gallery-export.mjs, nothing written of its file), the file itself in the answer (its name in
  // X-File-Name, percent-encoded), downloaded by the workbench. Markdown uses its original text, rendered view or Word reader. A document of another format: 404 (no export of it here yet).
  async function transferExport(request, response) {
    if (request.method !== "POST") return sendJson(response, 405, { ok: false, reason: "method" });
    const checked = await edits.check(request);
    if (checked.error) return sendJson(response, ...checked.error);
    const { slug, options } = checked.body ?? {};
    if (known(slug) && !isGallery(slug)) {
      if (store.recordOf(slug)?.format !== "markdown") return sendJson(response, ...transferFailure(404, "missing", "找不到这份文档"));
      if (!validOptions(options)) return sendJson(response, ...transferFailure(400, "options", "导出选项不对"));
      if (options.format === "docx") {
        if (options.subpages === true && (await sendTree(response, slug, options))) return;
        return richRoutes().word(response, slug, options);
      }
      const refused = await richRoutes().rawRefusal(slug, store.fileOf(slug));
      if (refused) return sendJson(response, ...refused);
      if (await sendTree(response, slug, options)) return;
      return sendJson(response, ...transferFailure(404, "missing", "找不到这份文档"));
    }
    if (!known(slug) || !isGallery(slug)) return sendJson(response, ...transferFailure(404, "missing", "找不到这份文档"));
    if (!validOptions({ ...(options ?? {}), subpages: false, folders: false })) return sendJson(response, ...transferFailure(400, "options", "导出选项不对"));
    // 包含子页面 (docs/folders.md "Subpages"): the page with what its subpages' folder holds, one zip; a page with none there, alone.
    if (options.subpages === true && (await sendTree(response, slug, options))) return;
    const file = store.fileOf(slug);
    const read = file && (await textOf(slug));
    if (!read || read.problem) return sendJson(response, ...transferFailure(404, "missing", "找不到这份文档"));
    const info = galleryInfo(read.text);
    try {
      const { name, type, data } = await exportGalleryFile({
        place: resourcePlace(slug, file), options, info, look: lookOfDoc(await metaOf([slug]), slug, read.text), directory: state,
        // Its page blocks' words their targets' titles now (5a-O), as its page draws them.
        chips: await exportChips(slug, read.text).catch(() => null),
        // What its blocks read of the documents (the cards), where one does: of this folder's documents alone, no file id (one
        // that would hold one embeds nothing, said in the log).
        workspace: () => exportSnapshot(slug, read.text).catch((error) => {
          if (error?.reason === "leak") logger.warn?.(`[gallery] the export of ${slug} embeds no cards' facts: ${error.message}`);
          throw error;
        }),
        pictures: options.format === "html" ? encodePictures : null, readings: (source, said) => runJob("readings", { source, ...said }),
      });
      response.writeHead(200, { "Content-Type": type, "Content-Length": data.length, "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`, "X-File-Name": encodeURIComponent(name), "Cache-Control": "no-store" });
      return response.end(data);
    } catch (error) {
      if (error.reason === "check") {
        const title = info.title || untitledOf(slug) || "";
        const message = error.failures?.length > 1
          ? said("「{0}」没有通过导出前的检查，没有生成文件：{1}（共 {2} 处：可以让 Agent 检查这份文档，列出全部并修好）", title, error.failures[0], error.failures.length)
          : said("「{0}」没有通过导出前的检查，没有生成文件：{1}", title, error.failures?.[0] ?? error.message);
        return sendJson(response, 422, { ok: false, reason: "check", ...saying(message) });
      }
      logger.warn?.(`[gallery] ${root}: export failed: ${error.message}`);
      return sendJson(response, ...transferFailure(error.reason === "browser" || error.reason === "time" ? 422 : 500, error.reason ?? "export", error)); // (time: a Word file's conversion past its time, ../transfer/rich/word.mjs)
    }
  }
  // 导出 with 包含子页面 (./subpages-export.mjs; docs/folders.md "Subpages"): the zip of page `slug` with its subpages sent, true; false
  // for a page with none there (its export the page alone, as without), nothing sent. Refused as an export is: 422 "check" naming the
  // page that failed what every export needs, 422 "many" or "large" past what the zip holds, "unreadable" for a document of it its export
  // cannot read, "costly" or "encoding" for a Markdown page Word cannot read (nothing made).
  async function sendTree(response, slug, options) {
    try {
      const made = await exportTree(slug, options);
      if (!made) return false;
      sendFile(response, made);
    } catch (error) {
      if (error.reason === "check") {
        const failed = error.slug && known(error.slug) ? error.slug : slug;
        const read = isGallery(failed) ? await textOf(failed).catch(() => null) : null;
        const title = (read?.text && galleryInfo(read.text).title) || untitledOf(failed) || "";
        const message = error.failures?.length > 1
          ? said("「{0}」没有通过导出前的检查，没有生成文件：{1}（共 {2} 处：可以让 Agent 检查这份文档，列出全部并修好）", title, error.failures[0], error.failures.length)
          : said("「{0}」没有通过导出前的检查，没有生成文件：{1}", title, error.failures?.[0] ?? error.message);
        sendJson(response, 422, { ok: false, reason: "check", ...saying(message) });
      } else if (["many", "large", "missing", "unreadable", "costly", "encoding"].includes(error.reason)) sendJson(response, ...transferFailure(error.reason === "missing" ? 404 : 422, error.reason, error));
      else {
        logger.warn?.(`[gallery] ${root}: export with subpages failed: ${error.message}`);
        sendJson(response, ...transferFailure(error.reason === "browser" || error.reason === "time" ? 422 : 500, error.reason ?? "export", error));
      }
    }
    return true;
  }
  // An export's file sent: its name in X-File-Name, percent-encoded.
  const sendFile = (response, { name, type, data }) => {
    response.writeHead(200, { "Content-Type": type, "Content-Length": data.length, "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`, "X-File-Name": encodeURIComponent(name), "Cache-Control": "no-store" });
    response.end(data);
  };
  // The export with subpages of page `slug` (./subpages-export.mjs): { name, type, data }, or null for a page with none there; the
  // offline files' pictures made as light as their pages need (encodePictures), as the route's export of one page makes them.
  let subpagesTree = null;
  async function exportTree(slug, options) {
    if (options.subpages && !scanned) await ready;
    subpagesTree ??= subpagesExport({
      root, store, nameKey,
      pageFolder: (docId) => lifecycle.pageFolder(side(), docId),
      // The format the column shows a document as (an .html looked at first: an Agent's Gallery document not opened yet), or null
      // where it lists none of it (unlistedOf: 文件夹设置's 显示的格式, and one opened by its path where the column passes over, a dot
      // folder, node_modules, what .gitignore names).
      listed: async (docId) => {
        if (store.recordOf(docId)?.format === "web-html") await detectOpened(docId).catch(() => {});
        const record = store.recordOf(docId);
        if (!record || record.gone || unlistedOf(docId, record)) return null;
        return listedAt(record.path, record.format) ? shownFormat(docId, record.format) : null;
      },
      // The format a document is shown as, listed or not (the page itself: one opened by its path, .gitignore naming it), or null.
      shownAs: async (docId) => {
        if (store.recordOf(docId)?.format === "web-html") await detectOpened(docId).catch(() => {});
        const record = store.recordOf(docId);
        return record && !record.gone ? shownFormat(docId, record.format) : null;
      },
      // Whether the column passes over path `relative` (a folder's or a file's): its rules (a dot name, node_modules, what .gitignore or
      // the folder's settings leave out), and a folder of an old Gallery document or of a workspace (a gallery.json), whole.
      passedOver: async (relative, folder) => {
        if (rules.check(relative, folder)) return true;
        if (!folder) return false;
        const target = path.join(root, ...relative.split("/"));
        if (LEGACY_PAIRS.some(([html]) => { const at = store.idOf(path.join(target, html)); return at ? store.recordOf(at)?.format === "gallery-legacy" : false; })) return true;
        return Boolean(await fs.lstat(path.join(target, "gallery.json")).catch(() => null));
      },
      isLegacy: (docId) => isLegacy(docId),
      titleOf: (docId) => untitledOf(docId) || "",
      dialect: () => linkingDialect(),
      wikiPicture: async (docId, name) => (await pictureOf(docId, name, true))?.path ?? null,
      // The picture at `relative` (posix, from the root) as Markdown file `docId`'s page shows it (pictureOf: its path from the file's
      // folder by the resolver's rules, a secret's folder, Gallery's own data, a link out of the root none): its real path, or null.
      pictureAt: async (docId, relative) => {
        const file = store.fileOf(docId);
        if (!file) return null;
        const place = resourcePlace(docId, file);
        const ref = referenceOf(path.relative(place.baseDir, path.join(root, ...relative.split("/"))).split(path.sep).join("/"));
        return (await pictureOf(docId, ref, false).catch(() => null))?.path ?? null;
      },
      // A Gallery document as its export reads it (transferExport's parts), and where each of its links to a document leads in this
      // folder (the library's resolve, as 复制页面内容 reads them: a page block by its target too).
      galleryPage: async (docId) => {
        const file = store.fileOf(docId);
        const read = file && (await textOf(docId).catch(() => null));
        if (!read || read.problem) return null;
        const rendered = store.recordOf(docId)?.format === "markdown" ? (await viewOf(docId, read)).text : undefined;
        const html = rendered ?? read.text;
        const targets = new Map();
        for (const link of documentLinksOf(html)) {
          if (targets.has(linkKey(link))) continue;
          const [status, answer] = await resolve(docId, { href: link.href, target: link.target }).catch(() => [500, null]);
          targets.set(linkKey(link), status === 200 && answer?.kind === "doc" && answer.doc?.id && (!answer.folder || answer.folder === id) ? answer.doc.id : null);
        }
        const info = galleryInfo(html);
        const place = resourcePlace(docId, file);
        const look = lookOfDoc(await metaOf([docId]), docId, html);
        if (rendered !== undefined) return { place, rendered, info, look, targets };
        return {
          place, info, look, targets,
          chips: await exportChips(docId, read.text).catch(() => null),
          workspace: () => exportSnapshot(docId, read.text).catch((error) => {
            if (error?.reason === "leak") logger.warn?.(`[gallery] the export of ${docId} embeds no cards' facts: ${error.message}`);
            throw error;
          }),
        };
      },
      markdownWord: async (docId, { files }) => {
        const { made, refused } = await richRoutes().wordOf(docId, { files });
        if (refused) throw refusal(refused[1].message ?? "", { reason: refused[1].reason });
        return made;
      },
    });
    const pictures = options.format === "html" ? encodePictures : null;
    return subpagesTree.exportTree(slug, options, { directory: state, pictures, readings: (source, said) => runJob("readings", { source, ...said }) });
  }
  // POST /__gallery/transfer/markdown { slug }: 复制页面内容, the page as Markdown as its pages see it (the engine's text, its
  // hint line off), no chart pictures; its pictures linked where the folder serves them, its other files as it writes them. Its
  // links between documents as 0.4.3's workspace copied them (its transfer service's pageMarkdown, gone with it in 5a-G; 5a-O): a page block's words
  // its target's title now (chipPlaces, as its page draws it), each link to a document or to a block of its own the address that
  // opens it from another program (addressOfLink), one to a document there is none of its words alone.
  async function transferMarkdown(request, response) {
    if (request.method !== "POST") return sendJson(response, 405, { ok: false, reason: "method" });
    const checked = await edits.check(request);
    if (checked.error) return sendJson(response, ...checked.error);
    const { slug } = checked.body ?? {};
    // Copy Markdown directly: a conversion through HTML would lose the file's syntax.
    if (known(slug) && store.recordOf(slug)?.format === "markdown") {
      const read = await textOf(slug);
      if (!read || read.problem) return sendJson(response, ...transferFailure(404, "missing", "找不到这份文档"));
      return sendJson(response, 200, { ok: true, text: read.text });
    }
    if (!known(slug) || !isGallery(slug)) return sendJson(response, ...transferFailure(404, "missing", "找不到这份文档"));
    const source = (await galleryEdits.readTaken(slug, { wait: 0 }))?.text ?? null;
    const file = store.fileOf(slug);
    if (source === null || !file) return sendJson(response, ...transferFailure(404, "missing", "找不到这份文档"));
    const origin = `http://${request.headers.host}`;
    const drawn = drawPageChips(withoutDraftNote(source), { targetOf: linkTargets(resourcePlace(slug, file), await chipPlaces(slug, source)), mode: "words" });
    const links = addressedLinksOf(drawn);
    const folders = links.length ? libraryOf().folderIds?.() ?? [] : [];
    const conflicts = links.length ? libraryOf().pageAddresses?.(folders)?.conflicts : undefined;
    const shown = withLinksWritten(drawn, (await Promise.all(links.map(async (link) => ({ link, to: await addressOfLink(origin, slug, link, folders, conflicts) })))).filter(({ to }) => to !== undefined));
    const { text, files: linked } = await runJob("markdown", { source: shown, title: galleryInfo(shown).title || untitledOf(slug) || "", pictures: false, place: resourcePlace(slug, file) });
    const out = text.replace(/\u0000F(\d+)\u0000/g, (_, index) => {
      const { src, kind } = linked[Number(index)];
      return kind === "image" ? encodeURI(`${origin}${base}${folderPictureUrl(slug, src)}`) : src;
    });
    return sendJson(response, 200, { ok: true, text: out });
  }

  // The address that opens what link `link` of document `docId` leads to from another program on this server (addressedLinksOf's:
  // its href, its page block's target, the block of its own it names): a document’s address, shortened where possible, with its
  // file name and page id[/<block id>] (shared/page-links.mjs, as the workbench and the page write one:
  // src/editor/page/links/pages.mjs), the block a Gallery document's link names kept as 0.4.3 kept it (there or not, the workbench
  // says so as it opens it); null for one that leads to no document there is (resolve's 404: missing, out of the folders; 409: one of
  // several; its words alone, as the old copy wrote a link to a document not in the workspace); undefined for one that is no link
  // to a document (resolve's other kinds: left as written).
  async function addressOfLink(origin, docId, { href, target, block }, folders, conflicts) {
    const named = (project, doc, part) => {
      const link = projectLink(project, { slug: doc.id, name: path.posix.basename(String(doc.path ?? "")) || null });
      return `${origin}/#${shortFolderLink(link, folders, conflicts, doc.id)}${part ? `/${part}` : ""}`;
    };
    const local = (doc) => ({ id: doc, path: store.recordOf(doc)?.path });
    if (block) return named(id, local(docId), block);
    const [status, answer] = await resolve(docId, { href, target }).catch(() => [500, null]);
    if (status !== 200) return null;
    if (answer?.kind !== "doc" || !answer.doc?.id) return undefined;
    const fragment = decodedFragment(href);
    const part = answer.block === "top" ? null : answer.block ?? (fragment && isGalleryAt(answer) ? fragment : null);
    return answer.folder && answer.folder !== id ? named(answer.folder, answer.doc, part) : named(id, local(answer.doc.id), part);
  }
  // A link's #fragment, decoded (its block id), or "".
  const decodedFragment = (href) => {
    const at = String(href).indexOf("#");
    if (at < 0) return "";
    try {
      return decodeURIComponent(href.slice(at + 1));
    } catch {
      return href.slice(at + 1);
    }
  };
  // Whether resolve's answer is a Gallery document (its fragment a block id: never a Markdown heading's anchor), one not opened yet too.
  const isGalleryAt = (answer) => (answer.folder && answer.folder !== id ? answer.doc.format === "gallery-html" : galleryAt(answer.doc.id));

  // One block of document `slug` as its page shows it, a PNG twice its size (下载为图片's, and a chart of a selection copied as rich
  // text: ./folder-rich.mjs): the block `target` ({ kind, index, hash, version, card }) found in the text its pages see (`taken`: readTaken's)
  // and marked (markedBlock), null where it is not there as named (it changed since); the page drawn as 演示视图's is and given the
  // server's browser at the address the document's page has (below), in the theme, at the width and height, the block's width and with
  // the reading (`state`) asked; with `body`, a card's of what it draws alone (a selection's chart: its title and caption the copy's
  // words). Throws as blockPicture does.
  async function pictureOfBlock(slug, taken, target, { request, theme = "light", width = 1200, height = 900, blockWidth = null, state: reading = [], body: drawn = false }) {
    const marked = markedBlock(taken.text, target, taken.version);
    if (marked === null) return null;
    // A Gallery document's with its file id on its main, as its page has it (frozenPage's withFileId, 5a-O): the kit reads the
    // reader's state (a database's view, a Sheet's tab: the page sent it) under that key, never its Native ID's.
    const shown = await frozenPage(slug, marked);
    await door.ready(request);
    const { body, policy } = door.fresh(shown, request, { base, remoteImages: settings.remoteImages });
    // Answered once by this server at the page's address, to the key the picture's browser is given as it goes there
    // (./picture-pages.mjs, ./projects.mjs): from 127.0.0.1, so that its charts' frames are this computer's page's.
    const pathname = `${base}/generated/${slug}.html`;
    return blockPicture({ address: `http://${request.headers.host}${pathname}`, pageKey: () => picturePages.issue({ host: request.headers.host, path: pathname, body, policy }), selector: `[${PICTURE_MARK}]`, theme, width, height, blockWidth, state: reading, body: drawn });
  }
  // 复制为富文本 (./folder-rich.mjs), made when first asked.
  let richRoute = null;
  const richRoutes = () => (richRoute ??= createRichRoute({
    check: (asked, limit) => edits.check(asked, limit), sendJson, failure: transferFailure, known, isGallery, engineOf, markdownRaw, viewOptions, resourcePlace, pictureOf, pictureOfBlock,
    recordOf: (slug) => store.recordOf(slug), fileOf: (slug) => store.fileOf(slug),
    titleOf: (slug) => untitledOf(slug) || "",
    // Its page blocks' words their targets' titles now, as its page draws them (复制页面内容's way).
    pageSource: async (slug, file, source) => drawPageChips(withoutDraftNote(source), { targetOf: linkTargets(resourcePlace(slug, file), await chipPlaces(slug, source)), mode: "words" }),
    chartsPage: async (slug, file, source) => galleryChartsPage({ place: resourcePlace(slug, file), look: lookOfDoc(await metaOf([slug]), slug, source), directory: state, workspace: () => exportSnapshot(slug, source) }),
    warn: (message) => logger.warn?.(`[gallery] ${root}: ${message}`),
  }));
  const transferRich = (request, response) => richRoutes().rich(request, response);

  // POST /__gallery/transfer/picture { slug, version, kind, index, hash, card, label, theme, width, height, blockWidth, state }: 下载为图片
  // (the block menu's, src/editor/page/block-picture.mjs) of a block of a Gallery or Markdown document, as a workspace's
  // was (its transfer service's pictureFile, gone with it in 5a-G; 5a-J): checked as the edit service checks a POST (the Host, the Origin, the token, a
  // JSON body); the block found in the text its pages see (its engine's readTaken, into which the page saved what waited) and
  // marked (../transfer/picture.mjs: by its place among its kind at the version the page knows, else by its hash), the page a
  // reader sees of that text drawn as 演示视图's is (frozenPage: no editor, no live script) and given the server's browser by
  // the trusted door (its nonce and policy) at the address the document's page has, the block taken at the reader's width, in
  // their theme, with their reading (`state`, the keys and values the page sent). Nothing written. The PNG in the answer.
  const STATE_MOST = 200;
  const readingState = (value) => (Array.isArray(value) ? value.filter((entry) => Array.isArray(entry) && entry.length === 2 && entry.every((part) => typeof part === "string")).slice(0, STATE_MOST) : []);
  const within = (value, least, most, fallback) => (Number.isFinite(value) ? Math.min(most, Math.max(least, Math.round(value))) : fallback);
  async function transferPicture(request, response) {
    if (request.method !== "POST") return sendJson(response, 405, { ok: false, reason: "method" });
    const checked = await edits.check(request);
    if (checked.error) return sendJson(response, ...checked.error);
    const { slug, version = null, kind, index, hash = null, card = false, label = "", theme, width, height, blockWidth = null, state: reading } = checked.body ?? {};
    const pictured = typeof slug === "string" && DOC_ID.test(slug) && known(slug) && (isGallery(slug) || store.recordOf(slug)?.format === "markdown");
    if (!pictured) return sendJson(response, ...transferFailure(404, "missing", "找不到这份文档"));
    if (typeof kind !== "string" || !Number.isInteger(index) || index < 0) return sendJson(response, ...transferFailure(400, "target", "找不到要生成图片的块"));
    if (!findBrowser()) return sendJson(response, ...transferFailure(422, "browser", "电脑上没有 Chrome 或 Edge，生成图片要用其中一个"));
    const taken = await engineOf(slug).readTaken(slug, { wait: 0 }).catch(() => null);
    if (!taken || typeof taken.text !== "string") return sendJson(response, ...transferFailure(404, "missing", "找不到这份文档"));
    let data;
    try {
      data = await pictureOfBlock(slug, taken, { kind, index, hash: typeof hash === "string" ? hash : null, version: typeof version === "string" ? version : null, card: card === true }, {
        request,
        theme: theme === "dark" ? "dark" : "light",
        width: within(width, 320, 4000, 1200),
        height: within(height, 200, 4000, 900),
        blockWidth: Number.isFinite(blockWidth) && blockWidth > 0 ? blockWidth : null,
        state: readingState(reading),
      });
    } catch (error) {
      if (error.reason === "hidden") return sendJson(response, ...transferFailure(422, "hidden", "这一块现在没有显示出来"));
      logger.warn?.(`[gallery] ${root}: a block's picture failed: ${error.message}`);
      return sendJson(response, ...transferFailure(500, "picture", error.message));
    }
    if (data === null) return sendJson(response, ...transferFailure(409, "changed", "这一块刚被改过，等页面更新后再试一次"));
    // "<the document's title>-<the block's title or caption, else its name>.png", as a file name takes it.
    const words = typeof label === "string" ? label.replace(/\s+/g, " ").trim().slice(0, 100) : "";
    const title = (isGallery(slug) ? galleryInfo(withoutDraftNote(taken.text)).title : "") || untitledOf(slug) || "";
    const name = `${safeName(words ? `${title}-${words}` : title)}.png`;
    response.writeHead(200, { "Content-Type": "image/png", "Content-Length": data.length, "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`, "X-File-Name": encodeURIComponent(name), "Cache-Control": "no-store" });
    return response.end(data);
  }

  // POST /__gallery/edit/history (历史版本, checked as the edit service checks it: the Host, the Origin, the token, a JSON
  // body): a plain page's (stage P5) answered by its own history (folder-web.mjs: the file's text, its lines), a Markdown
  // document's by the edit service's (historyAction, in its queue for a restore), as before.
  // A restore or its undo sent with an id (`request`), of a plain page or a data file: the DocumentService's receipts (by the
  // file's id, in its receipts folder), the same answer when sent again, a refusal with other contents; `run` otherwise.
  const deduped = (body, run) => async () => {
    const id = (body.action === "restore" || body.action === "undo") && typeof body.request === "string" && /^[a-z0-9]{8,40}$/.test(body.request) ? body.request : null;
    if (!id) return run();
    const digest = hashOf(JSON.stringify([body.action, body.version ?? null, body.undo ?? null]));
    const directory = states.for(body.slug).receipts;
    const kept = await mount.answered(body.slug, id, digest, directory);
    if (kept) return kept.again ? [200, kept.again] : [409, kept.refused];
    const [status, answer] = await run();
    if (status === 200 && answer?.ok) mount.keep(body.slug, id, digest, answer, directory);
    return [status, answer];
  };
  // The history's answer to `body` ([status, answer]): the route's below, and a command's with no server (3d: the light mount's
  // runtime, src/server/file-mount.mjs, asked the same).
  async function historyAnswer(body) {
    // A plain text file that edits (MF-3: a .txt or .log; MF-8: a YAML; it edits up to 20 MB): its own text's versions, as a data
    // file's (one larger than TEXT_HISTORY_LIMIT, 2 MB, keeps none: `large`), in its file's queue (a restore never written while a commit of its page writes it). One read
    // only (JSON) keeps none, nor is restored.
    if (typeof body.slug === "string" && DOC_ID.test(body.slug) && textEdits(body.slug)) {
      return mount.queue(body.slug, deduped(body, async () => {
        const [status, answer] = await textDocs().history().action(body);
        if (body.action === "versions" && answer.ok) {
          const got = await fs.stat(store.fileOf(body.slug) ?? "").catch(() => null);
          if (got && got.size > TEXT_HISTORY_LIMIT) answer.large = true;
          else if (!answer.versions.length && (await textOf(body.slug))?.problem === "encoding") answer.encoding = true;
        }
        return [status, answer];
      }));
    }
    // An Excel workbook keeps no versions (none is restored: nothing writes it).
    if (typeof body.slug === "string" && DOC_ID.test(body.slug) && isSheet(body.slug)) return [404, { ok: false, reason: "history", ...saying("这种文件不保留历史版本") }];
    const text = refuseText(body.slug);
    if (text) return text;
    // A plain page's (stage P5): in its file's queue of the DocumentService (1c), as a commit's, a restore written by it (a
    // restore sent with an id answered from its receipt when sent again: deduped).
    if (typeof body.slug === "string" && DOC_ID.test(body.slug) && isWeb(body.slug)) return mount.queue(body.slug, deduped(body, () => webHistoryOf().action(body)));
    // A data file's (stage P7): its own text's, as a plain page's; one larger than 2 MB keeps none (`large`: 历史版本 says so).
    // In the file's queue its edits run in (data-edit holds it): a restore never writes the file while an edit splices it.
    if (typeof body.slug === "string" && DOC_ID.test(body.slug) && isData(body.slug)) {
      return mount.queue(body.slug, deduped(body, async () => {
        const [status, answer] = await dataHistoryOf().action(body);
        if (body.action === "versions" && answer.ok) {
          const got = await fs.stat(store.fileOf(body.slug) ?? "").catch(() => null);
          if (got && got.size > FOLDER_READ_LIMIT) answer.large = true;
          else if (!answer.versions.length && (await textOf(body.slug))?.problem === "encoding") answer.encoding = true;
        }
        return [status, answer];
      }));
    }
    return engineOf(body.slug).historyAction(body);
  }
  async function history(request, response) {
    const checked = await edits.check(request);
    if (checked.error) return sendJson(response, ...checked.error);
    const body = checked.body ?? {};
    if (body.workspace !== undefined && (typeof body.workspace !== "string" || path.resolve(body.workspace) !== path.resolve(state))) return sendJson(response, 409, { ok: false, reason: "elsewhere", message: "这个预览服务器管的是另一个目录的文档" });
    try {
      return sendJson(response, ...(await historyAnswer(body)));
    } catch (error) {
      return sendJson(response, 500, { ok: false, reason: "write", message: error.message });
    }
  }

  // ---------- 0.5.2 双链: the link menu, the peek, the backlinks (docs/folders.md "Links, peeks and backlinks") ----------
  // The vault's app.json as it applies to the folder (readObsidianApp), read again only once its size or time changed; null: no vault.
  let appKept = null; // { file (from the root: a vault above's ../.obsidian/app.json), key, app }
  const appStamp = async (file) => {
    const stat = await fs.stat(path.join(root, file)).catch(() => null);
    return stat ? `${stat.size} ${stat.mtimeMs}` : "none";
  };
  async function obsidianAppNow() {
    if (appKept && (await appStamp(appKept.file)) === appKept.key) return appKept.app;
    const read = await readObsidianApp(root).catch(() => ({ app: null }));
    const file = read.file ?? ".obsidian/app.json";
    appKept = { file, key: await appStamp(file), app: read.app ?? null };
    return appKept.app;
  }
  // What the three modules are made with (each the runtime's own, none changed for them; a module that needs more adds it here).
  // `store` and `docNames` are read as they are now (the store opens after this is made; the names table kept up as asked).
  const linkDeps = Object.freeze({
    id, root, ready, single, loose: looseOne, logger, files,
    closed: () => closed,
    scanned: () => scanned,
    unread: () => unreadSaid(),
    get store() { return store; },
    get docNames() { ensureIndex(); return docNames; },
    dialect: () => dialect,
    inner: () => innerOfVault(),
    obsidianApp: () => obsidianAppNow(),
    known: (docId) => known(docId),
    factsOf: (docId, meta) => factsOf(docId, meta),
    metaOf: (ids) => metaOf(ids),
    describe: (docId) => describe(docId),
    headerOf: (docId) => headerOf(docId),
    isGallery: (docId) => isGallery(docId),
    referableFormat: (docId, format) => referableFormat(docId, format),
    shows: (docId) => api.shows(docId),
    attachmentsOf: (relative) => attachmentsOf(relative),
    listedPath: (relative, format) => listedPath(relative, format),
    textOf: (docId, options) => textOf(docId, options),
    viewOf: (docId, read) => viewOf(docId, read),
    nativeOfDoc: (docId, file) => nativeOfDoc(docId, file),
    resolve: (from, query) => resolve(from, query),
    resourcePlace: (docId, file) => resourcePlace(docId, file),
    hrefFor: (from, doc, options) => libraryOf().session().hrefFor(from, doc, options),
    names: (words, options) => api.names(words, options),
    get embeds() { return embeds; },
    missingOf: (docId, links) => missingOf(docId, links),
    filesNamed: (name) => filesCalled(name), // the backlinks' check of a file a wikilink names by its name alone, as resolve finds it
    library: () => libraryOf(),
    running: () => libraryOf().running?.() ?? [],
    cache: (name) => states.cache(name),
  });
  linkMenu = createLinkMenu(linkDeps);
  peek = createPeek(linkDeps);
  backlinks = createBacklinks(linkDeps);
  // Which notes name a file made ready behind everything else, once: when 「N 个引用」 of an open page has gone through the folder too.
  let mentionsPrepared = false;
  function prepareMentions() {
    if (mentionsPrepared || closed || !store) return;
    mentionsPrepared = true;
    void mentioned.prepare(store.list({ light: true }).filter(({ format }) => format === "markdown" || format === "gallery-html" || format === "web-html"));
  }
  // GET of LINK_ROUTES: refused as a read of one document is (sheetGet, source-raw: another site's or another port's page, an Origin
  // not this server's), then answered by its module's routes[name](query, { params, signal }): `query` the first value of each
  // parameter, `params` all of them, `signal` aborted once the page went away; [status, body], 404 `route` for a name it has none of.
  // A page's asks name the document they come from (`from`, this folder's: "@"'s rule, 404 otherwise); the backlinks' a document
  // (`doc`) or a file of no record (`path`, from the root), one of them.
  async function linkAnswer(pathname, request, response, params) {
    if (request.method !== "GET") return [405, { ok: false, reason: "method" }];
    const site = request.headers["sec-fetch-site"];
    const origin = request.headers.origin;
    if ((site !== undefined && site !== "same-origin" && site !== "none") || (origin !== undefined && origin !== `http://${request.headers.host}`)) return [403, { ok: false, reason: "origin" }];
    if ([...params].length > 64 || [...params.values()].some((value) => value.length > 4000)) return [400, { ok: false, reason: "query" }];
    const name = pathname.slice("/__gallery/folder/".length);
    if (name === "backlinks") {
      const [doc, at] = [params.get("doc"), params.get("path")];
      // A path from the root: on Windows no ":" either (goodDir lets C:/… through, a drive's own path; a.md:x is a stream of a file).
      const relative = Boolean(at) && !at.includes("\0") && goodDir(at) && !((store?.platform ?? process.platform) === "win32" && at.includes(":"));
      if ((doc === null) === (at === null) || (doc !== null && !DOC_ID.test(doc)) || (at !== null && !relative)) return [400, { ok: false, reason: "query" }];
    } else if (!known(params.get("from"))) return [404, { ok: false, reason: "missing" }];
    const route = { menu: linkMenu, peek, backlinks }[LINK_ROUTES.get(pathname)]?.routes?.[name];
    if (typeof route !== "function") return [404, { ok: false, reason: "route" }];
    const gone = new AbortController();
    response.on("close", () => { if (!response.writableEnded) gone.abort(); });
    const query = Object.freeze(Object.fromEntries([...new Set(params.keys())].map((key) => [key, params.get(key)])));
    try {
      const answer = await route(query, { params, signal: gone.signal });
      if (name === "backlinks" && answer[1]?.pending === false) prepareMentions();
      return answer;
    } catch (error) {
      logger.warn?.(`[gallery] ${root}: ${pathname} not answered: ${error.message}`);
      return [500, { ok: false, reason: "read" }];
    }
  }

  async function handle(request, response, next) {
    try {
      if (!hostAllowed(request)) return sendJson(response, 403, { ok: false, reason: "host" });
      if (opaqueOrigin(request.headers)) return sendJson(response, 403, { ok: false, reason: "origin" }); // a sandboxed frame's, a file: page's (./request-guard.mjs)
      deferPageCollection();
      const url = new URL(request.url || "/", "http://localhost");
      const pathname = decodeURI(url.pathname);
      if (request.method !== "GET" && request.method !== "HEAD" && !EDIT_ROUTES.has(pathname) && !OWN_ROUTES.has(pathname) && !TRANSFER_ROUTES.has(pathname) && !PAGE_POSTS.has(pathname) && !(pathname === LIBRARY_ROUTE && request.method === "POST")) return sendJson(response, 405, { ok: false, reason: "method" });
      // A5: the source view's raw bytes (./folder-source.mjs).
      if (pathname === "/__gallery/folder/source-raw") {
        if (request.method !== "GET" && request.method !== "HEAD") return sendJson(response, 405, { ok: false, reason: "method" });
        await opened;
        return sourceDocs().raw(request, response, url, { sendJson, isText });
      }
      if (pathname === "/__gallery/events") {
        if (request.method !== "GET") return sendJson(response, 405, { ok: false, reason: "method" }); // a HEAD held open for nothing
        response.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
        response.write("retry: 3000\n\n");
        // A source page's stream (A5): its own, none of the document's listeners (./folder-source.mjs listen); told of its 批注 as
        // theirs are (md-notes-source: ./folder-notes.mjs listen, "notes <version>").
        if (SOURCE_FACES.includes(url.searchParams.get("view"))) {
          await opened;
          folderNotes.listen(url.searchParams.get("slug"), request, response);
          const slug = url.searchParams.get("slug");
          watchOpen(slug); // 0.5.2 (Linux): its folder watched, read or not
          if (known(slug) && sourceDocs().faceOf(slug)) greetTextView(slug, response);
          return sourceDocs().listen(slug, request, response);
        }
        const listener = { slug: url.searchParams.get("slug"), response, sheetView: url.searchParams.get("sheetView") };
        listeners.add(listener);
        // A page kept out of sight shown again (docs/folders.md "Kept pages"): it listens for itself from here on. One that moved since it
        // was asked about, or whose rest is not known any more, is told to be shown anew ("again").
        const rest = url.searchParams.get("rest");
        if (rest !== null && !resting.take(rest, listener.slug)) response.write("data: again\n\n");
        if (listener.slug) {
          clearTimeout(scansLeft.get(listener.slug));
          scansLeft.delete(listener.slug);
        }
        request.on("close", () => {
          listeners.delete(listener);
          if (listener.slug && sheetDocs) sheetDocs.left(listener.slug, listener.sheetView); // a workbook's sheet no page shows: its read stopped
          syncExplicitWatch(); // A3: a file opened by its path, no longer watched once no page of it listens
          folderNotes.watch(); // its 批注 file no longer looked at once no page of it listens
          picturesLeft(listener.slug); // the pictures it asked about, the folders watched for them
          scanLeft(listener.slug, true);
        });
        await opened;
        if (listener.slug && isText(listener.slug)) greetTextView(listener.slug, response);
        if (listener.slug && isJson(listener.slug)) greetJsonView(listener.slug, response);
        if (listener.slug && isSheet(listener.slug)) sheetsOf().joined(listener.slug, listener.sheetView);
        syncExplicitWatch(); // A3: a file opened by its path, watched by itself while a page of it listens
        folderNotes.watch(); // its 批注 file looked at while a page of it listens (5a-J: ./folder-notes.mjs)
        watchOpen(listener.slug); // 0.5.2 (Linux): its folder watched, read or not, before the version now is told it
        syncPictureWatch();
        watcher?.keepNow(); // 0.5.2: its folder kept watched where the folder is watched in part (Linux, out of watches)
        // A page served a moment before a write is told the version now (it shows again when that is not its own).
        const file = listener.slug ? store.fileOf(listener.slug) : null;
        const version = file ? await versionNow(listener.slug) : null;
        if (version && !response.destroyed) response.write(`data: report ${version}\n\n`);
        // A data file's page: how far its index has read now (it may have read the whole file before the page listened).
        const reading = listener.slug && isData(listener.slug) ? dataDocs?.reading(listener.slug) : null;
        if (reading && !response.destroyed) response.write(`data: ${reading}\n\n`);
        // The files of its folder told written again while the runtime ran, as they are now (a page served before such news).
        const stamps = listener.slug ? Object.entries(assetNews.told(listener.slug)) : [];
        if (stamps.length && !response.destroyed) response.write(`data: asset now ${stamps.map(([reference, stamp]) => `${newsName(reference)}=${stamp}`).join(",")}\n\n`);
        // A Gallery document's page: the catalog and its settings now, as the app host's pages are told them as they connect.
        if (listener.slug && isGallery(listener.slug) && !response.destroyed) { const now = currentCatalog(); response.write(`data: components ${now.stamp}\n\ndata: ${settingsLine(now.settings)}\n\n`); }
        return;
      }
      await opened;
      // C1: a route of one document, a page's, a level's answered now; any other once the folder is read whole (earlyRoute).
      if (!scanned) {
        if (await earlyRoute(pathname, request)) early = true;
        else await (READ_FIRST.has(pathname) ? hurried() : ready);
        if (pathname.startsWith("/__gallery/folder/")) await treeFeed.made(); // (a page needs none of the column's tree: served meanwhile)
      }
      // A page's requests of its document (stage P2a-1): the edit service's, which checks the Host, the Origin and the token.
      if (EDIT_ROUTES.has(pathname)) {
        if (request.method !== "POST" && !(pathname === "/__gallery/md/properties" && request.method === "GET") && !(pathname === "/__gallery/edit/annotations" && request.method === "GET")) return sendJson(response, 405, { ok: false, reason: "method" });
        if (pathname === "/__gallery/md/properties" && request.method === "GET") return sendJson(response, ...(await propertiesBar(url.searchParams.get("doc") ?? "")));
        if (pathname === "/__gallery/edit/history") return history(request, response);
        // 批注 and a command's settle of them (./folder-notes.mjs: each format's kind of them, a Gallery document's and a plain page's;
        // the token, the body's check and the format read from its file there, before any kind is asked).
        if (folderNotes.routes.has(pathname)) return await folderNotes.route(pathname, request, response, url);
        // The engine of the document the body names (its Gallery HTML's or its Markdown's), the body read once here.
        const checked = await edits.check(request);
        if (checked.error) return sendJson(response, ...checked.error);
        // A plain text file's (MF-1): none of the engines', refused as such before any engine is asked (each refuses it too: valid).
        const text = refuseText(checked.body?.slug);
        if (text) return sendJson(response, ...text);
        // A Gallery document grown past GALLERY_EDIT_LIMIT since its page opened (an Agent's write; a request of its own): no
        // commit, whose seconds would hold up the server; its page, shown again, is read-only (the recheck's mid 4).
        if ((ROUTE_OF[pathname] === "commit" || ROUTE_OF[pathname] === "properties") && isGallery(checked.body?.slug ?? "") && (await fs.stat(store.fileOf(checked.body.slug) ?? "").catch(() => null))?.size > GALLERY_EDIT_LIMIT) {
          return sendJson(response, 409, { ok: false, reason: "large", message: "这份文档超过 2 MB，太大了，Gallery 只读打开它，这次的修改没有存下" });
        }
        try {
          const slug = checked.body?.slug ?? "";
          const answered = await engineOf(slug).answer(ROUTE_OF[pathname], checked.body ?? {});
          // A Markdown file grown past FOLDER_READ_LIMIT since its page opened, or while this commit read it (textOf: "large",
          // none of it read): the engine finds no text and answers "missing", which the page took for a file gone ("这份文档的文件不见了").
          // The file there and too large, its commit and its property table's write answered "large" with its words (GPT's
          // cross-check S4-8, 2026-12-13; nothing written either way).
          if (answered[0] === 404 && answered[1]?.reason === "missing" && (ROUTE_OF[pathname] === "commit" || ROUTE_OF[pathname] === "properties") && engineFormat(slug) === "markdown" && (await fs.stat(store.fileOf(slug) ?? "").catch(() => null))?.size > FOLDER_READ_LIMIT) {
            return sendJson(response, 409, { ok: false, reason: "large", message: "这个 Markdown 文件超过了 2 MB，Gallery 不再修改它，这次的修改没有存下" });
          }
          return sendJson(response, ...answered);
        } catch (error) {
          return sendJson(response, 500, { ok: false, reason: "write", message: error.message });
        }
      }
      // 导出 and 复制页面内容 of a Gallery document (2b): the workbench's transfer routes, this folder's (POSTs checked as the edit service checks them).
      if (pathname === "/__gallery/transfer/export") return transferExport(request, response);
      if (pathname === "/__gallery/transfer/markdown") return transferMarkdown(request, response);
      if (pathname === "/__gallery/transfer/picture") return transferPicture(request, response);
      if (pathname === "/__gallery/transfer/rich") return transferRich(request, response); // 复制为富文本 (./folder-rich.mjs)
      // A key of 隔离预览 for a document of the folder Gallery draws (./trusted-page.mjs isolatedKeys), the workbench's alone:
      // a POST with the token. And the "/" menu's custom blocks now (none on a Markdown page: the format holds none).
      if (PAGE_POSTS.has(pathname) && request.method !== "POST") return sendJson(response, 405, { ok: false, reason: "method" });
      if (pathname === "/__gallery/edit/isolated-key") {
        const checked = await edits.check(request, 4096);
        if (checked.error) return sendJson(response, ...checked.error);
        const docId = checked.body?.slug;
        if (typeof docId !== "string" || !DOC_ID.test(docId) || !factsOf(docId) || isWeb(docId) || isData(docId) || isSheet(docId)) return sendJson(response, 404, { ok: false, reason: "missing" });
        return sendJson(response, 200, { ok: true, key: previewKeys.issue(docId) });
      }
      // MF-10: a JSONL's long strings as Markdown, for its viewer's reading panel. Strings come in (the page has them: they are what the
      // record says), so the route reads and writes nothing of the folder; what it takes is bounded (the file named is a JSONL of this
      // folder, a few texts of a few hundred thousand characters in all) and checked as every page's POST (the exact Host and Origin, the token).
      if (pathname === "/__gallery/folder/long-text") {
        const checked = await edits.check(request, LONG_TEXT_BODY);
        if (checked.error) return sendJson(response, ...checked.error);
        const { slug, texts, most } = checked.body ?? {};
        if (typeof slug !== "string" || !DOC_ID.test(slug) || store.recordOf(slug)?.format !== "jsonl") return sendJson(response, 404, { ok: false, reason: "missing" });
        if (!Array.isArray(texts) || texts.length === 0 || texts.length > BATCH_ITEMS || texts.some((text) => typeof text !== "string" || text.length > MARKDOWN_MOST) || texts.reduce((sum, text) => sum + text.length, 0) > BATCH_CHARS || (most !== undefined && (typeof most !== "number" || !(most >= 0)))) return sendJson(response, 400, { ok: false, reason: "body" });
        longText ??= createLongText();
        // A page that went away (a mode switched, the panel shut: its fetch aborted closes the connection) is asked for nothing more:
        // its request leaves the worker's line, or its worker is ended (MF-10's review).
        const gone = new AbortController();
        response.on("close", () => {
          if (!response.writableEnded) gone.abort();
        });
        if (!response.socket || response.socket.destroyed) gone.abort();
        // `most`: what the page still takes in for its drawing (READ_MOST less what it has); the answer carries no more, nor more than
        // ANSWER_MOST (a text that does not fit is `room`).
        const results = await longText.render(texts, { signal: gone.signal, most: most ?? ANSWER_MOST });
        if (gone.signal.aborted) return;
        return sendJson(response, 200, { ok: true, results });
      }
      if (pathname === "/__gallery/folder/rest" || pathname === "/__gallery/folder/rested" || pathname === "/__gallery/folder/ahead" || pathname === "/__gallery/folder/opened") {
        const checked = await edits.check(request, 8192);
        if (checked.error) return sendJson(response, ...checked.error);
        const answers = { rest: restRoute, rested: restedRoute, ahead: aheadRoute, opened: openedRoute }[pathname.slice("/__gallery/folder/".length)];
        return sendJson(response, ...(await answers(checked.body ?? {})));
      }
      if (pathname === "/__gallery/folder/pictures") {
        // (The Host is checked above. A presented page and one read only have no token, and nothing is written.)
        if (request.headers.origin !== `http://${request.headers.host}`) return sendJson(response, 403, { ok: false, reason: "origin" });
        if (!/^application\/json\b/i.test(request.headers["content-type"] ?? "")) return sendJson(response, 415, { ok: false, reason: "type" });
        let body;
        try {
          body = JSON.parse(await readBody(request, ASKED_BODY));
        } catch (error) {
          return sendJson(response, error.message === "too-large" ? 413 : 400, { ok: false, reason: "body" });
        }
        return sendJson(response, ...(await picturesRoute(body ?? {})));
      }
      if (pathname === "/__gallery/edit/menu") {
        const checked = await edits.check(request, 4096);
        if (checked.error) return sendJson(response, ...checked.error);
        const kit = await Promise.all(ASSETS.map(kitStamp));
        const stamps = new Map(ASSETS.map((asset, index) => [asset, kit[index]]));
        return sendJson(response, 200, { ok: true, components: (galleryEdits ?? edits).componentsMenu({ kitTags: (ids) => assetTags(ids, (asset) => `${publicPathOf(asset)}?v=${stamps.get(asset)}`, { trusted: true }) }) });
      }
      // The folder's settings as they are (文件夹设置…'s card, stage P4b).
      if (pathname === "/__gallery/folder/settings" && request.method === "GET") return sendJson(response, 200, await settingsAnswer());
      // What a migration left in it (the column's card: docs/folders.md "What the migration left").
      if (pathname === "/__gallery/folder/leftovers" && request.method === "GET") return sendJson(response, 200, { ok: true, ...(await leftoversAnswer()) });
      // A custom emoji added to the library from a page of the folder (5a-J): checked as the edit service checks a POST (the
      // exact Host and Origin, the token, a JSON body), as the old layout's route was (5a-G took it); added by
      // the library's store (src/editor/media-store.mjs addEmoji: one at a time with every other store of that library).
      if (pathname === LIBRARY_ROUTE && request.method === "POST") {
        const checked = await edits.check(request);
        if (checked.error) return sendJson(response, ...checked.error);
        return sendJson(response, ...(library ? await library.addEmoji(checked.body ?? {}) : [404, { ok: false, reason: "library" }]));
      }
      if (OWN_ROUTES.has(pathname)) {
        if (request.method !== "POST") return sendJson(response, 405, { ok: false, reason: "method" });
        return own(request, response, pathname);
      }
      if (request.method !== "GET" && request.method !== "HEAD") return sendJson(response, 405, { ok: false, reason: "method" });
      // The custom emojis of the asset folder (the icon picker's 自定义 on a page of the folder): their list, their images.
      if (pathname === "/__gallery/edit/emoji-library") return sendJson(response, ...(library ? await library.listEmojis() : [200, { ok: true, list: [] }]));
      const emoji = EMOJI_ROUTE.exec(pathname)?.[1];
      if (emoji) {
        const read = library ? await library.readEmoji(decodeURIComponent(emoji)) : null;
        if (!read) return sendJson(response, 404, { ok: false, reason: "missing" });
        return serve(response, { type: read.type, headers: { "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff", ...(/\.svg$/i.test(emoji) ? { "Content-Security-Policy": "sandbox" } : {}) }, body: read.body });
      }
      // batch-core: a batch's progress (its 正在移动 3/40…), and the folders 移动到… offers.
      if (pathname === "/__gallery/folder/batch") return sendJson(response, ...batches.status(url.searchParams.get("id") ?? ""));
      if (pathname === "/__gallery/folder/dirs") return sendJson(response, ...(await batches.dirs(url.searchParams.get("q") ?? "")));
      // A4 (docs/folders.md "All files"): a level of the folder as the disk has it, a file's facts, a picture of it.
      if (pathname === "/__gallery/folder/entries") return sendJson(response, ...(await entriesAnswer(url.searchParams.get("dir") ?? "")));
      // ③: how far the folder's read is (its discovery's progress).
      if (pathname === "/__gallery/folder/progress") return sendJson(response, 200, { ok: true, progress: progressNow() });
      // 0.5.5 (docs/folders.md "What a read did not reach"): the folders not read, by their paths, for the card at the column's notice.
      if (pathname === "/__gallery/folder/gaps") return sendJson(response, 200, { ok: true, unread: gapsListed(gapsList()) });
      // A file opened by itself (2b): a file's facts and bytes of its own name and of the assets/ beside it alone, as its content source
      // grants them (a Markdown link of it to a picture there opens that picture's view: the media plan's P7), never another of its folder.
      if (looseOne && (pathname === "/__gallery/folder/entry" || pathname === "/__gallery/folder/entry-file") && !looseReaches(url.searchParams.get("path") ?? "")) return sendJson(response, ...failure(404, "missing", "找不到这个文件"));
      if (pathname === "/__gallery/folder/entry") return sendJson(response, ...(await entryFacts(entryPlace(), url.searchParams.get("path") ?? "")));
      if (pathname === "/__gallery/folder/entry-file") return entryFileAnswer(entryPlace(), request, response, url.searchParams.get("path") ?? "");
      if (pathname === "/__gallery/folder/tree") {
        const dir = url.searchParams.get("dir") ?? "";
        if (!goodDir(dir)) return sendJson(response, 400, { ok: false, reason: "dir" });
        const front = await documentsFront(dir);
        if (!front) return sendJson(response, 404, { ok: false, reason: "dir" });
        const { pending } = front;
        const level = await tree(dir, await folderMeta.dirIcons());
        // ① (docs/folders.md "What a read did not reach"): `coverage`, what of this folder the reads reached ("running" while the first
        // is on its way, "complete", or "partial" with the folders not read and why: coverageAt); a folder row (or a page's subpages'
        // folder, its `kids`) with one not read below it `partial` (a page's `kids.count` the documents found so far). ③: `direct` where its own level
        // is not read ("pending") or did not read ("failed", `reason` why), `unresolved` (while the first read is on its way) how many
        // folders at or below it are not read yet.
        // (0.5.4: its documents are the registry's, by their ids; one whose documents are read and not there yet is `direct: "pending"` as well)
        const coverage = levelCoverage(dir, pending);
        const have = new Set(ensureIndex().docsIn(dir).map((record) => record.path));
        if (!coverage.direct && levelNames.files(dir).some(([relative]) => !have.has(relative))) coverage.direct = "pending";
        const marked = coverage.state !== "partial" ? level : {
          ...level,
          folders: level.folders.map((folder) => (gapBelow(folder.path) ? { ...folder, partial: true } : folder)),
          documents: level.documents.map((doc) => (doc.kids && gapBelow(doc.kids.dir) ? { ...doc, kids: { ...doc.kids, partial: true } } : doc)),
        };
        // 1.3 (docs/folders.md "Other files"): the first level also says whether 全部文件 lists more than the column ("yes", "no", "unknown"), for 其他文件.
        return sendJson(response, 200, { ok: true, dir, ...marked, ...(pending ? { pending: true } : {}), coverage, ...(dir === "" && !single ? { extras: extrasNow() } : {}) });
      }
      // 0.5.2, ④ (docs/folders.md "A level by pages"): a level a page at a time, where a row is, a folder's first document.
      if (pathname === "/__gallery/folder/level") return sendJson(response, ...(await levelAnswer(url.searchParams)));
      if (pathname === "/__gallery/folder/where") return sendJson(response, ...(await whereAnswer(url.searchParams)));
      if (pathname === "/__gallery/folder/first") return sendJson(response, ...(await firstAnswer(url.searchParams)));
      // An Excel workbook's window, cell, find (./folder-sheets.mjs): never a byte written.
      if (SHEET_GETS.has(pathname)) return sendJson(response, ...(await sheetGet(pathname, url, request)));
      // A window of a data file's rows (stage P7): sorted and filtered as the page asks, never a byte written.
      if (pathname === "/__gallery/folder/rows") {
        const docId = url.searchParams.get("doc") ?? "";
        if (!DOC_ID.test(docId) || !isData(docId)) return sendJson(response, 404, { ok: false, reason: "missing" });
        // A file gone since it was opened (moved into the bin, converted: the page asks once more before it follows): none, not a 500.
        const answer = await dataOf().rows(docId, { from: url.searchParams.get("from"), count: url.searchParams.get("count"), view: url.searchParams.get("view") }).catch((error) => { if (error?.code === "ENOENT") return null; throw error; });
        return answer ? sendJson(response, 200, answer) : sendJson(response, 404, { ok: false, reason: "missing" });
      }
      if (pathname === "/__gallery/folder/doc") {
        // By its file id, or by its link in an address (its name's words and its page id, a hash of the file id: the
        // workbench's open of an address whose level it has not read).
        const named = url.searchParams.get("id") ?? "";
        let linked = isFileId(named) ? [named] : pagesOfLink(new Map(store.list({ explicit: true }).map((each) => [each.id, pageLink({ slug: each.id })])), named);
        // C1: one the registry does not know yet while the first full read is on its way: looked for again once it is done.
        if (!scanned && (linked.length !== 1 || !(factsOf(linked[0]) || (isFileId(linked[0]) && files.resolve?.(linked[0]))))) {
          await ready;
          linked = isFileId(named) ? [named] : pagesOfLink(new Map(store.list({ explicit: true }).map((each) => [each.id, pageLink({ slug: each.id })])), named);
        }
        if (linked.length > 1) {
          logger.warn?.(`[gallery] ${root}: the link ${named} names ${linked.length} documents (their page ids alike): none opened by it`);
          return sendJson(response, 409, { ok: false, reason: "ambiguous", docs: linked });
        }
        // An id a record merged into another has (3p: a record 待确认 decided, the registry's resolve): that one's.
        const asked = linked[0] && !factsOf(linked[0]) && isFileId(linked[0]) ? files.resolve?.(linked[0]) ?? linked[0] : linked[0] ?? "";
        const doc = factsOf(asked, await metaOf([asked]));
        return doc ? sendJson(response, 200, { ok: true, doc }) : sendJson(response, 404, { ok: false, reason: "missing" });
      }
      if (pathname === "/__gallery/folder/resolve") {
        const from = url.searchParams.get("from") ?? "";
        const href = url.searchParams.get("href");
        const wiki = url.searchParams.get("wiki");
        const target = url.searchParams.get("target");
        if ((href === null) === (wiki === null) || (href ?? wiki).length > 4000 || (target !== null && target.length > 64)) return sendJson(response, 400, { ok: false, reason: "link" });
        const led = await resolve(from, { href, wiki, target });
        if (led[1]?.reason === "loose") nearby?.asked(led[1].path); // FA4: a link to a file beside a file opened by itself, noted
        return sendJson(response, ...led);
      }
      // A vault's page: which of its links lead to nothing (linkStatus), its wikilinks' insides and its Markdown links' addresses
      // given as repeated wiki= and href= (the page asks a few at a time, its address kept short).
      if (pathname === "/__gallery/folder/link-status") {
        const wiki = url.searchParams.getAll("wiki");
        const href = url.searchParams.getAll("href");
        if (wiki.length + href.length > 200 || [...wiki, ...href].some((each) => each.length > 4000)) return sendJson(response, 400, { ok: false, reason: "link" });
        return sendJson(response, ...(await linkStatus(url.searchParams.get("from") ?? "", { wiki, href })));
      }
      // A vault's Markdown page: what its embeds of notes show (embedsAnswer), their insides given as repeated wiki= (a few at a time).
      if (pathname === "/__gallery/folder/embeds") {
        const wiki = url.searchParams.getAll("wiki");
        if (wiki.length > 50 || wiki.some((each) => each.length > 4000)) return sendJson(response, 400, { ok: false, reason: "link" });
        return sendJson(response, ...(await embedsAnswer(url.searchParams.get("from") ?? "", [...new Set(wiki)])));
      }
      // 3e: what "@" offers on a Gallery document's page (every registered folder's documents), what its cards read, an icon.
      if (pathname === "/__gallery/folder/mentions") return sendJson(response, ...(await mentionsAnswer(url.searchParams.get("from") ?? "")));
      // 0.5.2 双链: the link menu's, the peek's and the backlinks' reads (linkAnswer).
      if (LINK_ROUTES.has(pathname)) return sendJson(response, ...(await linkAnswer(pathname, request, response, url.searchParams)));
      if (pathname === "/__gallery/folder/extensions") return sendJson(response, 200, { ok: true, extensions: await extensionsListed() });
      if (pathname === "/__gallery/workspace/query") {
        let options;
        try {
          options = JSON.parse(url.searchParams.get("options") ?? "{}");
        } catch {
          return sendJson(response, 400, { ok: false, reason: "options", message: "options is JSON" });
        }
        // A read alone: what a block asked is kept by its page's POST workspace/asked (askedRoute), never by this GET.
        return sendJson(response, ...(await cardsOf().query(url.searchParams.get("kind") ?? "", options)));
      }
      if (pathname === "/__gallery/edit/icon") {
        const slug = url.searchParams.get("slug") ?? "";
        const place = DOC_ID.test(slug) ? (known(slug) ? await api.placeOfDoc(slug) : await libraryOf().placeOf(slug).catch(() => null)) : null;
        return serveIcon(request, response, { value: url.searchParams.get("value") ?? "", place, tab: url.searchParams.has("tab") });
      }
      if (pathname === "/__gallery/folder/icon") {
        const value = url.searchParams.get("value") ?? "";
        // A picture of the state folder's assets/ (the old layout's rule of a folder's own files, src/core/resources.mjs: its real path held there).
        const file = iconFile(value);
        return serveStamped(request, response, file, file ? servingHeaders("asset", value) : {}, () => iconFile(value));
      }
      // A Gallery document's files as its page names them (2a: /__gallery/edit/<route>/<doc id>/assets/<file>, or ?src=<reference>
      // for a path the relative rule takes: shared/media.mjs mediaUrl), resolved by its place, its real path held to the root.
      if (pathname.startsWith("/__gallery/edit/") && (await serveMedia(pathname, response, { places: galleryPlaces, request, query: url.search }))) return;
      const pictured = FILE_ROUTE.exec(pathname)?.[1];
      if (pictured) {
        // Sent as the name the reference gives says (servingHeaders: a sandbox and nosniff whatever it is), read through one
        // handle that is still the file the reference names (serveStamped's `still`: a folder swapped for a link meanwhile hands nothing out).
        const asked = [pictured, url.searchParams.get("src"), url.searchParams.get("wiki") === "1"];
        const found = await pictureOf(...asked);
        if (!found && pictured === single?.fileId) nearby?.reference(asked[1]); // FA4: a picture beside a file opened by itself, refused, noted
        return serveStamped(request, response, found?.path ?? null, found ? servingHeaders("asset", found.target) : {}, async () => (await pictureOf(...asked))?.path ?? null);
      }
      const docId = DOC_ROUTE.exec(pathname)?.[1];
      // An Excel workbook (docs/folders.md "Excel workbooks"): its page, and nothing else of it: no source view, no version kept, nothing
      // under review, no 隔离预览, no 演示视图 (each a read of it as text).
      if (docId && isSheet(docId)) {
        if (url.searchParams.has("version") || url.searchParams.has("review")) return sendJson(response, 404, { ok: false, reason: url.searchParams.has("version") ? "version" : "review", ...saying("这种文件不保留历史版本") });
        if (SOURCE_FACES.includes(url.searchParams.get("view")) || url.searchParams.has("isolated") || url.searchParams.has("present")) return sendJson(response, 404, { ok: false, reason: "missing" });
        const body = await sheetViewPage(docId, { sheet: url.searchParams.get("sheet") });
        if (!body) return sendJson(response, 404, { ok: false, reason: "missing" });
        await door.ready(request);
        return door.send(response, body, request, { base, remoteImages: settings.remoteImages });
      }
      // The source view (A5, ./folder-source.mjs): before detectOpened, which it never asks (nothing of the file, nor of its record, written).
      if (docId && SOURCE_FACES.includes(url.searchParams.get("view")) && !url.searchParams.has("version") && !url.searchParams.has("review")) {
        const body = await sourceViewPage(docId, url.searchParams.get("view"));
        if (!body) return sendJson(response, 404, { ok: false, reason: "missing" });
        await door.ready(request);
        return door.send(response, body, request, { base, remoteImages: settings.remoteImages });
      }
      // An .html opened: whether it is a Gallery document said for sure now (2a, 6.3), its format followed where it changed.
      // (?ahead: a row pressed and not let go yet, the page no opening until it is: its record left as it is where the file is what it says.)
      const ahead = Boolean(docId) && url.searchParams.has("ahead") && restable(docId) && (await sureAhead(docId, factsOf(docId)));
      if (docId && !ahead && url.searchParams.has("ahead")) return serve(response, { type: "text/html; charset=utf-8", headers: { ...noStore, "X-Content-Type-Options": "nosniff" }, body: notAheadPage });
      if (docId && !ahead && !url.searchParams.has("version") && !url.searchParams.has("review")) await detectOpened(docId);
      // A data file (stage P7): its viewer's page, or a recent version's text (历史版本's ?version=, as a plain page's).
      if (docId && isData(docId)) {
        const site = request.headers["sec-fetch-site"];
        if (url.searchParams.has("review")) return sendJson(response, 404, { ok: false, reason: "review", message: "没有待确认的修改" });
        if (url.searchParams.has("version")) {
          if (site !== undefined && site !== "same-origin" && site !== "none") return sendJson(response, 403, { ok: false, reason: "origin" });
          const kept = await dataHistoryOf().shown(docId, url.searchParams.get("version"), url.searchParams.get("key") ?? "");
          if (!kept) return sendJson(response, 404, { ok: false, reason: "version", message: "找不到这个版本" });
          const body = sourcePage({ ...kept, marks: url.searchParams.get("marks") !== "off", lang: htmlLang(fileLanguage()) });
          return serve(response, { type: "text/html; charset=utf-8", headers: { ...noStore, "Content-Security-Policy": SOURCE_POLICY, "X-Content-Type-Options": "nosniff" }, body });
        }
        const body = await dataViewPage(docId, { held: heldAsked(url.searchParams, sourceDocs().faceOf(docId)) });
        if (!body) return sendJson(response, 404, { ok: false, reason: "missing" });
        await door.ready(request);
        return door.send(response, body, request, { base, remoteImages: settings.remoteImages });
      }
      // A plain .html (stage P5): its page of Gallery's that holds the frame, or a recent version's text (历史版本's ?version=).
      if (docId && isWeb(docId)) {
        const site = request.headers["sec-fetch-site"];
        if (url.searchParams.has("review")) return sendJson(response, 404, { ok: false, reason: "review", message: "没有待确认的修改" });
        if (url.searchParams.has("version")) {
          if (site !== undefined && site !== "same-origin" && site !== "none") return sendJson(response, 403, { ok: false, reason: "origin" });
          const kept = await webHistoryOf().shown(docId, url.searchParams.get("version"), url.searchParams.get("key") ?? "");
          if (!kept) return sendJson(response, 404, { ok: false, reason: "version", message: "找不到这个版本" });
          const body = sourcePage({ ...kept, marks: url.searchParams.get("marks") !== "off", lang: htmlLang(fileLanguage()) });
          return serve(response, { type: "text/html; charset=utf-8", headers: { ...noStore, "Content-Security-Policy": SOURCE_POLICY, "X-Content-Type-Options": "nosniff" }, body });
        }
        const page = await webPage(docId, request);
        if (!page) return sendJson(response, 404, { ok: false, reason: "missing" });
        return serve(response, { type: "text/html; charset=utf-8", headers: { ...noStore, "Content-Security-Policy": page.policy, "X-Content-Type-Options": "nosniff" }, body: page.body });
      }
      // A plain text file (MF-3): the text surface's page (./folder-text.mjs), or a recent version's text (历史版本's ?version=, as a
      // data file's: one that edits keeps them); nothing of it under review (D10). 隔离预览 and 演示视图 below, as before.
      if (docId && isText(docId) && !url.searchParams.has("isolated") && !url.searchParams.has("present")) {
        const site = request.headers["sec-fetch-site"];
        if (url.searchParams.has("review")) return sendJson(response, 404, { ok: false, reason: "review", message: "没有待确认的修改" });
        if (url.searchParams.has("version")) {
          if (site !== undefined && site !== "same-origin" && site !== "none") return sendJson(response, 403, { ok: false, reason: "origin" });
          const kept = textEdits(docId) ? await textDocs().history().shown(docId, url.searchParams.get("version"), url.searchParams.get("key") ?? "") : null;
          if (!kept) return sendJson(response, 404, { ok: false, reason: "version", message: "找不到这个版本" });
          const body = sourcePage({ ...kept, marks: url.searchParams.get("marks") !== "off", lang: htmlLang(fileLanguage()) });
          return serve(response, { type: "text/html; charset=utf-8", headers: { ...noStore, "Content-Security-Policy": SOURCE_POLICY, "X-Content-Type-Options": "nosniff" }, body });
        }
        const body = await textViewPage(docId);
        if (!body) return sendJson(response, 404, { ok: false, reason: "missing" });
        await door.ready(request);
        return door.send(response, body, request, { base, remoteImages: settings.remoteImages });
      }
      // 隔离预览 (?isolated) of a document Gallery draws (Markdown, a Gallery page): its view as an offline file runs it, its
      // scripts in the chart sandbox's sandbox (./trusted-page.mjs isolatedAnswer), nothing written.
      if (docId && url.searchParams.has("isolated") && !isWeb(docId) && !isData(docId)) {
        return isolatedAnswer(response, request, chartSandbox, async () => {
          const record = factsOf(docId);
          const read = record && (await textOf(docId));
          if (!read || read.problem) return null;
          // An old Gallery document (2b): its own place (its folder, the old rule), its pictures embedded from there.
          if (isLegacy(docId)) return lookPage(docId, legacyText(docId, read), { directory: state, places: legacyPlaces(docId, store.fileOf(docId)).places, looks });
          // Its pictures as its place reads them (until 1d and 2a, the state folder's: none of the folder's is embedded yet).
          return lookPage(docId, (await viewOf(docId, read)).text, { directory: state, places, looks });
        }, { keys: previewKeys, slug: docId, key: url.searchParams.get("key"), theme: url.searchParams.get("theme") });
      }
      // A recent version (?version=<id>&key=<key>, 历史版本's) or the document as it was before what is under review
      // (?review=<key>): the one its key opens (the edit service's versionShown, reviewShown), never the file; a request
      // another site started refused, as a workspace's (routes.mjs).
      if (docId && (url.searchParams.has("version") || url.searchParams.has("review"))) {
        const site = request.headers["sec-fetch-site"];
        if (site !== undefined && site !== "same-origin" && site !== "none") return sendJson(response, 403, { ok: false, reason: "origin" });
        const version = url.searchParams.has("version");
        const kept = version
          ? await engineOf(docId).versionShown(docId, url.searchParams.get("version"), url.searchParams.get("key") ?? "")
          : await engineOf(docId).reviewShown(docId, url.searchParams.get("review") ?? "");
        if (!kept) return sendJson(response, 404, version ? { ok: false, reason: "version", message: "找不到这个版本" } : { ok: false, reason: "review", message: "没有待确认的修改" });
        const body = await frozenPage(docId, version ? kept.marked?.text ?? kept.text : kept.text, { marked: version ? Boolean(kept.marked) : true, ghosts: version ? kept.marked?.ghosts : [] });
        await door.ready(request);
        return door.send(response, body, request, { base, remoteImages: settings.remoteImages });
      }
      // 演示视图 (?present, the workbench's features/present/; 5a-B): the page as a reader sees it, no editor, nothing written, following
      // the document as 0.4.3's did (5a-O: frozenPage's `version`, the version its stream tells of the text shown); a Gallery
      // document's with its file id on its main, as its editing page has it (withFileId): the kit's reading state the same (a tab
      // chosen, a database's view), as 0.4.3's page and presentation shared the slug's.
      if (docId && url.searchParams.has("present") && !isLegacy(docId)) {
        const read = factsOf(docId) && (await textOf(docId));
        if (!read || read.problem) return sendJson(response, 404, { ok: false, reason: "missing" });
        const body = await frozenPage(docId, (await viewOf(docId, read)).text, { present: true, version: await versionNow(docId, read.text) });
        await door.ready(request);
        return door.send(response, body, request, { base, remoteImages: settings.remoteImages });
      }
      // A Markdown file Gallery does not read as a document (past 2 MB, not UTF-8, too costly to read, too large to edit): its page is its
      // raw text, read only, with an outline at its side (A6: the source view's page with the reason on top), where it was a page that said so.
      if (docId && factsOf(docId)?.format === "markdown") {
        const raw = await markdownRaw(docId);
        if (raw) {
          const body = await sourceViewPage(docId, "source", raw);
          if (!body) return sendJson(response, 404, { ok: false, reason: "missing" });
          await door.ready(request);
          return door.send(response, body, request, { base, remoteImages: settings.remoteImages });
        }
      }
      if (docId) {
        const served = ahead ? { ahead: true } : {};
        // A document view a handover holds read only (B2: ?hold=source&why=…): its read-only page.
        const held = heldAsked(url.searchParams, sourceDocs().faceOf(docId));
        if (held) served.held = held;
        const shown = await documentPage(docId, served);
        if (shown === null) return sendJson(response, 404, { ok: false, reason: "missing" });
        await door.ready(request);
        return door.send(response, shown, request, { base, remoteImages: settings.remoteImages }, served.kept ? { "x-gallery-page": "kept" } : {});
      }
      return sendJson(response, 404, { ok: false, reason: "folder" });
    } catch (error) {
      next(error);
    }
  }

  // ③: how far the folder's discovery is ({ state: "running", "paused", "partial", "complete", read, queued, failed: [{ dir, reason }] }:
  // ./folder-discover.mjs progress), `refreshing` a refresh's on its way; a file opened by itself, or a first read that threw, as such.
  const progressNow = () => {
    if (single) return { state: "complete", read: 1, queued: 0, failed: [] };
    // 0.5.2 (Linux): `watch: "degraded"` where the folder is watched in part (no more watches, a watch failed: docs/folders.md "Watching").
    const watching = watcher?.mode === "degraded" ? { watch: "degraded" } : {};
    if (rootFailed) return { state: "partial", read: 0, queued: 0, failed: [{ dir: "", reason: "io" }], ...watching };
    if (!discovery) return { state: "running", read: 0, queued: 0, failed: [], ...watching };
    return { ...discovery.progress(), ...(refreshing ? { refreshing: refreshing.progress() } : {}), ...watching };
  };
  // ③: what of level `dir` the reads reached (coverageAt's, the first read's "running"), with what the discovery says of its own level
  // (`direct`: "pending" not read yet, "failed" with `reason`) and, while the first read is on its way, how many folders at or below it
  // are not read (`unresolved`).
  const levelCoverage = (dir, pending) => {
    const base = pending ? { state: "running" } : coverageAt(dir);
    if (single || !discovery || rootFailed) return base;
    const found = discovery.stateOf(dir);
    const direct = found === "failed" ? "failed" : found === "pending" ? "pending" : "complete";
    return {
      ...base,
      ...(direct !== "complete" ? { direct, ...(direct === "failed" ? { reason: discovery.reasonAt(dir) } : {}) } : {}),
      ...(pending ? { unresolved: discovery.openBelow(dir) + (direct !== "complete" ? 1 : 0) } : {}),
    };
  };
  // C1: whether request `pathname` is answered before the first full read is done (EARLY_ROUTES; an edit route, a page's post, an emoji,
  // a picture; the page of a document the registry knows whose file is at its path: stillAtItsPath; a Gallery document's files as its
  // page names them: serveMedia's).
  async function earlyRoute(pathname, request) {
    if (EARLY_ROUTES.has(pathname) || EDIT_ROUTES.has(pathname) || FILE_ROUTE.test(pathname) || EMOJI_ROUTE.test(pathname) || pathname === LIBRARY_ROUTE) return true;
    if (pathname === "/__gallery/folder/settings") return request.method === "GET";
    const docId = DOC_ROUTE.exec(pathname)?.[1];
    if (docId) return known(docId) && (await stillAtItsPath(docId));
    return pathname.startsWith("/__gallery/edit/") && !OWN_ROUTES.has(pathname) && !TRANSFER_ROUTES.has(pathname) && !PAGE_POSTS.has(pathname);
  }
  // C1 (its review): whether document `docId`'s file is at the path its record says, the same file (its inode, where both the record's
  // evidence and the disk say one). One renamed, moved, deleted or put in the place of another while Gallery was not running is not:
  // its page waits for the first full read (which follows it by its evidence, or says it missing), never served from the path its record
  // says before (a 404's JSON in the workbench's frame, never shown again; another file's words under its id).
  async function stillAtItsPath(docId) {
    const file = store.fileOf(docId);
    const now = file ? await evidenceAt(file) : null;
    if (!now) return false;
    const kept = files.get(docId)?.evidence;
    return !(kept?.ino && now.ino && kept.dev === now.dev && kept.ino !== now.ino);
  }

  const api = {
    id, root, base, handle, ready,
    /** C1 (docs/folders.md "Scanning"): the folder opened (its store, registry, engines, watcher), before its first full read (`ready`) is done. */
    opened,
    /** C1: whether the folder's first full read is done. */
    get scanned() { return scanned; },
    /**
     * ① (docs/folders.md "What a read did not reach"): what of folder `dir` (posix, "" the root) the reads reached: { state: "running" }
     * while the first full read is on its way, else folder-scan.mjs coverageOf's ("complete", or "partial" with the folders not read).
     */
    coverage: (dir = "") => coverageAt(dir),
    /** ③ (docs/folders.md "Scanning"): how far the folder's discovery is (progressNow: GET /__gallery/folder/progress's). */
    progress: () => progressNow(),
    /** ③: folder `dir` asked for (read before the background's): resolves to the discovery's word (the tests'; the column asks by its route). */
    want: (dir) => (discovery ? discovery.want(dir) : Promise.resolve(null)),
    /**
     * C1: whether the first full read is still on its way, for a request answered meanwhile (a tab's file resolved, ./projects.mjs): the
     * workbench is told the folder changed once it is done, so that what was answered is asked again.
     */
    stillReading() {
      if (scanned || scanEnded) return false; // ①: a first read that failed is on its way no more
      early = true;
      return true;
    },
    store: () => store,
    /**
     * Its order.json read again (the migration wrote it while this runtime ran: src/migrations/run.mjs, the old sidebar's order of
     * each level), the column told: the order is read once as the runtime opens and written whole after (./folder-order.mjs).
     */
    async reloadOrder() {
      await opened;
      await order.load();
      if (!closed) onTree();
    },
    // 3e (./document-library.mjs): what of the folder a reference may name, what a page block shows of one, its facts for the
    // cards, its text, its to-dos checked, its place; the pages told what of the cards' facts changed.
    referable: () => referable(),
    describe: (docId) => describe(docId),
    documentFacts: (docId, options) => documentFacts(docId, options),
    everyFacts: () => folderFacts.all(),
    recentFacts: (limit) => folderFacts.recent(limit),
    documentText: (docId) => documentText(docId),
    setTodos: (docId, items) => setTodos(docId, items),
    /** What the offline file of Gallery document `docId` embeds of the cards' facts (./folder-snapshot.mjs): gallery export's with no server. */
    exportSnapshot: (docId) => exportSnapshot(docId),
    /** What the page blocks of Gallery document `docId` name now, as an export writes them (exportChips): gallery export's with no server. */
    exportChips: (docId) => exportChips(docId),
    /** The export with subpages of page `docId` (exportTree: { name, type, data }, or null for one with none there): gallery export --subpages's with no server. */
    exportTree: async (docId, options) => {
      await opened;
      return exportTree(docId, options);
    },
    placeOfDoc: async (docId) => {
      await opened;
      if (!scanned && !known(docId)) await ready; // C1: one the registry does not know yet looked for once the folder is read whole
      const file = known(docId) ? store.fileOf(docId) : null;
      return file ? resourcePlace(docId, file) : null;
    },
    tellData: (kinds) => tellData(kinds),
    /** The default look of every document changed (appearance.json: 设置为全局默认, ./projects.mjs appearanceChanged): each open document's pages told its look now. */
    // A plain text file's (T3) its text page's size (appearance.json's text, 设置为全局默认 of 显示 › 字体大小), its own over it.
    // A runtime still opening (its store not there yet: a page's stream is a listener from its first byte, the events route, before
    // `opened`) tells its pages once it is open, every change meanwhile one telling of the look appearance.json says then; a closed
    // one, nothing. Never thrown out to the server's watch of the file (main-fixes: known() read the store that was not there, and
    // the TypeError out of the StatWatcher ended the whole server).
    appearanceChanged: () => {
      if (closed) return;
      if (store) return tellLooks();
      lookOnOpen ??= opened.then(() => { lookOnOpen = null; if (!closed) tellLooks(); }, () => { lookOnOpen = null; });
    },
    /** The catalog changed (the app host's "components" and "settings" lines, ./app-routes.mjs onCatalog): told its Gallery documents' pages. */
    tellCatalog: (lines) => { for (const { slug, response } of listeners) if (slug && isGallery(slug) && !response.destroyed) for (const line of lines) response.write(`data: ${line}\n\n`); },
    /** The folder's edit engine (src/editor/service.mjs, the mount's), once it is ready: the tests'. */
    edits: () => edits,
    /** The Markdown pages it keeps (./page-cache.mjs: its size and bytes), the tests'. */
    keptPages: () => keptPages,
    /** The pages the workbench keeps out of sight, listened for in their place (./page-rest.mjs; the tests'). */
    resting: () => resting,
    /** The folder's Gallery HTML engine (2a), once it is ready: the tests'. */
    galleryEdits: () => galleryEdits,
    /** Whether Gallery knows document `docId` as a Gallery document now (the tests'). */
    formatOf: (docId) => store?.recordOf(docId)?.format ?? null,
    /** The folder's mount in the DocumentService (./document-service.mjs), once it is ready. */
    mount: () => mount,
    /** The DocumentService it writes through. */
    documents: service,
    /** The folder as the lifecycle works on it (3p, ./document-lifecycle.mjs FolderSide; its hooks this runtime's bookkeeping), once it is ready. */
    side: (more) => side(more),
    /** The lifecycle its routes call (3p). */
    lifecycle,
    /** Its batches (batch-core, ./folder-batch.mjs), once it is ready: what a batch across folders looks at its items by. */
    batches: () => batches,
    /** The folder's facts of document `docId` as its column lists it (factsOf), or null: a move across folders answers with them. */
    // A Gallery document's icon its header's, as the column's `tree` says it (3f: a favorite's row, a collection's, a moved one's).
    factsOf: async (docId) => {
      const facts = factsOf(docId, await metaOf([docId]));
      if (facts?.format !== "gallery-html") return facts;
      const { icon: _, ...rest } = facts;
      const icon = await headerIconOf(docId).catch(() => null);
      return { ...rest, ...(icon ? { icon } : {}) };
    },
    /**
     * 0.5.2: where `anchor` (a link's #fragment, undone of its escapes) leads in the Markdown document `docId` of this folder, as a link
     * of this folder's own leads there (resolve's anchorIn): { block, anchor? } (`block` the id of that heading's block, "top" for the
     * title; `anchor: "missing"` for a heading not there); null for a document that is none of this folder's or no Markdown one's.
     * What a link out of another folder into it is answered with (acrossAnswer).
     */
    anchorOf: async (docId, anchor) => (known(docId) && store.recordOf(docId)?.format === "markdown" && typeof anchor === "string" && anchor ? anchorIn(docId, anchor) : null),
    /** Whether `dir` (a relative path, "" the root) is a folder its column lists: where a move across folders may go. */
    lists: (dir) => dir === "" || (goodDir(dir) && shownDirs().has(dir)),
    /** `ready`, its first read cut short where it takes longer than HURRY_AFTER from now (a move across folders asked for). */
    hurry: () => hurried(),
    /** Whether `docId` is a document its column lists (known). */
    knows: (docId) => known(docId),
    /** Whether document `docId` (known) is of a format the settings show (MF-1: "@"'s list leaves out the others). */
    shows: (docId) => {
      const record = store?.recordOf(docId);
      return Boolean(record) && listedFormat(shownFormat(docId, record.format)) && !leftover(record.path);
    },
    /**
     * 0.5.2 (./document-api.mjs: an extension's GET /__gallery/documents/list): the documents its column lists now, each { id, path
     * (posix, from the root, as the column lists it), format (as it is shown) }, by path; none before it opened (its store).
     */
    listedDocuments() {
      if (!store || closed) return [];
      const found = [];
      for (const doc of store.list()) {
        const facts = factsOf(doc.id);
        if (!facts || facts.unlisted || !listedFormat(facts.format) || leftover(doc.path)) continue;
        found.push({ id: doc.id, path: facts.path, format: facts.format });
      }
      return found.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    },
    /** 0.5.2: document `docId`'s title as its row says it (a Gallery document's header's, else its file's name with no extension), or null. */
    async titleOf(docId) {
      const record = store?.recordOf(docId);
      if (!record || record.gone) return null;
      if (shownFormat(docId, record.format) === "gallery-html") {
        const head = await headerOf(docId).catch(() => null);
        if (head?.title) return head.title;
      }
      return untitledOf(docId);
    },
    /**
     * 0.5.2 (./document-api.mjs: GET /__gallery/documents/notes): document `docId`'s 批注 as a command's list asks them
     * (./folder-notes.mjs asked { slug }: what GET …/__gallery/edit/annotations?as=notes answers, gallery notes's), once the folder is read.
     */
    async notesOf(docId) {
      await ready;
      return folderNotes.asked({ slug: docId });
    },
    /** Its data files' windows (./folder-data.mjs createDataDocs), once one was shown (the tests'). */
    data: () => dataDocs,
    /**
     * H14 (./embed-file.mjs, docs/folders.md "A file in the embed"): document `docId`'s text as a host's panel reads and edits it,
     * by the very handlers its own text page or source view uses (./folder-text.mjs read, edit, window; ./folder-source.mjs edit
     * and listen): { face ("text": a text of the surface's, text-edit's; "source": a Markdown's, a CSV's or a JSONL's source,
     * source-edit's), format, read(), edit(body), window(body) ([status, answer] each, as their routes answer), listen(fn,
     * { ended }) → stop (fn told the hash of each version of the file its page would hear, its file watched meanwhile; `ended`
     * told once the runtime closes, as a page's stream is ended then), open() (opened as a page's serving opens it: someone else's
     * writes kept among its versions), place() (its DocumentPlace) }, or null for none of those (and for every one once closed).
     */
    embedText(docId) {
      if (closed || !store || !known(docId)) return null;
      const face = isText(docId) ? "text" : sourceDocs().faceOf(docId) ? "source" : null;
      if (!face) return null;
      const slug = docId;
      return Object.freeze({
        face,
        format: store.recordOf(docId)?.format ?? null,
        read: () => textDocs().read({ slug, ...(face === "source" ? { source: true } : {}) }),
        edit: (body) => (face === "text" ? textDocs().edit({ ...body, slug }) : sourceDocs().edit({ ...body, slug })),
        window: (body) => textDocs().window({ ...body, slug, ...(face === "source" ? { source: true } : {}) }),
        open: () => (face === "text" ? textDocs().named(slug) : Promise.resolve(false)),
        place: () => (store.fileOf(slug) ? resourcePlace(slug, store.fileOf(slug)) : null),
        listen(fn, { ended = () => {} } = {}) {
          // The document's listener (its file watched while one listens: syncExplicitWatch) and, of a source, its source's stream;
          // ended as a page's stream is (close: `ended` told).
          const heard = (prefix, end = () => {}) => ({
            destroyed: false,
            write(chunk) { const line = /^data: (\S+) (\S+)/.exec(String(chunk)); if (line?.[1] === prefix && !this.destroyed) fn(line[2]); },
            end() { if (this.destroyed) return; this.destroyed = true; try { end(); } catch {} },
          });
          const listener = { slug, response: heard(face === "text" ? "report" : "", ended) };
          listeners.add(listener);
          syncExplicitWatch();
          const closers = [];
          const source = face === "source" ? heard("source") : null;
          if (source) void sourceDocs().listen(slug, { on: (event, run) => event === "close" && closers.push(run) }, source);
          return () => {
            listener.response.destroyed = true;
            if (source) source.destroyed = true;
            listeners.delete(listener);
            for (const run of closers.splice(0)) run();
            if (!closed) syncExplicitWatch();
          };
        },
      });
    },
    /**
     * The server's own request of this folder as it opens a file by its path (./open-file.mjs, for the desktop app): own route
     * `pathname` answered as a request of it is once checked, [status, answer] (folder/locate, folder/keep: nothing recorded or
     * watched otherwise than for a page's, unlike `ask`, the way of a command with no server); `entry`: the facts of the file at a
     * path of it (GET /__gallery/folder/entry).
     */
    async answer(pathname, body = {}) {
      await opened;
      return ownAnswer(pathname, body);
    },
    async entry(relative) {
      await opened;
      return entryFacts(entryPlace(), relative);
    },
    /**
     * A command's request with no server (3d of the unified-folders work: the light mount's runtime,
     * ./file-mount.mjs), answered as the route of `pathname` answers it once a request is checked: [status, answer]. The edit
     * routes (history: every format's; changes: a Markdown or a Gallery document's engine), the folder's own (OWN: in the queue
     * commits run in where the route is, holding what the route holds), and 批注 (./folder-notes.mjs asked: a Gallery document's and a Markdown file's, their engine's; a plain page's, its store's).
     */
    async ask(pathname, body = {}) {
      await ready;
      // What it writes of a document is recorded as the announcement records a server's (5a-I: no watcher here, and with no
      // server a command's set, revert or restore was never on the 编辑热力图): what the file holds as it comes taken as seen
      // first (written while no server ran: no edit of anyone's, as a page served takes it), then the text its own last write
      // left counted, as that write left it (5a-R, `asking`: a request that wrote none, gallery history's list, counts none,
      // whatever another process wrote of the document meanwhile).
      const counting = activity && typeof body?.slug === "string" && DOC_ID.test(body.slug) && known(body.slug) && counted(body.slug) ? body.slug : null;
      const before = counting ? await commandText(counting) : null;
      if (typeof before === "string") await seeText(counting, before);
      const wrote = typeof before === "string" ? [] : null;
      if (wrote) asking.set(counting, (asking.get(counting) ?? new Set()).add(wrote));
      let answer;
      try {
        answer = await askedHere(pathname, body);
      } finally {
        if (wrote) {
          asking.get(counting)?.delete(wrote);
          if (!asking.get(counting)?.size) asking.delete(counting);
        }
      }
      const left = wrote?.length ? (await Promise.all(wrote)).at(-1) : null;
      if (typeof left?.text === "string" && left.text !== before) await recordEdit(counting, left.text, { mtime: left.mtime }).catch((error) => logger.warn?.(`[gallery] ${root}: the edit not recorded: ${error.message}`));
      return answer;
    },
    /**
     * Document `docId`'s text taken as seen by the record of edits, nothing counted (`know`), unless it saw that text (the
     * tests': a command's request with no server, ask, takes what the file holds so).
     */
    seeText: (docId, source) => seeText(docId, source),
    /**
     * Document `docId` moved from `from` to `to` (relative paths), its store's record moved already (store.moveDoc): what
     * the runtime lists and the workbench shows follow (stage P2c's rename of a new document; stage P3b's outside rename).
     * Resolves once the record is written and the workbench told.
     */
    docMoved: (docId, from, to) => docMoved(docId, from, to),
    get listeners() { return listeners.size; },
    /**
     * 搜索文档 in the folder's documents (./folder-index.mjs; the workbench's search asks every folder): { results:
     * [{ doc: { id, name, path, dir, format, icon? }, title, titled, count, hits }], pending }, and what of the folder it did not
     * look in (./folder-index.mjs search: cloud, room, named, more, looking). None in an assets/ folder (attachmentsOf: the
     * sidebar lists none there either), none of a format the settings hide (MF-1): the index's scope.
     */
    async search(words, options = {}) {
      // C1: while the first full read is on its way, what the index has of the documents the registry knows (`scanning`, pending one
      // at least: the workbench asks again and says the results are not complete).
      await opened;
      // ①: a first read that failed is on its way no more (the panel's asking again ends); a folder the reads did not reach whole
      // says so (`partial`: its documents there are found by no search).
      const scanning = !scanned && !scanEnded;
      if (scanning) early = true;
      // (Names lost, the whole folder not looked over yet: each file found is looked at before it is answered, `changed` those not as they were read.)
      const read = await index.search(words, { ...options, unsure: far.waits });
      if (read.changed) far.changed();
      // (Asked again until that look is over: what changed may be anywhere; and where the disk was too slow to say how the files found are.)
      const behind = far.behind || read.unlooked > 0;
      // (and a document of the registry's its index could not read: no access to it now, its records kept)
      const partial = !scanning && (gapsNow().size > 0 || read.unread > 0);
      const { results, pending, unread, changed, unlooked, ...said } = read;
      const meta = await metaOf(results.map((result) => result.doc.id));
      // None of a format the settings hide (MF-1: listedFormat, by what it is shown as).
      return { ...said, pending: scanning || behind ? Math.max(1, pending) : pending, ...(scanning ? { scanning: true } : {}), ...(partial ? { partial: true } : {}), results: results.map((result) => ({ ...result, doc: factsHere(result.doc, meta) })).filter((result) => result.doc && listedFormat(result.doc.format) && !leftover(result.doc.path)) };
    },
    /**
     * 快速打开 (A8, docs/folders.md "Quick open"): the folder's files whose name or path answers `words` (one or more words, each
     * found in it; the whole of it as a name or a path first), best first: { results: [{ path, name, score, doc? (the registry's row
     * of it: id, name, path, dir, format, icon?), format? (the format its name says, of one with no record) }], pending, cut, more?,
     * partial?, state, coverage? }. Only the names are read, never a file, and no index or scan is waited for, the walk `wait` ms at
     * most (`pending`: the registry was not open yet, the first read or the walk still on its way; `cut`: the walk stopped at its
     * limit, the files past it not listed; `more`: more answered than `limit`). None of a format the settings hide (as the search).
     * `all`: the levels 全部文件 listed and the walk of the disk's files too, where the workbench has the folder's 全部文件 on; with no
     * words only that walk is started (a warm-up). `previews`: with no `all`, the walk's pictures, PDFs, sounds and videos too (by their
     * names alone, none under an assets/ folder: the plan's D2, a file of 文档's quick open), each with its `preview` kind; warmed as
     * `all` is. 2.1 of the 0.5.2 file tree: `state` says how far the folder's names were asked ("running": `pending`; "partial": the
     * walk stopped at its limit, or a folder was not read, by the reads or the walk; "complete"), `coverage.reasons` why it is partial
     * (folder-scan.mjs gapReason's and "budget"), `coverage.read` how many names the walk read; the panel says which folder is not done.
     */
    async names(words, { all = false, previews = false, limit, wait } = {}) {
      if (!names) return { results: [], pending: false, cut: false, state: "complete" };
      if (!String(words ?? "").trim()) {
        if (all || previews) names.warm();
        return { results: [], pending: false, cut: false };
      }
      // ①: what it lists decided before the best are taken (`keep`: a file of a format the settings hide, a record gone, a left file folded away, none), so that
      // the hidden ones that answer better leave no shown one out of the first `limit` (the review of 0.5.1: they were dropped after).
      const keep = (file) => {
        if (leftover(file.path)) return false; // a migration's left file folded away takes no place of the first `limit` either
        if (!file.id) {
          const row = formatOf(file.name);
          return !row || listedFormat(row.id);
        }
        const record = store?.recordOf(file.id);
        return Boolean(record && !record.gone) && listedFormat(shownFormat(file.id, record.format));
      };
      const found = await names.find(words, { all, previews, limit, keep, ...(wait === undefined ? {} : { wait }) });
      const meta = await metaOf(found.results.flatMap((result) => (result.id ? [result.id] : [])));
      const results = [];
      for (const { id: docId, path: relative, name, score } of found.results) {
        if (!docId) {
          const row = formatOf(name);
          if (row && !listedFormat(row.id)) continue; // none of a format the settings hide, as the search
          if (leftover(relative)) continue; // nor a migration's left file folded away
          const preview = row ? null : previewOf(name);
          results.push({ path: relative, name, score, ...(row ? { format: row.id } : {}), ...(preview ? { preview: preview.id } : {}) });
          continue;
        }
        const doc = factsOf(docId, meta);
        if (doc && listedFormat(doc.format) && !leftover(doc.path)) results.push({ path: relative, name, score, doc });
      }
      // ①: `partial`, the folder's reads did not reach every folder (the discovery's gaps alone); 2.1: nor the walk
      // of the disk's names (a folder it may not read: denied, io), its limit apart (`cut`).
      const gapsHere = gapsNow();
      const reasons = new Set([...gapsHere.values(), ...(found.walk?.reasons ?? [])]);
      const missed = gapsHere.size > 0 || (found.walk?.reasons ?? []).some((reason) => reason !== "budget");
      const partial = !found.pending && missed;
      const state = found.pending ? "running" : found.cut || partial ? "partial" : "complete";
      const coverage = reasons.size || found.walk ? { ...(reasons.size ? { reasons: [...reasons] } : {}), ...(found.walk ? { read: found.walk.read } : {}) } : null;
      return { results, pending: found.pending, cut: found.cut, ...(found.more ? { more: true } : {}), ...(partial ? { partial: true } : {}), state, ...(coverage ? { coverage } : {}) };
    },
    /** The search's index (the tests' and the scale probe's). */
    index: () => index,
    /**
     * 0.5.2 双链: its link menu's, peek's and backlinks' modules and what they are made with ({ menu, peek, backlinks, deps }): what
     * another folder's runtime asks of this one (deps.running()), and the tests'.
     */
    linkModules: () => ({ menu: linkMenu, peek, backlinks, deps: linkDeps }),
    /** Read the folder again now (what a watcher would have said: the tests' with watch false; 刷新). */
    refresh: () => refresh(),
    /** News of a change with no name, as the watch tells it (the tests' with watch false); `looked`: resolves once every such news is answered. */
    unnamed: () => unnamed(),
    looked: async () => {
      do {
        await near.settled();
        await far.settled();
        await discovery?.settled();
        await new Promise((resolve) => setTimeout(resolve, 5));
        await absorbing;
        await settling;
      } while (!closed && (near.waits || far.waits || pending.size || goneLater.size || absorbed.timer || absorbing || reading() || leftOut.length));
    },
    /** The watcher's news of these files (relative paths), read now (the tests' with watch false). */
    noticed: (relatives) => ready.then(() => { const batch = new Set(relatives); return (settling = settling.then(() => settle(batch))); }),
    /** The content source of its plain pages, once one was served (the tests'). */
    content: () => content,
    /** 0.5.2: how the folder is watched (the tests'): { mode ("recursive", "polling", "dirs", "degraded", "none"), dirs (the folders watched one by one) }. */
    get watching() { return { mode: watcher?.mode ?? "none", dirs: watcher?.dirs ?? [] }; },
    /** Which of its notes name a file: asked by the lifecycle, its reads counted (the tests'). */
    mentions: mentioned,
    /** 0.5.2: a folder watched in part has the levels it keeps looked at again now (the tests'). */
    recheck: () => watcher?.recheck() ?? Promise.resolve(),
    /** A3: how many watches of files opened by their path are open now (the tests': none once no page listens, none after close). */
    get explicitWatches() { return explicitWatch?.handles ?? 0; },
    /** The folders watched for the open pages' pictures now (the tests': none where one watch hears the whole folder, none once no page listens). */
    get pictureFolders() { return pictureWatch?.watched ?? []; },
    /** Those looked at in place of a watch (Windows, a document opened by itself). */
    get pictureLooks() { return pictureWatch?.looked ?? []; },
    async close() {
      const seen = scanned && watched() && !pending.size && !far.waits ? Date.now() : null; // (nothing of the folder unheard: as it is now it was taken in)
      closed = true;
      scanStop.abort(); // C1: the first full read stopped between two folders
      for (const midway of midways.values()) midway.stop();
      treeFeed.close();
      customFeed.close();
      levelNames.close();
      askedAgain.close();
      discovery?.close(); // ③: nothing more read, a level asked for answered at once
      refreshing?.close();
      looking?.close();
      const looks = [near.close(), far.close()];
      clearTimeout(timer);
      folderNotes.close(); // its pages' telling put off no more, every 批注 file let go
      assetNews.close();
      sayStamp.close();
      const unwatched = watcher?.close(); // (Windows: the folder is held until it is)
      explicitWatch?.close(); // A3: every file opened by its path let go
      pagePictures.close();
      pictureWatch?.close();
      allFiles?.close(); // A4: its own watches, the levels listed
      await names?.close(); // A8: the walk of the names
      if (single) unwatchFile(path.join(root, single.name), singleChanged);
      unwatchFile(settingsFile, trustChanged);
      await hinting.catch(() => {}); // the hints still being read (a folder of thousands at its first read)
      await content?.close();
      await ownCharts?.close();
      dataDocs?.close();
      sheetDocs?.close();
      for (const kept of dataKept.values()) clearTimeout(kept.timer);
      resting.close();
      for (const listener of listeners) listener.response.end();
      listeners.clear();
      await ready.catch(() => {});
      await settling.catch(() => {});
      await Promise.all([...looks, unwatched]);
      await edits?.drain().catch(() => {});
      await galleryEdits?.drain().catch(() => {});
      for (const timer of scansLeft.values()) clearTimeout(timer);
      edits?.forgetScan?.(); // the scans its engines kept of what their documents' pages saw (N1)
      galleryEdits?.forgetScan?.();
      await detection.flush().catch(() => {});
      if (mount) service.unmount?.(mount);
      await index?.close();
      await mentioned.close();
      await folderFacts.close().catch(() => {});
      for (const part of [linkMenu, peek, backlinks]) await (async () => part?.close?.())().catch(() => {}); // 0.5.2 双链's modules
      await activity?.flush();
      if (seen !== null) await store?.light?.saw(seen, true).catch(() => {});
      await files.flush().catch(() => {});
    },
  };
  return api;
}
