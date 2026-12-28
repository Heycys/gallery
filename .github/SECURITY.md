# Security policy

## Reporting a vulnerability

Please do not report security problems in a public issue. Use GitHub's private vulnerability reporting on this repository: [Report a vulnerability](https://github.com/heycys/gallery/security/advisories/new) (under the repository's Security tab).

Please include:

- the Gallery version (the first line of `gallery --version`), your operating system and your browser;
- the steps that show the problem, and what an attacker needs for it to work: a web page you visit, a document or file you open or import, a block pack you install;
- what the attacker gets: files read or written, documents changed, code run.

Gallery is maintained by one person, so a reply can take a while. Please leave time for a fixed release before you share the details.

## Supported versions

Fixes are made on the latest version and go out in a new release; only the latest release is supported, of the desktop app and of `@heycys/gallery` on npm. To update: Settings › About Gallery › Check for Updates in the desktop app, or `gallery update`.

## What is in scope

Gallery runs a server on your computer that listens on 127.0.0.1 only. There is no account and no cloud service. What each thing Gallery shows can reach:

- **A Gallery document** (a `.html` file Gallery edits): its own scripts never run in Gallery's editor page; charts and other code run in isolated frames. Its pictures and files come from its own folder.
- **A plain web page** (any other `.html` in a folder, or one you open by itself): it runs its own scripts, in a sandboxed frame served from a separate local address (the content source), never Gallery's own. It can read the files of its folder (a file opened by itself: only itself and the `assets/` folder beside it) and nothing of Gallery's: not its endpoints, not its token. By default its content security policy keeps it off the network; this is not a wall (DNS prefetch, preconnect and WebRTC are outside what a policy can stop). Turning on "Online" in a folder's settings (Folder settings) lets that folder's pages reach `https:` addresses.
- **A document another program shows in a panel of its own** (a program of your computer that you registered with `gallery host add`, a "host", and that holds a key of its own; the key Gallery keeps in its data folder is the built-in host's, the first version's): the program hands Gallery a version of a document (a snapshot, read only), words of its own (a buffer: kept in Gallery's memory, never written by Gallery) or the path of a file it asks Gallery to open (a file of a folder you added, or one opened by itself; never Gallery's own data folder or asset folder), and asks for a grant: one document, in one of its own workspaces, the actions it may do (view, quote, edit), the one page that may frame it; a grant is in memory alone and ends when it has been idle 12 hours, after 7 days at most, when it is taken back or when Gallery restarts. Its panel is a page of the embed source, another separate local address that listens on 127.0.0.1 only, at an address of that one panel's alone (a random capability that answers nothing once the panel or its grant has ended), framed only by the page the program named. No script of the document's runs there, and the page fetches only its own files and, where it edits or follows a buffer, its own address for words and recovery drafts; it holds nothing of Gallery's: not its endpoints, not its token. Words a panel could not hand back to its program are kept as a recovery draft in Gallery's data folder (seven days, in a folder of that program's own), never in the page's storage. A program with a key of its own reaches only what it handed in, what it was granted and the pages made for it: another program's snapshots, grants, panels and buffers are answered as if they were not there, taking a program's grants back (`gallery host revoke`) closes its panels, and the logs carry no key, no panel's address and no grant's id. That keeps programs out of each other's way; it is no wall against one that runs as you, which can read the key in the data folder, and a program you registered can change the file it was granted to edit.
- **A folder you add**: Gallery reads and writes the files in it and nothing else. Gallery's own data folder and asset folder are never added as a folder or opened as a file.
- **An extension or a block pack you install**: code you chose to run. A block pack's scripts run in the pages that use it, and an extension's backend runs with your user's permissions.

In scope, for example:

- a web page on another site, or a host name made to resolve to your computer, reaching the local server to read, change or create documents;
- a plain web page reaching more than the list above gives it: another file beside a file opened by itself, a file outside its folder (through a link, a junction or a path), Gallery's endpoints or its token;
- a plain web page in a folder that keeps the default reaching the network some other way than the ones named above;
- a document, an import (Markdown, HTML, Word, PDF, CSV, EPUB, ZIP) or an asset path that reads or writes files outside its folder;
- an image, attachment or embedded file served by Gallery that runs script in the editor's page;
- a version's page on the embed source running a script of its document's, reaching the network, Gallery's endpoints or its token, or framed by a page other than the one named for it; a request that hands Gallery a version or makes a page for one accepted without a key, or from a web page; a program's own key reaching what another program handed in, or a page made for it; a grant reaching a document it was not given (another file than the one its path names, one outside the folder it may not leave, one of Gallery's own), or a panel that writes with no grant to edit;
- an exported file that loads or sends anything its content security policy should block;
- the route custom blocks use to go online reaching your computer or your local network, going online without the consent Gallery asks for, or exposing the keys Gallery keeps for sites.

Out of scope:

- what a plain web page does online in a folder where you turned on "Online", and the DNS prefetch, preconnect and WebRTC named above;
- extensions and block packs you install: they are code you chose to run;
- attacks that need someone who can already run programs as you on your computer;
- problems in your browser, in Node.js or in your agent: please report those to their projects.
