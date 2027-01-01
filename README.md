# joplain-mcp-filter

[![Three questions to an assistant: the filter finds a note with a tag, refuses one without, and lets another only be changed](docs/video/joplain-mcp-filter-demo.gif)](docs/video/joplain-mcp-filter-demo.mp4)

*An illustration with example data. [The video in full quality and with sound](docs/video/joplain-mcp-filter-demo.mp4), 34 seconds.*

Gives AI assistants access only to those notes in [Joplin](https://joplinapp.org) which have the tag `ai-read`, `ai-edit` or `ai-update-only`.

Joplin has an MCP server built in, but that gives a client access to all notes. This filter sits in front of it: it checks the tags of a note before
every call, and only passes the call on if the note has the right one. It is written in [Blood](https://github.com/anomalyco/blood).

```
AI assistant  ── stdin or TCP ──►  joplain-mcp-filter  ── HTTP on 127.0.0.1 ──►  Joplin
                                   checks the tags                               /notes/<id>/tags, then /mcp
```

This project is not affiliated with Joplin.

> Blood is an early pre-alpha, so expect rough edges. The filter is tested against a simulated Joplin.

## Specification

### Goal

An MCP server which a client uses instead of the one of Joplin. A call reaches the MCP server of Joplin only if the note which it is about has the correct
tag. Otherwise the client gets an error, and the MCP server of Joplin does not see the call. A search is about no single note, so it is limited to the notes
with a tag.

### Requirements

1. **Language:** the filter is written in Blood.
2. **Tags:** there are three, and the user sets them in Joplin.

   | Tag | Allows |
   | --- | --- |
   | `ai-read` | Finding and reading the note |
   | `ai-edit` | Changing and deleting the note and managing its tags, and finding and reading it |
   | `ai-update-only` | Only `update_note`. No deletion, no managing of tags, and neither finding nor reading the note |

   A note can have several of them, which then add up: `ai-read` together with `ai-update-only` allows to find, read and update it. As in Joplin, upper and lower
   case do not matter.
3. **Check before every call:** the filter asks Joplin for the tags of the note right before it passes on a call, and keeps nothing. So a tag which the user
   takes away counts from the next call on.
4. **Refused calls are not sent:** without the tag, the client gets an error which says what is missing. If a call is about several notes, all of them need the
   tag, or nothing is sent.
5. **Closed by default:** only the tools in the table below exist. A call is also refused if the tags cannot be read, if an ID is not one of Joplin
   (32 hexadecimal digits in lower case), or if an argument is unknown, missing, there twice or of the wrong type, also inside of another argument. What the
   filter checked is what it sends: it writes the message to Joplin itself and never passes on that of the client.
6. **Search finds only notes which can be read:** the filter puts the tag into every search which it sends, so there is one for `ai-read` and one for `ai-edit`. It then
   asks for the tags of every result before it returns it and drops those without one, because Joplin does not always heed a tag in a search. The client gets only known fields
   of the results, and neither the number of matches nor an error text of Joplin, which could tell something about other notes. `any:`, which would
   make the tag optional, is refused everywhere in a query, also in quotation marks.
7. **Tags for access belong to the user:** `manage_tags` can neither add nor remove `ai-read`, `ai-edit` and `ai-update-only`. That also holds for titles which only
   look like them, because of spaces or characters which are not ASCII.
8. **Updating shows nothing:** if a note can be updated but not read, the client only gets to know whether it was changed. Texts of Joplin stay out of the answer,
   because its errors can have headings of the note in them.
9. **Local:** to reach Joplin, the filter connects only to `127.0.0.1`, which is where Joplin listens. It does not follow redirects.
10. **The token stays hidden:** the token of Joplin never appears in an error or a log. The filter takes it out of what
   Joplin answers, too.
11. **Transport:** MCP over stdin and stdout for the client, or over TCP if `MCP_LISTEN` is set, but not both at once. Over TCP it is *Streamable HTTP*, the
    transport of the MCP specification for this, at the path `/mcp`. Logs and errors at the start go to stderr.
12. **TCP is protected:** the same checks of the tags hold for every call. In addition, every request needs the token of `MCP_TOKEN`, also on the same computer.
    It cannot be the one of Joplin. It never appears in an error or a log, and the filter takes it out of what Joplin answers, too. Requests of web pages are refused. Several clients can use the filter at once, and all
    have the same rights. At most 12 calls wait for Joplin at the same time, and further ones are refused, so that a slow Joplin does not stop everything else.
13. **Version:** the filter has a version number. `--version` and `--help` print it on stdout. Without an option, when the filter
    serves a client, it is the first line on stderr.
14. **Settings:** they are environment variables or come from a file `.env`, on Windows and on Linux.
15. **Builds:** GitHub builds and tests every pull request and `main` for Windows and Linux on x86-64, and offers both programs as artifacts.
16. **Updates of Blood:** GitHub looks every day for a new release of Blood which is at least 3 days old, and opens a pull request with it. Nothing is
    merged by itself, and Blood never goes back to an older version.

### Tools

They have the names and arguments of those in Joplin. `search_notes` takes the filters of Joplin such as `notebook:"Work"` or `updated:day-7`, except `any:`.
An empty `query` finds all notes with `ai-read` or `ai-edit`.

| Tool | Needs the tag | About |
| --- | --- | --- |
| `search_notes` | `ai-read` or `ai-edit` | Only notes with the tag are found, 20 by default and 50 at most |
| `read_note` | `ai-read` or `ai-edit` | The note `id` |
| `read_notes` | `ai-read` or `ai-edit` | Every note in `ids`, 20 at most |
| `update_note` | `ai-edit` or `ai-update-only` | The note `id` |
| `delete_note` | `ai-edit` | The note `id`, which goes to the trash |
| `manage_tags` | `ai-edit` | The note `note_id` |

The other tools of Joplin are not about a note which could have a tag, so the filter does not offer them and refuses calls of them:

| Tool | Reason |
| --- | --- |
| `semantic_search_notes` | The results have text of all notes. Use `search_notes`. |
| `list_notebooks`, `list_tags` | They show the names of all notebooks and tags. |
| `create_note`, `create_notebook` | What does not exist yet has no tag. |
| `read_image` | An attachment has no tags. |

The assistant finds the ID of a note with `search_notes`. You can also give it one, which a note with only `ai-update-only` needs: in Joplin, *Copy external link* in the menu of a note gives a link with the ID
at its end.

### Limits

- The filter protects against a client which uses only the filter. A client which knows the token of Joplin, or can read the file with it, can ask Joplin
  directly.
- Over TCP, whoever has the token of `MCP_TOKEN` gets what the tags allow. The connection is not encrypted.
- Joplin has no way to check a tag and run a tool in one step. If a tag is taken away in the moment between both, the call still runs.
- Do not write the token of Joplin into a note with one of the tags. The filter replaces it with `(hidden)`, but not if a client reads the note in pieces which
  have only a part of it.
- `update_note` can replace the whole text of a note, so `ai-update-only` does not protect what is in it. Joplin keeps older versions in the history of a note, if
  that is switched on. Whether `replace_text` worked also tells if a text is in the note.
- If the full-text search of Joplin is switched off, it ignores the tag in a search. Then notes without a tag take up places among the results before the filter
  drops them, and the client can get fewer results than there are.
- `read_note` also returns the name of the notebook and all tags of the note.

### Settings

They are environment variables, or lines such as `JOPLIN_PORT=41184` in a file `.env` in the folder of the program. An environment variable comes before
the file, and an empty one counts as missing. The file is read at every start. A `.env` in the working directory is not read, because the client chooses
that folder.

| Variable | Meaning |
| --- | --- |
| `JOPLIN_TOKEN` | Required. The authorisation token of the Web Clipper service. |
| `JOPLIN_PORT` | The port of the Web Clipper service, `41184` by default. |
| `MCP_LISTEN` | An IPv4 address and a port such as `127.0.0.1:8766`, to serve clients over TCP instead of stdin and stdout. Port 0 takes a free one. |
| `MCP_TOKEN` | Required with `MCP_LISTEN`. What the clients have to send, at least 32 letters, digits, `-` and `_`. |

### Command line

| Call | Effect |
| --- | --- |
| `joplain-mcp-filter` | Runs the filter until the client closes stdin, or over TCP until it is stopped |
| `joplain-mcp-filter --version` | Prints the version, for example `joplain-mcp-filter 0.3.0` |
| `joplain-mcp-filter --help` | Prints a short help |

## Set up

### 1. Joplin

1. Under *Web Clipper* in the settings, start the service, and note the port and the authorisation token.
2. Under *AI*, tick *Enable MCP server*.
3. In its *Tools* section, allow the tools which you want to use. The filter cannot do more than what is allowed there. `read_notes` belongs to the setting of
   `read_note`.
4. Give the tag `ai-read`, `ai-edit` or `ai-update-only` to the notes which the assistant may use.

If the MCP server of Joplin is already in the configuration of your AI client, remove it there. Otherwise the client can go around the filter.

### 2. Program

Open the newest successful run in
[this list](https://github.com/rogerbriggen/joplain-mcp-filter/actions/workflows/ci.yml?query=branch%3Amain+event%3Apush) and download the program for Windows
or Linux under *Artifacts*. That needs a GitHub account. Do not take the program of a pull request, because it can contain code which nobody has looked at yet,
and it would get your token. Or [build it](#build) yourself.

Both need a processor with AVX2. The one for Linux was built on Ubuntu 24.04. The one for Windows is not signed, so Windows can warn about it.

### 3. Settings

Copy `.env.example`, which is in the download, to `.env` in the folder of the program, and fill in the token. Whoever can read this file can read and change all
your notes, so keep it in a folder which only you can read. Git ignores `.env` files.

### 4. MCP client

For a client which reads JSON:

```json
{
  "mcpServers": {
    "joplin": {
      "command": "C:\\path\\to\\joplain-mcp-filter.exe"
    }
  }
}
```

On Linux, the command is a path such as `/path/to/joplain-mcp-filter`. For Claude Code:

```sh
claude mcp add joplin -- /path/to/joplain-mcp-filter
```

### 5. Or over TCP

The filter can also run on its own and serve several clients. It has to run on the computer with Joplin. Make a token, and set it together with the address in
`.env`, in addition to the settings above:

```sh
openssl rand -hex 32
```

```sh
MCP_LISTEN=127.0.0.1:8766
MCP_TOKEN=…
```

It then shows `joplain-mcp-filter: listening on http://127.0.0.1:8766/mcp` and runs until it is stopped. A client needs this URL and the header
`Authorization: Bearer <token>`. For Claude Code:

```sh
claude mcp add --transport http joplin http://127.0.0.1:8766/mcp --header "Authorization: Bearer <token>"
```

`127.0.0.1` can be reached from the same computer only. For other computers, use the address of this one in your network, or `0.0.0.0` for all of its
addresses. **The connection is then not encrypted:** whoever can listen in your network sees the token and your notes. Do this only in a network which you
trust, or leave it at `127.0.0.1` and put a reverse proxy with HTTPS or an SSH tunnel in front of it. Never make the port reachable from the internet.

## Build

Needs Blood in the version of `package.blood` (`toolchain`) and Clang 16 or later. On Windows, Clang needs the Visual Studio Build Tools with the C++
workload and the Windows SDK, and the program is `dist/joplain-mcp-filter.exe`.

```sh
blood check && blood lint && blood test
blood build -o dist/joplain-mcp-filter
```

The tests need neither Joplin nor a network. The finished program can be tried against a simulated Joplin, with Node.js 22 or later:

```sh
node tools/smoke.mjs dist/joplain-mcp-filter
```

[.github/workflows/ci.yml](.github/workflows/ci.yml) does all of this on GitHub for Windows and Linux.

A new version needs its number in `package.blood`, in `src/version.blood` and in the example under [Command line](#command-line). `tools/smoke.mjs` fails if the
first two differ.

### Updates of Blood

[.github/workflows/update-blood.yml](.github/workflows/update-blood.yml) opens the pull request of requirement 16. It changes the version in
`package.blood`, the packages in `package.lock`, the hashes in `blood.sha256`, with which the CI checks its download of Blood, and the code as far as Blood
can migrate it by itself. An update which changes any other file is refused. The 3 days are there because a release which is broken or withdrawn should not
get here.

Blood changes its language before 1.0, so the CI can fail and the code can need changes. The description of the pull request shows the first result of the
CI, which GitHub does not list among its checks. Later commits have checks as usual. A newer update closes the pull request of an older one, and a version
whose pull request was closed does not come back.

The workflow needs *Settings > Actions > General > Allow GitHub Actions to create and approve pull requests* once. To update on your own computer instead, in
Linux or WSL:

```sh
tools/update-blood.sh      # the latest release which is at least 3 days old
tools/update-blood.sh 0    # the latest release
```

`node --test tools/update-blood.test.mjs` tests on Linux which version it takes.

## Video

The video at the top is a program, too: [docs/video/joplain_mcp_filter_demo.blood](docs/video/joplain_mcp_filter_demo.blood), a film for
[Bloodshot](https://github.com/anomalyco/bloodshot). It shows names of tools, tags and messages, so it has to change with them. To render it again, set up a
checkout of Bloodshot (made with commit `a4ad832`), copy the film to its folder `src/examples/flagship` and run there:

```sh
./scripts/bloodshot verify joplain_mcp_filter_demo
./target/joplain_mcp_filter_demo --render target/joplain-mcp-filter-demo.mp4
ffmpeg -i target/joplain-mcp-filter-demo.mp4 -vf "fps=20,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=160:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle" target/joplain-mcp-filter-demo.gif
```

Then copy both files to `docs/video`. GitHub does not play an MP4 in a README, which is why there is a GIF. Only the MP4 has sound, which the film makes itself.

## Structure

| Path | Content |
| --- | --- |
| `src/main.blood` | The program, its command line and the MCP session over stdin and stdout |
| `src/tcp.blood` | MCP over TCP |
| `src/version.blood` | The version |
| `src/config.blood` | The settings, from the environment and from `.env` |
| `src/tools.blood` | The tools which exist, and the tag which each of them needs |
| `src/filter.blood` | The decision whether a call is passed on |
| `src/search.blood` | The search for notes which can be read |
| `src/joplin.blood` | Requests to Joplin: the tags of a note, and the calls of its MCP server |
| `src/filter_tests.blood` | The tests |
| `docs/video` | The video of this README and its source |
| `tools/smoke.mjs` | Runs the finished program against a simulated Joplin |
| `tools/update-blood.sh` | Updates Blood and its packages, with a test in `tools/update-blood.test.mjs` |
| `blood.sha256` | The hashes of the archives of Blood which the CI downloads |
| `.github/workflows/ci.yml` | The builds on GitHub |
| `.github/workflows/update-blood.yml` | The daily look for a new version of Blood |

[AGENTS.md](AGENTS.md) has the rules for AI agents which work on this project.

## License

[MIT](LICENSE)
