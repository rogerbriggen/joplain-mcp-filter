// Runs the built program against a simulated Joplin, over stdin and over TCP.
//
//   node tools/smoke.mjs dist/joplain-mcp-filter

import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

const version = readFileSync(join(import.meta.dirname, '..', 'package.blood'), 'utf8').match(/^ {4}version: "(.+)"$/m)[1];
const banner = `joplain-mcp-filter ${version}`;
// MAX_JOPLIN_CALLS of src/tcp.blood.
const JOPLIN_CALLS = Number(readFileSync(join(import.meta.dirname, '..', 'src', 'tcp.blood'), 'utf8').match(/^pub const MAX_JOPLIN_CALLS: u64 = (\d+)$/m)[1]);
const TOKEN = 'smoke-test-token';
const CLIENT_TOKEN = '0123456789abcdef0123456789abcdef';
const [READ, EDIT, NONE, UPDATE, SLOW] = ['1', '2', '3', '4', '5'].map(digit => digit.repeat(32));
const TAGS = { [READ]: ['work', 'ai-read'], [EDIT]: ['ai-edit'], [NONE]: ['work'], [UPDATE]: ['ai-update-only'] };

const folder = mkdtempSync(join(tmpdir(), 'joplain-mcp-filter-'));
// A copy, so that a .env next to the original has no influence.
const program = join(folder, basename(process.argv[2]));
// What the MCP server of the simulated Joplin was asked to do.
const calls = [];
// Requests for the tags of the note SLOW, which are not answered yet.
const slow = [];

const joplin = createServer((request, response) => {
    let body = '';
    request.setEncoding('utf8').on('data', text => { body += text; });
    request.on('end', () => {
        const url = new URL(request.url, 'http://127.0.0.1');
        const answer = (status, value) => {
            response.writeHead(status, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify(value));
        };
        if (url.searchParams.get('token') !== TOKEN) return answer(403, { error: 'Forbidden: Invalid "token" parameter' });
        const note = url.pathname.match(/^\/notes\/(\w+)\/tags$/)?.[1];
        if (note === SLOW) return void slow.push(() => answer(200, { items: [], has_more: false }));
        if (request.method === 'GET' && note) return answer(200, { items: (TAGS[note] ?? []).map(title => ({ id: NONE, title })), has_more: false });
        if (request.method !== 'POST' || url.pathname !== '/mcp') return answer(404, { error: 'Not Found' });
        const { id, method, params } = JSON.parse(body);
        calls.push([method, params.name, params.arguments]);
        if (params.name === 'search_notes') {
            // Joplin ignores the tag if its full-text search is switched off, so every note is found here.
            const text = JSON.stringify({ results: Object.keys(TAGS).map(note => ({ id: note, title: `Title ${note}` })), total: 4 }, null, 2);
            return answer(200, { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } });
        }
        answer(200, { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'Grüezi\n"note"' }] } });
    });
});

/// Starts the program with these settings only.
function launch(settings) {
    // Windows does not care about the case of a name.
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(JOPLIN|MCP)_/i.test(name)));
    return spawn(program, { env: { ...env, ...settings }, timeout: 60_000 });
}

/// Runs the TCP endpoint and checks what clients get there.
async function checkTcp(settings) {
    const child = launch({ ...settings, MCP_LISTEN: '127.0.0.1:0', MCP_TOKEN: CLIENT_TOKEN });
    try {
        let err = '';
        const url = await new Promise((done, failed) => {
            child.on('error', failed);
            child.on('close', code => failed(new Error(`the TCP endpoint stopped with ${code}: ${err}`)));
            child.stderr.setEncoding('utf8').on('data', text => {
                err += text;
                const found = err.match(/listening on (http:\S+)\s/);
                if (found) done(found[1]);
            });
        });
        assert.ok(err.startsWith(banner));

        const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
        const send = (message, more) => fetch(url, {
            method: 'POST', headers: { ...headers, ...more }, body: JSON.stringify({ jsonrpc: '2.0', ...message }), signal: AbortSignal.timeout(20_000),
        });
        for (const wrong of [{}, { Authorization: 'Bearer wrong' }, { Authorization: `Bearer ${TOKEN}` }]) assert.equal((await send(start[0], wrong)).status, 401);

        const connect = async () => {
            const first = await send(start[0], { Authorization: `Bearer ${CLIENT_TOKEN}` });
            assert.equal(first.status, 200);
            assert.deepEqual((await first.json()).result.serverInfo, { name: 'joplain-mcp-filter', version });
            const session = { Authorization: `Bearer ${CLIENT_TOKEN}`, 'Mcp-Session-Id': first.headers.get('mcp-session-id'), 'MCP-Protocol-Version': '2025-06-18' };
            assert.equal((await send(start[1], session)).status, 202);
            return async message => (await (await send(message, session)).json()).result;
        };
        const [one, two] = [await connect(), await connect()];
        calls.length = 0;
        assert.equal((await one({ id: 1, method: 'tools/list' })).tools.length, 6);
        assert.equal((await one(call(2, 'read_note', { id: READ }))).content[0].text, 'Grüezi\n"note"');
        assert.match((await two(call(2, 'read_note', { id: NONE }))).content[0].text, /was not sent to Joplin/);
        assert.match((await two(call(3, 'delete_note', { id: READ }))).content[0].text, /was not sent to Joplin/);
        assert.deepEqual(calls, [['tools/call', 'read_note', { id: READ }]]);

        // While Joplin leaves as many calls waiting as are possible, another client still gets its answers.
        const waiting = Array.from({ length: JOPLIN_CALLS }, (_, i) => one(call(10 + i, 'read_note', { id: SLOW })));
        const end = Date.now() + 10_000;
        while (slow.length < JOPLIN_CALLS) {
            assert.ok(Date.now() < end, `only ${slow.length} calls reached Joplin`);
            await new Promise(done => setTimeout(done, 20));
        }
        assert.equal((await two({ id: 4, method: 'tools/list' })).tools.length, 6);
        assert.match((await two(call(5, 'read_note', { id: READ }))).content[0].text, /are waiting for Joplin already/);
        for (const reply of slow) reply();
        for (const result of await Promise.all(waiting)) assert.equal(result.isError, true);
        assert.equal((await two(call(6, 'read_note', { id: READ }))).content[0].text, 'Grüezi\n"note"');
        assert.ok(!err.includes(TOKEN) && !err.includes(CLIENT_TOKEN));
    } finally {
        // Windows does not delete the files of a program which still runs.
        const closed = new Promise(done => child.on('close', done));
        if (child.exitCode === null && child.kill()) await closed;
    }
}

/// Starts the program, sends the messages over stdin and waits until it ends.
function run(settings, messages) {
    const child = launch(settings);
    let out = '';
    let err = '';
    child.stdout.setEncoding('utf8').on('data', text => { out += text; });
    child.stderr.setEncoding('utf8').on('data', text => { err += text; });
    // A program which stops early does not read its input.
    child.stdin.on('error', () => {});
    child.stdin.end(messages.map(message => `${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`).join(''));
    return new Promise((done, failed) => {
        child.on('error', failed);
        child.on('close', code => done({ code, err, answers: out.trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) }));
    });
}

const start = [
    { id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } } },
    { method: 'notifications/initialized' },
];
const call = (id, name, args) => ({ id, method: 'tools/call', params: { name, arguments: args } });

try {
    copyFileSync(process.argv[2], program);
    await new Promise(done => joplin.listen(0, '127.0.0.1', done));

    for (const option of ['--version', '-V']) assert.equal(execFileSync(program, [option], { encoding: 'utf8' }), `${banner}\n`);
    assert.ok(execFileSync(program, ['--help'], { encoding: 'utf8' }).startsWith(banner));
    assert.throws(() => execFileSync(program, ['--other'], { stdio: 'pipe' }), { status: 2 });

    const unset = await run({}, []);
    assert.equal(unset.code, 1);
    assert.ok(unset.err.startsWith(banner), `no version at the start: ${unset.err}`);
    assert.match(unset.err, /JOPLIN_TOKEN is missing/);

    const settings = { JOPLIN_TOKEN: TOKEN, JOPLIN_PORT: String(joplin.address().port) };
    const good = await run(settings, [
        ...start,
        { id: 1, method: 'tools/list' },
        call(2, 'read_note', { id: READ, max_chars: 0 }),
        call(3, 'update_note', { id: EDIT, append: 'ä\n"b"' }),
        call(4, 'read_note', { id: NONE }),
        call(5, 'update_note', { id: READ, append: 'x' }),
        call(6, 'read_notes', { ids: [READ, NONE] }),
        call(7, 'semantic_search_notes', { query: 'x' }),
        call(8, 'manage_tags', { note_id: EDIT, add: ['ai-read'] }),
        { id: 9, method: 'resources/list' },
        call(10, 'search_notes', { query: 'x' }),
        call(11, 'search_notes', { query: 'x any:1' }),
        call(12, 'update_note', { id: UPDATE, append: 'x' }),
        call(13, 'read_note', { id: UPDATE }),
        call(14, 'delete_note', { id: UPDATE }),
        call(15, 'manage_tags', { note_id: UPDATE, add: ['done'] }),
    ]);
    assert.equal(good.code, 0, good.err);
    const answer = id => good.answers.find(a => a.id === id);
    assert.deepEqual(answer(0).result.serverInfo, { name: 'joplain-mcp-filter', version });
    assert.deepEqual(answer(1).result.tools.map(tool => tool.name), ['search_notes', 'read_note', 'read_notes', 'update_note', 'delete_note', 'manage_tags']);
    for (const id of [2, 3]) assert.deepEqual(answer(id).result.content, [{ type: 'text', text: 'Grüezi\n"note"' }]);
    for (const id of [4, 5, 6, 8, 13, 14, 15]) assert.equal(answer(id).result.isError, true);
    assert.match(answer(4).result.content[0].text, /needs the tag ai-read or ai-edit/);
    assert.match(answer(5).result.content[0].text, /needs the tag ai-edit or ai-update-only/);
    assert.ok(answer(7).error ?? answer(7).result.isError);
    assert.deepEqual(JSON.parse(answer(10).result.content[0].text), { results: [READ, EDIT].map(note => ({ id: note, title: `Title ${note}` })) });
    assert.equal(answer(11).result.isError, true);
    assert.deepEqual(answer(12).result.content, [{ type: 'text', text: 'The note was changed.' }]);
    // Only the calls with the right tag and the searches for the tags have reached the MCP server of Joplin.
    assert.deepEqual(calls, [
        ['tools/call', 'read_note', { id: READ, max_chars: 0 }],
        ['tools/call', 'update_note', { id: EDIT, append: 'ä\n"b"' }],
        ['tools/call', 'search_notes', { query: 'tag:ai-read x', limit: 20 }],
        ['tools/call', 'search_notes', { query: 'tag:ai-edit x', limit: 20 }],
        ['tools/call', 'update_note', { id: UPDATE, append: 'x' }],
    ]);

    // The same settings from a file next to the program, which is not the working directory. A variable comes before the file.
    const file = join(folder, '.env');
    const read = async variables => (await run(variables, [...start, call(1, 'read_note', { id: READ })])).answers.find(a => a.id === 1)?.result;
    for (const end of ['\n', '\r\n']) {
        writeFileSync(file, Object.entries(settings).map(([name, value]) => `${name}=${value}${end}`).join(''));
        assert.equal((await read({}))?.content[0].text, 'Grüezi\n"note"');
    }
    const wrong = await read({ JOPLIN_TOKEN: 'another-token' });
    assert.equal(wrong.isError, true);
    assert.match(wrong.content[0].text, /403/);
    writeFileSync(file, `JOPLIN_TOKEN="${TOKEN}`);
    const broken = await run({}, start);
    assert.equal(broken.code, 1);
    assert.match(broken.err, /\.env:1/);
    assert.ok(!broken.err.includes(TOKEN));
    rmSync(file);

    const open = await run({ ...settings, MCP_LISTEN: '127.0.0.1:0' }, []);
    assert.equal(open.code, 1);
    assert.match(open.err, /MCP_TOKEN is missing/);
    await checkTcp(settings);

    await new Promise(done => joplin.close(done));
    const stopped = (await run(settings, [...start, call(1, 'read_note', { id: READ })])).answers.find(a => a.id === 1).result;
    assert.equal(stopped.isError, true);
    assert.match(stopped.content[0].text, /No answer from Joplin/);
    assert.ok(!stopped.content[0].text.includes(TOKEN));

    console.log(`ok: ${banner}`);
} finally {
    joplin.close();
    rmSync(folder, { recursive: true, force: true });
}
